//! Prints two readings of this machine, 2 s apart.
use phlegethon_sensors::{Machine, Source};

fn main() {
    let mut machine = Machine::default();
    machine.read();
    std::thread::sleep(std::time::Duration::from_secs(2));
    println!("{:#?}", machine.read());
}
