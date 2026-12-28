//! How much RAM and disk a test may take, decided right before each phase. The error says why the phase is skipped.
use crate::{disk, memory};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub trait Room {
    /// Bytes of RAM to load.
    fn ram(&self) -> Result<u64, String>;
    /// The directory whose filesystem receives the file.
    fn ssd(&self) -> Result<PathBuf, String>;
}

pub struct Host {
    pub dir: PathBuf,
    /// Block device of the drive whose temperature is read, such as `nvme0n1`.
    pub drive: Option<String>,
}

impl Room for Host {
    fn ram(&self) -> Result<u64, String> {
        let (total, available) = memory::meminfo().ok_or("sem leitura da RAM disponível")?;
        memory::amount(total, available)
    }

    fn ssd(&self) -> Result<PathBuf, String> {
        // The cut-off only protects the drive it measures.
        let drive = self.drive.as_deref().ok_or("não dá para saber qual SSD tem a temperatura lida")?;
        let dir = fs::canonicalize(&self.dir).map_err(|e| e.to_string())?;
        let mounts = fs::read_to_string("/proc/self/mountinfo").map_err(|e| e.to_string())?;
        let source = source_of(&mounts, &dir).and_then(|s| fs::canonicalize(s).ok());
        let device = source.as_deref().and_then(Path::file_name).and_then(|n| n.to_str());
        if !device.is_some_and(|d| belongs_to(Path::new("/sys/class/block"), d, drive)) {
            return Err(format!("os dados não ficam no SSD com temperatura lida ({drive})"));
        }
        let file =
            disk::scratch(&dir).map_err(|e| format!("o sistema de arquivos não aceita um arquivo sem nome: {e}"))?;
        let (total, available) = disk::space(&file).map_err(|e| e.to_string())?;
        if !disk::fits(total, available) {
            return Err(format!("só há {} livres no disco", memory::gigabytes(available)));
        }
        Ok(dir)
    }
}

/// The device mounted where `dir` is, from the text of `mountinfo`.
fn source_of(mounts: &str, dir: &Path) -> Option<String> {
    mounts
        .lines()
        .filter_map(|line| {
            let (left, right) = line.split_once(" - ")?;
            let point = left.split(' ').nth(4)?.replace("\\040", " ");
            dir.starts_with(&point).then_some((point.len(), right.split(' ').nth(1)?.to_owned()))
        })
        // The longest path, and the last one mounted there. `max_by_key` keeps the last of equals.
        .max_by_key(|(len, _)| *len)
        .map(|(_, source)| source)
}

/// Whether `device` is the drive, one of its partitions, or something built only on them, such as an encrypted volume.
fn belongs_to(sys: &Path, device: &str, drive: &str) -> bool {
    let path = sys.join(device);
    let slaves: Vec<String> = fs::read_dir(path.join("slaves"))
        .map(|d| d.filter_map(|e| e.ok()?.file_name().into_string().ok()).collect())
        .unwrap_or_default();
    if !slaves.is_empty() {
        return slaves.iter().all(|s| belongs_to(sys, s, drive));
    }
    fs::canonicalize(path).is_ok_and(|p| p.components().any(|c| c.as_os_str() == drive))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn finds_the_device_of_the_longest_mount() {
        let mounts = "\
22 1 0:21 / / rw shared:1 - btrfs /dev/nvme0n1p3 rw
23 22 0:21 /@home /home rw shared:2 - btrfs /dev/nvme1n1p1 rw
24 23 8:1 / /home/a\\040b rw - ext4 /dev/sda1 rw
25 22 0:30 / /tmp rw - tmpfs tmpfs rw
";
        let of = |dir: &str| source_of(mounts, Path::new(dir)).unwrap();
        assert_eq!(of("/var/lib"), "/dev/nvme0n1p3");
        assert_eq!(of("/home/me/data"), "/dev/nvme1n1p1");
        assert_eq!(of("/homes"), "/dev/nvme0n1p3");
        assert_eq!(of("/home/a b/x"), "/dev/sda1");
        assert_eq!(of("/tmp/x"), "tmpfs");
    }

    #[test]
    fn only_the_measured_drive_is_accepted_even_under_encryption() {
        let root = tempfile::tempdir().unwrap();
        let (devices, class) = (root.path().join("devices"), root.path().join("class"));
        fs::create_dir_all(&class).unwrap();
        for path in ["nvme0n1/nvme0n1p3", "nvme1n1/nvme1n1p1", "virtual/dm-0/slaves", "virtual/dm-1/slaves"] {
            fs::create_dir_all(devices.join(path)).unwrap();
        }
        for (name, path) in [
            ("nvme0n1p3", "nvme0n1/nvme0n1p3"),
            ("nvme1n1p1", "nvme1n1/nvme1n1p1"),
            ("dm-0", "virtual/dm-0"),
            ("dm-1", "virtual/dm-1"),
        ] {
            symlink(devices.join(path), class.join(name)).unwrap();
        }
        fs::write(devices.join("virtual/dm-0/slaves/nvme0n1p3"), "").unwrap();
        fs::write(devices.join("virtual/dm-1/slaves/nvme0n1p3"), "").unwrap();
        fs::write(devices.join("virtual/dm-1/slaves/nvme1n1p1"), "").unwrap();
        let on = |device| belongs_to(&class, device, "nvme0n1");
        assert!(on("nvme0n1p3") && on("dm-0"));
        assert!(!on("nvme1n1p1") && !on("dm-1") && !on("tmpfs"));
    }
}
