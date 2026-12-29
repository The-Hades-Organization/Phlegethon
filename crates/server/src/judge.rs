//! Rounding and verdicts shared by the run and the day comparisons.
use serde::Serialize;

/// JavaScript's `Math.round`: halves go up, also below zero.
pub fn round(x: f64) -> f64 {
    let floor = x.floor();
    if x - floor >= 0.5 { floor + 1.0 } else { floor }
}

pub fn tenth(x: f64) -> f64 {
    round(x * 10.0) / 10.0
}

pub fn mean(values: impl IntoIterator<Item = f64>) -> Option<f64> {
    let (sum, n) = values.into_iter().fold((0.0, 0u32), |(sum, n), x| (sum + x, n + 1));
    (n > 0).then(|| tenth(sum / f64::from(n)))
}

pub fn max(values: impl IntoIterator<Item = f64>) -> Option<f64> {
    values.into_iter().reduce(f64::max)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Verdict {
    Better,
    ProbablyBetter,
    Same,
    ProbablyWorse,
    Worse,
}

fn side(x: f64) -> i8 {
    if x <= -2.0 {
        -1
    } else if x >= 2.0 {
        1
    } else {
        0
    }
}

/// "Provável" when the change only shows after discounting the outdoor air, which is not the room temperature.
pub fn judge(raw: f64, adjusted: Option<f64>) -> Verdict {
    let raw = side(raw);
    match (adjusted.map_or(raw, side), raw) {
        (0, _) => Verdict::Same,
        (-1, -1) => Verdict::Better,
        (1, 1) => Verdict::Worse,
        (-1, _) => Verdict::ProbablyBetter,
        _ => Verdict::ProbablyWorse,
    }
}

/// Before and after of one sensor. `adjusted` is `raw` without the outdoor-air difference.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Change {
    pub before: f64,
    pub after: f64,
    pub raw: f64,
    pub adjusted: Option<f64>,
    pub verdict: Verdict,
}

impl Change {
    pub fn new(before: f64, after: f64, air: Option<f64>) -> Self {
        let raw = tenth(after - before);
        let adjusted = air.map(|air| tenth(raw - air));
        Self { before, after, raw, adjusted, verdict: judge(raw, adjusted) }
    }
}

/// The highest power of the GPU against the limit in force at that moment, which can move during a session.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct GpuPower {
    pub w: f64,
    /// `None` is an unknown limit: nothing can be said about it.
    pub limit: Option<f64>,
    pub over: Option<Over>,
}

/// The reading that went furthest above its own limit, which is not always the highest one.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Over {
    pub w: f64,
    pub limit: f64,
    /// How many readings were above the limit of their moment.
    pub count: usize,
}

/// Readings as `(watts, limit in force)`. The card works at its limit, so only whole watts above it count.
pub fn gpu_power(readings: impl IntoIterator<Item = (f64, Option<f64>)>) -> Option<GpuPower> {
    let mut power: Option<GpuPower> = None;
    let mut over: Option<Over> = None;
    for (w, limit) in readings {
        // Of two equal peaks, the one that can be judged.
        if power.as_ref().is_none_or(|p| w > p.w || (w == p.w && p.limit.is_none())) {
            power = Some(GpuPower { w, limit, over: None });
        }
        let Some(limit) = limit.filter(|limit| round(w) > *limit) else { continue };
        let count = over.as_ref().map_or(0, |o| o.count) + 1;
        over = match over {
            Some(worst) if worst.w - worst.limit >= w - limit => Some(Over { count, ..worst }),
            _ => Some(Over { w, limit, count }),
        };
    }
    power.map(|p| GpuPower { over, ..p })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_power_reading_is_judged_by_its_own_limit() {
        let of = |readings: &[(f64, Option<f64>)]| gpu_power(readings.iter().copied());
        assert_eq!(of(&[]), None);
        // On AC, then on battery: the peak of the first is not above the limit of the second.
        let fine = of(&[(90.0, Some(95.0)), (35.4, Some(35.0))]).unwrap();
        assert_eq!(fine, GpuPower { w: 90.0, limit: Some(95.0), over: None });
        // The highest reading is fine and a lower one is not.
        let lower = of(&[(90.0, Some(95.0)), (38.0, Some(35.0)), (45.0, Some(35.0)), (50.0, None)]).unwrap();
        assert_eq!((lower.w, lower.limit), (90.0, Some(95.0)));
        assert_eq!(lower.over, Some(Over { w: 45.0, limit: 35.0, count: 2 }));
        assert_eq!(of(&[(300.0, None)]), Some(GpuPower { w: 300.0, limit: None, over: None }));
    }

    #[test]
    fn halves_round_up_like_javascript() {
        for (x, y) in [(2.5, 3.0), (-2.5, -2.0), (-2.6, -3.0), (0.499_999_999_999_999_94, 0.0), (-0.3, 0.0)] {
            assert_eq!(round(x), y, "{x}");
        }
        assert_eq!(tenth(-0.25), -0.2);
    }

    #[test]
    fn probable_only_when_the_raw_value_does_not_show_it() {
        assert_eq!(judge(-3.0, Some(-2.5)), Verdict::Better);
        assert_eq!(judge(-1.0, Some(-4.0)), Verdict::ProbablyBetter);
        assert_eq!(judge(3.0, Some(-2.0)), Verdict::ProbablyBetter);
        assert_eq!(judge(1.9, Some(2.0)), Verdict::ProbablyWorse);
        assert_eq!(judge(-5.0, Some(0.0)), Verdict::Same);
        assert_eq!(judge(2.0, None), Verdict::Worse);
        assert_eq!(serde_json::to_string(&Verdict::ProbablyBetter).unwrap(), "\"probably-better\"");
    }
}
