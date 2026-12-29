use crate::{Reading, Source, nvml::Nvml, power::power_source};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Instant,
};

const CPU_CHIPS: [&str; 2] = ["k10temp", "coretemp"];

/// Counters that only mean something as a difference between two readings.
#[derive(Clone, Copy)]
struct Counters {
    at: Instant,
    cpu: Option<Cpu>,
    disk: Option<Disk>,
}

#[derive(Clone, Copy)]
struct Cpu {
    total: u64,
    idle: u64,
}

/// 512-byte sectors, whatever the size of the disk's own sectors.
#[derive(Clone, Copy)]
struct Disk {
    read: u64,
    written: u64,
}

/// The sensors of this machine. Rates (`cpu_use`, disk) need a previous reading, so the first one has none.
pub struct Machine {
    proc: PathBuf,
    sys: PathBuf,
    nvml: Option<Nvml>,
    cpu_c: Option<PathBuf>,
    ssd_c: Option<PathBuf>,
    apu_w: Option<PathBuf>,
    /// Block device of the drive that `ssd_c` belongs to, such as `nvme0n1`.
    disk: Option<String>,
    previous: Option<Counters>,
}

impl Default for Machine {
    fn default() -> Self {
        Self { nvml: Some(Nvml::new()), ..Self::at(Path::new("/")) }
    }
}

impl Machine {
    /// Reads `proc/` and `sys/` under `root`, without NVML. For tests with a fake tree.
    pub fn at(root: &Path) -> Self {
        Self {
            proc: root.join("proc"),
            sys: root.join("sys"),
            nvml: None,
            cpu_c: None,
            ssd_c: None,
            apu_w: None,
            disk: None,
            previous: None,
        }
    }

    /// The drive that `ssd_c` and the disk rates belong to, such as `nvme0n1`. Known after the first reading.
    pub fn drive(&self) -> Option<&str> {
        self.disk.as_deref()
    }

    /// hwmon numbers change between boots and when a driver reloads, so chips are found by name.
    fn discover(&mut self) {
        let mut chips: Vec<(u32, String, PathBuf)> = entries(&self.sys.join("class/hwmon"))
            .filter_map(|(name, path)| {
                let number = name.strip_prefix("hwmon")?.parse().ok()?;
                Some((number, fs::read_to_string(path.join("name")).ok()?.trim().to_owned(), path))
            })
            .collect();
        chips.sort();
        let first = |names: &[&str], files: &[&str]| {
            let of_chip = chips.iter().filter(|(_, name, _)| names.contains(&name.as_str()));
            of_chip.flat_map(|(_, _, dir)| files.iter().map(|f| dir.join(f))).find(|f| f.exists())
        };
        self.cpu_c = first(&CPU_CHIPS, &["temp1_input"]);
        self.apu_w = first(&["amdgpu"], &["power1_input", "power1_average"]);

        // With more than one drive, temperature and traffic must come from the same one.
        let ssd = chips
            .iter()
            .filter(|(_, name, dir)| name == "nvme" && dir.join("temp1_input").exists())
            .map(|(_, _, dir)| (controller(dir), dir))
            .min();
        self.ssd_c = ssd.as_ref().map(|(_, dir)| dir.join("temp1_input"));
        let mut disks: Vec<(u32, u32, String)> = entries(&self.sys.join("block"))
            .filter_map(|(name, _)| {
                let (c, n) = name.strip_prefix("nvme")?.split_once('n')?;
                Some((c.parse().ok()?, n.parse().ok()?, name.clone()))
            })
            .collect();
        disks.sort();
        let wanted = ssd.and_then(|(c, _)| c);
        let same = disks.iter().find(|(c, ..)| wanted.is_none_or(|w| w == *c));
        self.disk = same.map(|(.., name)| name.clone());
    }

    fn counters(&self) -> Counters {
        let cpu = fs::read_to_string(self.proc.join("stat")).ok().and_then(|t| parse_cpu(&t));
        let disk = self
            .disk
            .as_deref()
            .and_then(|name| fs::read_to_string(self.proc.join("diskstats")).ok().and_then(|t| parse_disk(&t, name)));
        Counters { at: Instant::now(), cpu, disk }
    }

    fn clock_mhz(&self) -> Option<i64> {
        let (mut sum, mut count) = (0.0, 0u32);
        for (name, path) in entries(&self.sys.join("devices/system/cpu")) {
            let is_cpu =
                name.strip_prefix("cpu").is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
            if let Some(khz) = is_cpu.then(|| number(&path.join("cpufreq/scaling_cur_freq"))).flatten()
                && khz > 0.0
            {
                sum += khz;
                count += 1;
            }
        }
        (count > 0).then(|| (sum / f64::from(count) / 1000.0).round() as i64)
    }

    fn memory(&self) -> (Option<i64>, Option<i64>) {
        let Ok(text) = fs::read_to_string(self.proc.join("meminfo")) else { return (None, None) };
        let kb = |key: &str| -> Option<i64> {
            text.lines().find_map(|l| l.strip_prefix(key)?.strip_prefix(':')?.split_whitespace().next()?.parse().ok())
        };
        let used = |total, free| Some((kb(total)? - kb(free)?) >> 10);
        (used("MemTotal", "MemAvailable"), used("SwapTotal", "SwapFree"))
    }
}

impl Source for Machine {
    fn read(&mut self) -> Reading {
        let sensor = |file: &Option<PathBuf>, unit: f64| Some(tenths(number(file.as_deref()?)? / unit));
        let read = |m: &Self| (sensor(&m.cpu_c, 1e3), sensor(&m.ssd_c, 1e3), sensor(&m.apu_w, 1e6));
        let mut values = read(self);
        // Also covers the first reading, and costs a few small reads where a sensor does not exist at all.
        if values.0.is_none() || values.1.is_none() || values.2.is_none() {
            self.discover();
            values = read(self);
        }
        let (cpu_c, ssd_c, apu_w) = values;
        let now = self.counters();
        let before = self.previous.replace(now);
        let (cpu_use, disk) = before.map_or((None, None), |b| (cpu_use(b, now), disk_rates(b, now)));
        let (ram_mb, swap_mb) = self.memory();
        Reading {
            cpu_c,
            cpu_use,
            cpu_mhz: self.clock_mhz(),
            apu_w,
            gpu: self.nvml.as_mut().and_then(Nvml::read),
            ssd_c,
            ssd_read_kbs: disk.map(|d| d.0),
            ssd_written_kbs: disk.map(|d| d.1),
            ram_mb,
            swap_mb,
            power_source: power_source(&self.sys),
        }
    }
}

fn entries(dir: &Path) -> impl Iterator<Item = (String, PathBuf)> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| Some((e.file_name().into_string().ok()?, e.path())))
}

fn number(file: &Path) -> Option<f64> {
    fs::read_to_string(file).ok()?.trim().parse().ok()
}

/// Decimal rounding, so the value is the one that `sensors` prints: 55.85 is 55.9 and 64.25 is 64.2.
fn tenths(v: f64) -> f64 {
    format!("{v:.1}").parse().unwrap_or(v)
}

/// 0 for a hwmon whose `device` is the controller `nvme0`.
fn controller(hwmon: &Path) -> Option<u32> {
    fs::canonicalize(hwmon.join("device")).ok()?.file_name()?.to_str()?.strip_prefix("nvme")?.parse().ok()
}

fn parse_cpu(stat: &str) -> Option<Cpu> {
    let fields = stat.lines().next()?.strip_prefix("cpu ")?.split_whitespace();
    // guest and guest_nice, after the first eight, are already counted in user and nice
    let t: Vec<u64> = fields.take(8).map_while(|x| x.parse().ok()).collect();
    Some(Cpu { total: t.iter().sum(), idle: t.get(3)? + t.get(4)? })
}

fn parse_disk(diskstats: &str, name: &str) -> Option<Disk> {
    let line = diskstats.lines().find(|l| l.split_whitespace().nth(2) == Some(name))?;
    let mut fields = line.split_whitespace().skip(5);
    Some(Disk { read: fields.next()?.parse().ok()?, written: fields.nth(3)?.parse().ok()? })
}

fn cpu_use(before: Counters, now: Counters) -> Option<f64> {
    let (a, b) = (before.cpu?, now.cpu?);
    let total = b.total.checked_sub(a.total).filter(|t| *t > 0)?;
    // iowait may go backwards
    let idle = b.idle.saturating_sub(a.idle);
    Some(tenths(100.0 * (1.0 - idle as f64 / total as f64)).clamp(0.0, 100.0))
}

fn disk_rates(before: Counters, now: Counters) -> Option<(i64, i64)> {
    let (a, b) = (before.disk?, now.disk?);
    let seconds = now.at.duration_since(before.at).as_secs_f64();
    let kbs = |a: u64, b: u64| Some((b.checked_sub(a)? as f64 / 2.0 / seconds).round() as i64);
    if seconds > 0.0 { Some((kbs(a.read, b.read)?, kbs(a.written, b.written)?)) } else { None }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{os::unix::fs::symlink, time::Duration};

    struct Tree(tempfile::TempDir);

    impl Tree {
        fn new() -> Self {
            Self(tempfile::tempdir().unwrap())
        }
        fn put(&self, file: &str, text: &str) -> &Self {
            let file = self.0.path().join(file);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
            self
        }
        fn chip(&self, n: u32, name: &str, file: &str, value: &str) -> &Self {
            self.put(&format!("sys/class/hwmon/hwmon{n}/name"), &format!("{name}\n"))
                .put(&format!("sys/class/hwmon/hwmon{n}/{file}"), &format!("{value}\n"))
        }
        fn nvme(&self, hwmon: u32, controller: u32, temp: &str) -> &Self {
            self.chip(hwmon, "nvme", "temp1_input", temp);
            let device = format!("sys/devices/nvme{controller}");
            fs::create_dir_all(self.0.path().join(&device)).unwrap();
            let link = self.0.path().join(format!("sys/class/hwmon/hwmon{hwmon}/device"));
            symlink(self.0.path().join(device), link).unwrap();
            self
        }
        fn machine(&self) -> Machine {
            Machine::at(self.0.path())
        }
    }

    #[test]
    fn an_empty_machine_reads_nothing_instead_of_zero() {
        let tree = Tree::new();
        let mut m = tree.machine();
        assert_eq!(m.read(), Reading::default());
        assert_eq!(m.read(), Reading::default());
    }

    #[test]
    fn reads_an_amd_machine() {
        let tree = Tree::new();
        tree.chip(1, "k10temp", "temp1_input", "59750")
            .chip(2, "amdgpu", "power1_input", "28004000")
            .nvme(0, 0, "47850")
            .put(
                "proc/meminfo",
                "MemTotal: 16000000 kB\nMemFree: 1 kB\nMemAvailable: 9856000 kB\nSwapTotal: 2048 kB\nSwapFree: 0 kB\n",
            )
            .put("sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq", "4200000")
            .put("sys/devices/system/cpu/cpu11/cpufreq/scaling_cur_freq", "2000000")
            .put("sys/devices/system/cpu/cpufreq/scaling_cur_freq", "9999999");
        let r = tree.machine().read();
        assert_eq!((r.cpu_c, r.ssd_c, r.apu_w), (Some(59.8), Some(47.9), Some(28.0)));
        assert_eq!((r.cpu_mhz, r.ram_mb, r.swap_mb), (Some(3100), Some(6000), Some(2)));
        assert_eq!((r.gpu, r.cpu_use, r.ssd_read_kbs), (None, None, None));
    }

    #[test]
    fn the_power_source_is_read_again_every_time() {
        use phlegethon_core::power::PowerSource::{Ac, Battery};
        let tree = Tree::new();
        tree.put("sys/class/power_supply/BAT0/type", "Battery").put("sys/class/power_supply/AC/type", "Mains");
        let mut m = tree.machine();
        for (online, source) in [("1", Ac), ("0", Battery), ("1", Ac)] {
            tree.put("sys/class/power_supply/AC/online", online);
            assert_eq!(m.read().power_source, Some(source));
        }
    }

    #[test]
    fn accepts_intel_and_a_sensor_that_appears_moves_or_leaves() {
        let tree = Tree::new();
        let mut m = tree.machine();
        assert_eq!(m.read().cpu_c, None);
        tree.chip(3, "coretemp", "temp1_input", "41000");
        assert_eq!(m.read().cpu_c, Some(41.0));
        let dir = tree.0.path().join("sys/class/hwmon");
        fs::rename(dir.join("hwmon3"), dir.join("hwmon5")).unwrap();
        assert_eq!(m.read().cpu_c, Some(41.0));
        fs::remove_dir_all(dir.join("hwmon5")).unwrap();
        assert_eq!(m.read().cpu_c, None);
    }

    #[test]
    fn temperature_and_traffic_come_from_the_same_drive() {
        let tree = Tree::new();
        tree.nvme(0, 1, "60000").nvme(4, 0, "40000");
        for d in ["nvme1n1", "nvme0n1", "sda"] {
            tree.put(&format!("sys/block/{d}/size"), "1");
        }
        let mut m = tree.machine();
        assert_eq!(m.read().ssd_c, Some(40.0));
        assert_eq!(m.disk.as_deref(), Some("nvme0n1"));
    }

    #[test]
    fn rates_come_from_differences() {
        let stat = |user: u64, idle: u64, wait: u64| {
            parse_cpu(&format!("cpu  {user} 0 0 {idle} {wait} 0 0 0 77 0\ncpu0 1 1 1 1\n"))
        };
        let disk = |r: u64, w: u64| {
            parse_disk(&format!(" 259 1 nvme0n1p1 9 9 9 9 9 9 9\n 259 0 nvme0n1 1 2 {r} 3 4 5 {w} 6\n"), "nvme0n1")
        };
        let t0 = Instant::now();
        let a = Counters { at: t0, cpu: stat(100, 800, 100), disk: disk(1000, 500) };
        let b = Counters { at: t0 + Duration::from_secs(5), cpu: stat(150, 940, 110), disk: disk(21000, 500) };
        assert_eq!(cpu_use(a, b), Some(25.0));
        assert_eq!(disk_rates(a, b), Some((2000, 0)));
        // A counter that went back or a disk that left is not a rate of zero.
        assert_eq!((cpu_use(b, a), disk_rates(b, Counters { at: b.at + Duration::from_secs(1), ..a })), (None, None));
        assert_eq!(disk_rates(a, Counters { disk: None, ..b }), None);
    }
}
