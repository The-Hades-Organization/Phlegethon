//! NVML called directly: starting `nvidia-smi` for every sample would cost far more than the sample.
use crate::Gpu;
use libloading::Library;
use std::{
    ffi::{c_int, c_uint, c_void},
    ptr,
    time::{Duration, Instant},
};

const LIBRARY: &str = "libnvidia-ml.so.1";
const RETRY: Duration = Duration::from_secs(60);
const SUCCESS: c_int = 0;
const TEMPERATURE_GPU: c_uint = 0;
const CLOCK_GRAPHICS: c_uint = 0;

type Device = *mut c_void;
type NoArgs = unsafe extern "C" fn() -> c_int;
type HandleByIndex = unsafe extern "C" fn(c_uint, *mut Device) -> c_int;
type GetU32 = unsafe extern "C" fn(Device, *mut c_uint) -> c_int;
type GetU32Of = unsafe extern "C" fn(Device, c_uint, *mut c_uint) -> c_int;
type GetU64 = unsafe extern "C" fn(Device, *mut u64) -> c_int;
type GetUtilization = unsafe extern "C" fn(Device, *mut Utilization) -> c_int;
type GetMemory = unsafe extern "C" fn(Device, *mut Memory) -> c_int;

/// `nvmlUtilization_t`
#[repr(C)]
#[derive(Default)]
struct Utilization {
    gpu: c_uint,
    memory: c_uint,
}

/// `nvmlMemory_t`
#[repr(C)]
#[derive(Default)]
struct Memory {
    total: u64,
    free: u64,
    used: u64,
}

struct Session {
    device: Device,
    shutdown: NoArgs,
    temperature: GetU32Of,
    clock: Option<GetU32Of>,
    power: Option<GetU32>,
    power_limit: Option<GetU32>,
    fan: Option<GetU32>,
    utilization: Option<GetUtilization>,
    memory: Option<GetMemory>,
    reasons: Option<GetU64>,
    /// Keeps the function pointers above valid.
    _library: Library,
}

// SAFETY: NVML is documented as thread-safe and its device handles are not tied to a thread.
unsafe impl Send for Session {}

fn checked<T: Default>(call: impl FnOnce(*mut T) -> c_int) -> Option<T> {
    let mut value = T::default();
    (call(&mut value) == SUCCESS).then_some(value)
}

fn watts(milliwatts: c_uint) -> f64 {
    f64::from(milliwatts) / 1000.0
}

impl Session {
    fn open() -> Option<Self> {
        // SAFETY: loading the vendor's library runs its initializers, which have no preconditions. Every symbol is
        // read with the signature that nvml.h declares for it.
        unsafe {
            let library = Library::new(LIBRARY).ok()?;
            let init: NoArgs = *library.get(b"nvmlInit_v2\0").ok()?;
            let shutdown: NoArgs = *library.get(b"nvmlShutdown\0").ok()?;
            let by_index: HandleByIndex = *library.get(b"nvmlDeviceGetHandleByIndex_v2\0").ok()?;
            let temperature: GetU32Of = *library.get(b"nvmlDeviceGetTemperature\0").ok()?;
            if init() != SUCCESS {
                return None;
            }
            let mut device: Device = ptr::null_mut();
            if by_index(0, &mut device) != SUCCESS {
                shutdown();
                return None;
            }
            Some(Self {
                device,
                shutdown,
                temperature,
                clock: library.get(b"nvmlDeviceGetClockInfo\0").ok().map(|f| *f),
                power: library.get(b"nvmlDeviceGetPowerUsage\0").ok().map(|f| *f),
                power_limit: library.get(b"nvmlDeviceGetEnforcedPowerLimit\0").ok().map(|f| *f),
                fan: library.get(b"nvmlDeviceGetFanSpeed\0").ok().map(|f| *f),
                utilization: library.get(b"nvmlDeviceGetUtilizationRates\0").ok().map(|f| *f),
                memory: library.get(b"nvmlDeviceGetMemoryInfo\0").ok().map(|f| *f),
                // Renamed in driver 535; the old name still works and is the only one before that.
                reasons: library.get(b"nvmlDeviceGetCurrentClocksThrottleReasons\0").ok().map(|f| *f),
                _library: library,
            })
        }
    }

    fn read(&self) -> Option<Gpu> {
        let d = self.device;
        // SAFETY: `device` came from this NVML session, the library is still loaded, and `checked` passes a pointer
        // to a live value of the type that each function writes.
        unsafe {
            Some(Gpu {
                temp_c: checked(|v| (self.temperature)(d, TEMPERATURE_GPU, v))?.into(),
                use_pct: self.utilization.and_then(|f| checked(|v| f(d, v))).map(|u: Utilization| u.gpu.into()),
                power_w: self.power.and_then(|f| checked(|v| f(d, v))).map(watts),
                // With the power it limits. No card works at 0 W: that is a limit that was not read.
                power_limit_w: self.power_limit.and_then(|f| checked(|v| f(d, v))).filter(|mw| *mw > 0).map(watts),
                clock_mhz: self.clock.and_then(|f| checked(|v| f(d, CLOCK_GRAPHICS, v))).map(i64::from),
                mem_mb: self
                    .memory
                    .and_then(|f| checked(|v| f(d, v)))
                    .and_then(|m: Memory| i64::try_from(m.used >> 20).ok()),
                fan_pct: self.fan.and_then(|f| checked(|v| f(d, v))).map(i64::from),
                reasons: self.reasons.and_then(|f| checked(|v| f(d, v))),
            })
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        // SAFETY: pairs with the successful nvmlInit_v2 in `open`; the library is still loaded here.
        unsafe { (self.shutdown)() };
    }
}

/// Something that may be missing now and appear later, tried at most once per `RETRY`.
struct Retry<T> {
    value: Option<T>,
    next: Option<Instant>,
}

impl<T> Retry<T> {
    const fn new() -> Self {
        Self { value: None, next: None }
    }

    fn get(&mut self, now: Instant, open: impl FnOnce() -> Option<T>) -> Option<&T> {
        if self.value.is_none() && self.next.is_none_or(|t| now >= t) {
            self.next = Some(now + RETRY);
            self.value = open();
        }
        self.value.as_ref()
    }
}

/// The first NVIDIA GPU, if there is one.
pub struct Nvml(Retry<Session>);

impl Nvml {
    pub const fn new() -> Self {
        Self(Retry::new())
    }

    pub fn read(&mut self) -> Option<Gpu> {
        let gpu = self.0.get(Instant::now(), Session::open)?.read();
        if gpu.is_none() {
            self.0.value = None;
        }
        gpu
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_power_limit_follows_the_one_in_force() {
        use std::sync::atomic::{AtomicI32, AtomicU32, Ordering::SeqCst};
        static LIMIT: AtomicU32 = AtomicU32::new(35_000);
        static ANSWER: AtomicI32 = AtomicI32::new(SUCCESS);
        unsafe extern "C" fn nothing() -> c_int {
            SUCCESS
        }
        unsafe extern "C" fn temperature(_: Device, _: c_uint, out: *mut c_uint) -> c_int {
            // SAFETY: `checked` passes a pointer to a live value.
            unsafe { *out = 50 };
            SUCCESS
        }
        unsafe extern "C" fn limit(_: Device, out: *mut c_uint) -> c_int {
            // SAFETY: as above.
            unsafe { *out = LIMIT.load(SeqCst) };
            ANSWER.load(SeqCst)
        }
        let session = Session {
            device: ptr::null_mut(),
            shutdown: nothing,
            temperature,
            clock: None,
            power: None,
            power_limit: Some(limit),
            fan: None,
            utilization: None,
            memory: None,
            reasons: None,
            _library: libloading::os::unix::Library::this().into(),
        };
        let read = || session.read().unwrap().power_limit_w;
        assert_eq!(read(), Some(35.0));
        LIMIT.store(95_000, SeqCst);
        assert_eq!(read(), Some(95.0));
        ANSWER.store(3, SeqCst); // NVML_ERROR_NOT_SUPPORTED
        assert_eq!(read(), None);
    }

    #[test]
    fn a_missing_gpu_is_tried_again_only_after_a_minute() {
        let (mut r, t0, mut tries) = (Retry::new(), Instant::now(), 0);
        for s in [0, 5, 59, 60, 61, 119, 120, 500] {
            let found = r.get(t0 + Duration::from_secs(s), || {
                tries += 1;
                (tries == 3).then_some("gpu")
            });
            assert_eq!(found.is_some(), s >= 120, "{s} s");
        }
        assert_eq!(tries, 3);
    }
}
