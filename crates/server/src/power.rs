//! Which readings have the same power source, and may be compared.
//!
//! On a machine that never showed a battery there is nothing to tell apart: "not applicable" and the unknown of the older
//! history are the same condition, so a desktop keeps every comparison. Once a battery was seen, the older history could
//! have been on either source, and it is compared with nothing, not even with itself.
use phlegethon_core::power::PowerSource;
use serde::Serialize;

/// The source of a minute or of a whole test.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Power {
    /// No battery in place, on a machine that has had one.
    None,
    Ac,
    Battery,
    Changed,
    Unknown,
}

impl From<PowerSource> for Power {
    fn from(source: PowerSource) -> Self {
        match source {
            PowerSource::NotApplicable => Self::None,
            PowerSource::Ac => Self::Ac,
            PowerSource::Battery => Self::Battery,
        }
    }
}

impl Power {
    /// From `minute.power_source`.
    pub fn from_code(code: Option<i64>) -> Self {
        match code {
            Some(PowerSource::CHANGED) => Self::Changed,
            code => code.and_then(PowerSource::from_code).map_or(Self::Unknown, Into::into),
        }
    }

    /// Of a whole test. One reading without a source is enough not to know.
    pub fn of(readings: impl IntoIterator<Item = Option<PowerSource>>) -> Self {
        let (mut known, mut missing) = (None, false);
        for reading in readings {
            match (known, reading) {
                (_, None) => missing = true,
                (Some(a), Some(b)) if a != b => return Self::Changed,
                _ => known = reading,
            }
        }
        known.filter(|_| !missing).map_or(Self::Unknown, Into::into)
    }

    /// `None` on a machine without a battery: there is nothing to show, and everything compares.
    pub fn on(self, battery: bool) -> Option<Self> {
        (battery || matches!(self, Self::Ac | Self::Battery | Self::Changed)).then_some(self)
    }
}

/// Whether readings of this condition may be compared with others of the same one.
pub fn comparable(power: Option<Power>) -> bool {
    !matches!(power, Some(Power::Changed | Power::Unknown))
}

#[cfg(test)]
mod tests {
    use super::*;
    use PowerSource::{Ac, Battery, NotApplicable};

    #[test]
    fn a_test_has_one_source_only_if_every_reading_does() {
        assert_eq!(Power::of([Some(Ac), Some(Ac)]), Power::Ac);
        assert_eq!(Power::of([Some(Ac), Some(Battery), None]), Power::Changed);
        assert_eq!(Power::of([Some(Ac), None]), Power::Unknown);
        assert_eq!(Power::of([None, None]), Power::Unknown);
        assert_eq!(Power::of([]), Power::Unknown);
        assert_eq!(Power::of([Some(NotApplicable)]), Power::None);
    }

    #[test]
    fn without_a_battery_the_unknown_and_the_not_applicable_are_the_same() {
        for power in [Power::from_code(None), Power::from_code(Some(0))] {
            assert_eq!(power.on(false), None);
            assert_eq!(power.on(true), Some(power));
        }
        assert!(comparable(None) && comparable(Some(Power::Ac)));
        assert!(!comparable(Some(Power::Unknown)) && !comparable(Power::from_code(Some(3)).on(true)));
    }
}
