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

#[cfg(test)]
mod tests {
    use super::*;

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
