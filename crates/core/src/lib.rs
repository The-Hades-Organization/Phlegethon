//! What every Phlegethon crate has to agree on: where files live, the database schema and the test-log format.
pub mod config;
pub mod db;
pub mod legacy;
pub mod lock;
pub mod paths;
pub mod power;
pub mod testlog;
pub mod time;
