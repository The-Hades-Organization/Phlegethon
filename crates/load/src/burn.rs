//! CPU load generator.
use std::{hint::black_box, thread};

const ROUNDS: u32 = 1_000_000;
const FACTOR: f32 = 0.999_999;
const STEP: f32 = 0.000_001;

/// Loads `threads` CPU threads until the process is killed.
pub fn burn_cpu(threads: usize) -> ! {
    name_process();
    for _ in 0..threads {
        if let Err(e) = thread::Builder::new().name("phlegethon-cpu".into()).spawn(|| worker()) {
            eprintln!("não foi possível criar a thread de carga: {e}");
            std::process::exit(1);
        }
    }
    loop {
        thread::park();
    }
}

/// Launched through `/proc/self/exe`, the process would show up as "exe" in `top`.
fn name_process() {
    // SAFETY: PR_SET_NAME copies at most 16 bytes from a NUL-terminated string.
    unsafe { libc::prctl(libc::PR_SET_NAME, c"phlegethon-cpu".as_ptr()) };
}

fn worker() -> ! {
    let mut x: [f32; 64] = std::array::from_fn(|i| 1.0 + i as f32 * 0.001);
    #[cfg(target_arch = "x86_64")]
    if std::arch::is_x86_feature_detected!("fma") {
        loop {
            // SAFETY: the CPU has FMA, checked above.
            unsafe { fused_pass(&mut x) };
            black_box(x.iter().sum::<f32>());
        }
    }
    loop {
        plain_pass(&mut x);
        black_box(x.iter().sum::<f32>());
    }
}

/// The logs recorded before the Rust port came from a C program in which GCC had swapped the two loops: one scalar
/// chain of fused multiply-adds per element, limited by latency. Going over the 64 elements in the inner loop is the
/// same arithmetic, but it vectorizes, runs much hotter, and the results would stop being comparable.
#[cfg(target_arch = "x86_64")]
#[inline(never)]
#[target_feature(enable = "fma")]
fn fused_pass(x: &mut [f32; 64]) {
    for v in x {
        let mut a = *v;
        for _ in 0..ROUNDS {
            a = a.mul_add(FACTOR, STEP);
        }
        *v = a;
    }
}

#[inline(never)]
fn plain_pass(x: &mut [f32; 64]) {
    for v in x {
        let mut a = *v;
        for _ in 0..ROUNDS {
            a = a * FACTOR + STEP;
        }
        *v = a;
    }
}
