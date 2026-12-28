//! Writes the test log. Each line is synced before the next one, so it tells where a crash happened.
use phlegethon_core::{testlog, time};
use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
};

pub struct Log {
    file: File,
    pub path: PathBuf,
}

impl Log {
    pub fn create(dir: &Path, wall: i64, tz: &jiff::tz::TimeZone) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let digits: String = time::format(wall, tz).chars().filter(char::is_ascii_digit).collect();
        let (date, hour) = digits.split_at(8);
        let path = dir.join(testlog::file_name(&format!("{date}-{hour}")));
        let mut log = Self { file: File::create_new(&path)?, path };
        log.line(testlog::HEADER)?;
        // Without this, a power cut can lose the name of the file along with all of its lines.
        File::open(dir)?.sync_all()?;
        Ok(log)
    }

    pub fn line(&mut self, text: &str) -> io::Result<()> {
        self.file.write_all(format!("{text}\n").as_bytes())?;
        self.file.sync_all()
    }
}
