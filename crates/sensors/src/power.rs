//! `/sys/class/power_supply`: whether the machine is on battery.
use phlegethon_core::power::PowerSource;
use std::{fs, io, path::Path};

/// `sys` is `/sys`, or a fake one in tests. `None` when it cannot be told, which is not the same as a desktop.
///
/// The directory also lists what is not the supply of the machine. Mice, keyboards, headsets and gamepads have a battery
/// with `scope=Device`, and a UPS has a type of its own: neither turns a desktop into a laptop.
pub fn power_source(sys: &Path) -> Option<PowerSource> {
    let (mut online, mut offline, mut doubt) = (false, false, false);
    let mut batteries = Vec::new();
    for entry in fs::read_dir(sys.join("class/power_supply")).ok()? {
        let dir = entry.ok()?.path();
        let read = |file: &str| fs::read_to_string(dir.join(file)).map(|t| t.trim().to_owned());
        let Ok(kind) = read("type") else {
            doubt = true;
            continue;
        };
        match read("scope") {
            Ok(scope) if scope == "Device" => continue,
            // Most supplies of the system have no scope. One that has just been unplugged has nothing at all.
            Err(e) if e.kind() != io::ErrorKind::NotFound || !dir.join("type").exists() => {
                doubt = true;
                continue;
            }
            _ => {}
        }
        if kind == "Battery" {
            batteries.push(dir.join("status"));
        } else if kind == "Mains" || kind == "Wireless" || kind.starts_with("USB") {
            // A laptop with USB-C has one supply for each port. 2 is a charger with a programmable voltage.
            match read("online").ok().and_then(|v| v.parse::<i64>().ok()) {
                Some(0) => offline = true,
                Some(_) => online = true,
                None => {}
            }
        }
    }
    if batteries.is_empty() {
        return (!doubt).then_some(PowerSource::NotApplicable);
    }
    if online {
        return Some(PowerSource::Ac);
    }
    // Some machines do not list the USB-C charger, but the battery knows that it is being charged.
    let status: Vec<String> = batteries.iter().filter_map(|f| fs::read_to_string(f).ok()).collect();
    let any = |wanted: &str| status.iter().any(|s| s.trim() == wanted);
    if any("Charging") {
        Some(PowerSource::Ac)
    } else if any("Discharging") || offline {
        Some(PowerSource::Battery)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use PowerSource::{Ac, Battery, NotApplicable};

    /// Each supply is a name and its files, as `file=content`.
    fn of(supplies: &[(&str, &str)]) -> Option<PowerSource> {
        let sys = tempfile::tempdir().unwrap();
        let class = sys.path().join("class/power_supply");
        fs::create_dir_all(&class).unwrap();
        for (name, files) in supplies {
            fs::create_dir(class.join(name)).unwrap();
            for (file, content) in files.split(' ').filter_map(|f| f.split_once('=')) {
                fs::write(class.join(name).join(file), format!("{}\n", content.replace('_', " "))).unwrap();
            }
        }
        power_source(sys.path())
    }

    const MOUSE: (&str, &str) = ("hidpp_battery_0", "type=Battery scope=Device status=Discharging online=1");

    #[test]
    fn a_desktop_has_no_source_whatever_is_plugged_into_it() {
        assert_eq!(of(&[]), Some(NotApplicable));
        let gamepad = ("ps-controller-battery-0", "type=Battery scope=Device status=Charging");
        let phone = ("ucsi-source-psy-1", "type=USB scope=Device online=1");
        let ups = ("ups0", "type=UPS status=Discharging");
        assert_eq!(of(&[MOUSE, gamepad, phone, ups]), Some(NotApplicable));
        assert_eq!(of(&[("ucsi-source-psy-1", "type=USB online=0")]), Some(NotApplicable));
    }

    #[test]
    fn a_laptop_is_on_ac_when_any_of_its_supplies_is_online() {
        let bat = |status: &'static str| ("BAT0", status);
        let (full, going) = (bat("type=Battery status=Full"), bat("type=Battery status=Discharging"));
        assert_eq!(of(&[("AC", "type=Mains online=1"), full]), Some(Ac));
        assert_eq!(of(&[("AC", "type=Mains online=0"), going]), Some(Battery));
        // Just unplugged, before the battery notices.
        assert_eq!(of(&[("AC", "type=Mains online=0"), full]), Some(Battery));
        // Charged by one of the USB-C ports, which are supplies too.
        let ports = [("AC", "type=Mains online=0"), ("usb1", "type=USB online=0"), ("usb2", "type=USB online=2")];
        assert_eq!(of(&[&ports[..], &[going]].concat()), Some(Ac));
        assert_eq!(of(&[&ports[..2], &[going]].concat()), Some(Battery));
        // A mouse says nothing about the laptop.
        assert_eq!(of(&[("AC", "type=Mains online=1"), full, MOUSE]), Some(Ac));
        let charged_mouse = ("mouse", "type=Battery scope=Device status=Charging");
        assert_eq!(of(&[("AC", "type=Mains online=0"), going, charged_mouse]), Some(Battery));
    }

    #[test]
    fn without_a_supply_to_ask_the_battery_answers() {
        let scoped = |status: &str| of(&[("BAT0", &format!("type=Battery scope=System status={status}"))]);
        assert_eq!((scoped("Charging"), scoped("Discharging")), (Some(Ac), Some(Battery)));
        assert_eq!((scoped("Full"), scoped("Not_charging"), scoped("Unknown")), (None, None, None));
        // Two batteries, used one at a time.
        let two = [("BAT0", "type=Battery status=Unknown"), ("BAT1", "type=Battery status=Discharging")];
        assert_eq!(of(&two), Some(Battery));
        // Charging with an adapter that the firmware does not report.
        assert_eq!(of(&[("AC", "type=Mains online=0"), ("BAT0", "type=Battery status=Charging")]), Some(Ac));
    }

    #[test]
    fn what_cannot_be_read_is_unknown_and_never_a_desktop() {
        assert_eq!(power_source(Path::new("/nonexistent")), None);
        assert_eq!(of(&[("gone", "")]), None);
        assert_eq!(of(&[("gone", ""), ("AC", "type=Mains online=1"), ("BAT0", "type=Battery")]), Some(Ac));
        assert_eq!(of(&[("AC", "type=Mains"), ("BAT0", "type=Battery")]), None);
    }
}
