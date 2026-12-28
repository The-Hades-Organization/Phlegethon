//! OpenCL load generator for NVIDIA cards.
use anyhow::{Context, bail, ensure};
use libloading::Library;
use std::{
    ffi::{CStr, c_char, c_void},
    ptr::{null, null_mut},
    thread,
    time::{Duration, Instant},
};

type Ptr = *mut c_void;

const DEVICE_TYPE_GPU: u64 = 4;
const DEVICE_NAME: u32 = 0x102B;
const MEM_READ_WRITE: u64 = 1;
const ITEMS: usize = 1 << 20;
/// 256 MiB of floats.
const WORDS: usize = 1 << 26;

/// The mask is `WORDS - 1`. The kernel is the one the older logs were recorded with: changing it breaks comparisons.
const KERNEL: &CStr = c"__kernel void burn(__global float *m, int it){
 uint g=get_global_id(0), p=g*64u; float4 a=(float4)(g*1e-6f+1.0f), b=a+0.1f, c=a+0.2f;
 for(int i=0;i<it;i++){
  for(int k=0;k<16;k++){ a=mad(a,(float4)(0.999f),b*1e-4f); b=mad(b,(float4)(0.998f),c*1e-4f); c=mad(c,(float4)(0.997f),a*1e-4f); }
  p=(p*1664525u+1013904223u)&67108863u; a.x+=m[p]*1e-6f; }
 m[g]=a.x+b.y+c.z; }";

/// Loads the NVIDIA GPU for `duty` of the time (above 0, up to 1) until the process is killed or OpenCL fails.
pub fn burn_gpu(duty: f32) -> anyhow::Result<()> {
    check_duty(duty)?;
    // SAFETY: loading the system OpenCL loader only runs its own initializers.
    let lib = unsafe { Library::new("libOpenCL.so.1") }.context("libOpenCL.so.1 não carregou")?;
    let cl = Api::load(&lib)?;
    let device = cl.nvidia()?;
    let mut e = 0;
    // SAFETY: every call follows the OpenCL 1.2 signature declared in `Api`. Pointers passed in are either null where
    // the specification allows it or point to locals that outlive the call, and each handle is checked before use.
    unsafe {
        let context = (cl.create_context)(null(), 1, &device, null(), null(), &mut e);
        check(e, "contexto")?;
        let queue = (cl.create_queue)(context, device, 0, &mut e);
        check(e, "fila")?;
        let program = (cl.create_program)(context, 1, &KERNEL.as_ptr(), null(), &mut e);
        check(e, "programa")?;
        check((cl.build_program)(program, 0, null(), c"".as_ptr(), null(), null()), "compilação")?;
        let kernel = (cl.create_kernel)(program, c"burn".as_ptr(), &mut e);
        check(e, "kernel")?;
        let buffer = (cl.create_buffer)(context, MEM_READ_WRITE, WORDS * 4, null(), &mut e);
        check(e, "buffer")?;
        check((cl.set_arg)(kernel, 0, size_of::<Ptr>(), (&raw const buffer).cast()), "arg0")?;
        let mut iterations: i32 = 8;
        loop {
            check((cl.set_arg)(kernel, 1, size_of::<i32>(), (&raw const iterations).cast()), "arg1")?;
            let start = Instant::now();
            check((cl.enqueue)(queue, kernel, 1, null(), &ITEMS, null(), 0, null(), null()), "enqueue")?;
            check((cl.finish)(queue), "finish")?;
            let took = start.elapsed();
            iterations = next_iterations(iterations, took);
            if duty < 1.0 {
                thread::sleep(rest(took, duty));
            }
        }
    }
}

fn check_duty(duty: f32) -> anyhow::Result<()> {
    ensure!(duty > 0.0 && duty <= 1.0, "a carga da GPU vai de 0 (exclusivo) a 1, e veio {duty}");
    Ok(())
}

/// Keeps each block around 25 ms, so the screen keeps responding.
fn next_iterations(current: i32, took: Duration) -> i32 {
    if took < Duration::from_millis(15) {
        (current * 2).min(1 << 16)
    } else if took > Duration::from_millis(50) {
        (current / 2).max(1)
    } else {
        current
    }
}

fn rest(took: Duration, duty: f32) -> Duration {
    let duty = f64::from(duty);
    took.mul_f64((1.0 - duty) / duty)
}

fn check(code: i32, what: &str) -> anyhow::Result<()> {
    ensure!(code == 0, "OpenCL {what}: erro {code}");
    Ok(())
}

struct Api {
    platform_ids: unsafe extern "C" fn(u32, *mut Ptr, *mut u32) -> i32,
    device_ids: unsafe extern "C" fn(Ptr, u64, u32, *mut Ptr, *mut u32) -> i32,
    device_info: unsafe extern "C" fn(Ptr, u32, usize, Ptr, *mut usize) -> i32,
    create_context: unsafe extern "C" fn(*const isize, u32, *const Ptr, *const c_void, *const c_void, *mut i32) -> Ptr,
    create_queue: unsafe extern "C" fn(Ptr, Ptr, u64, *mut i32) -> Ptr,
    create_program: unsafe extern "C" fn(Ptr, u32, *const *const c_char, *const usize, *mut i32) -> Ptr,
    build_program: unsafe extern "C" fn(Ptr, u32, *const Ptr, *const c_char, *const c_void, *const c_void) -> i32,
    create_kernel: unsafe extern "C" fn(Ptr, *const c_char, *mut i32) -> Ptr,
    create_buffer: unsafe extern "C" fn(Ptr, u64, usize, *const c_void, *mut i32) -> Ptr,
    set_arg: unsafe extern "C" fn(Ptr, u32, usize, *const c_void) -> i32,
    enqueue: unsafe extern "C" fn(
        Ptr,
        Ptr,
        u32,
        *const usize,
        *const usize,
        *const usize,
        u32,
        *const Ptr,
        *const Ptr,
    ) -> i32,
    finish: unsafe extern "C" fn(Ptr) -> i32,
}

impl Api {
    /// The function pointers are only valid while `lib` is loaded.
    fn load(lib: &Library) -> anyhow::Result<Self> {
        // SAFETY: each symbol is stored with the C signature the OpenCL headers give it.
        unsafe {
            Ok(Self {
                platform_ids: *lib.get(b"clGetPlatformIDs\0")?,
                device_ids: *lib.get(b"clGetDeviceIDs\0")?,
                device_info: *lib.get(b"clGetDeviceInfo\0")?,
                create_context: *lib.get(b"clCreateContext\0")?,
                create_queue: *lib.get(b"clCreateCommandQueue\0")?,
                create_program: *lib.get(b"clCreateProgramWithSource\0")?,
                build_program: *lib.get(b"clBuildProgram\0")?,
                create_kernel: *lib.get(b"clCreateKernel\0")?,
                create_buffer: *lib.get(b"clCreateBuffer\0")?,
                set_arg: *lib.get(b"clSetKernelArg\0")?,
                enqueue: *lib.get(b"clEnqueueNDRangeKernel\0")?,
                finish: *lib.get(b"clFinish\0")?,
            })
        }
    }

    /// The last NVIDIA platform wins, as before.
    fn nvidia(&self) -> anyhow::Result<Ptr> {
        let mut found = null_mut();
        // SAFETY: counts and buffers match the sizes passed along with them.
        unsafe {
            let mut n = 0;
            check((self.platform_ids)(0, null_mut(), &mut n), "plataformas")?;
            let mut platforms = vec![null_mut(); n as usize];
            check((self.platform_ids)(n, platforms.as_mut_ptr(), null_mut()), "plataformas")?;
            for platform in platforms {
                let (mut device, mut count) = (null_mut(), 0);
                if (self.device_ids)(platform, DEVICE_TYPE_GPU, 1, &mut device, &mut count) != 0 {
                    continue;
                }
                let mut name = [0u8; 256];
                (self.device_info)(device, DEVICE_NAME, name.len(), name.as_mut_ptr().cast(), null_mut());
                let name = CStr::from_bytes_until_nul(&name).unwrap_or_default().to_string_lossy();
                if name.contains("NVIDIA") {
                    println!("GPU: {name}");
                    found = device;
                }
            }
        }
        if found.is_null() {
            bail!("GPU NVIDIA não encontrada no OpenCL");
        }
        Ok(found)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_stay_near_25_ms_and_the_rest_follows_the_duty() {
        let ms = Duration::from_millis;
        assert_eq!(next_iterations(8, ms(14)), 16);
        assert_eq!(next_iterations(8, ms(15)), 8);
        assert_eq!(next_iterations(8, ms(50)), 8);
        assert_eq!(next_iterations(8, ms(51)), 4);
        assert_eq!(next_iterations(1, ms(51)), 1);
        assert_eq!(next_iterations(1 << 16, ms(1)), 1 << 16);
        assert_eq!(rest(ms(25), 0.5), ms(25));
        assert!(rest(ms(10), 0.1).abs_diff(ms(90)) < Duration::from_micros(1));
    }

    #[test]
    fn the_kernel_mask_matches_the_buffer() {
        assert!(KERNEL.to_str().unwrap().contains(&format!("&{}u;", WORDS - 1)));
    }

    #[test]
    fn a_duty_outside_the_range_is_refused() {
        for bad in [0.0, -1.0, 1.1, f32::NAN, f32::INFINITY] {
            assert!(check_duty(bad).is_err(), "{bad}");
        }
        assert!(check_duty(0.1).is_ok() && check_duty(1.0).is_ok());
    }
}
