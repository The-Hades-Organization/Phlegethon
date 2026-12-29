// Contract of the local API. crates/server must answer exactly these shapes. A sensor without a reading is null, never 0.
export type Sensor = "cpu" | "gpu" | "ssd";
export type Reading = number | null;

/** What fed the machine. "none" = no battery in place. */
export type PowerSource = "none" | "ac" | "battery";
/**
 * The same for a whole test. Where the API answers null, the machine has no battery: it does not apply, there is nothing
 * to show and nothing is left out of the comparisons.
 */
export type Power = PowerSource | "changed" | "unknown";
export type TestState = {
  allowed: boolean;
  reason?: string;
  running: boolean;
  openGame?: string | null;
  /** Right now; null = could not be read. */
  power: PowerSource | null;
  id?: string;
  phase?: string;
};
export type Sample = Record<
  Sensor | "gpuW" | "gpuUse" | "apuW" | "ramMb" | "ssdReadKbs" | "ssdWrittenKbs" | "gpuLimitW",
  Reading
> & { t: number; time: string; phase: string; power: PowerSource | null };
export type Weather = {
  temp: number;
  humidity: Reading;
  feelsLike: Reading;
  source: "Open-Meteo" | "simulated";
};
/**
 * The highest power of the GPU and the limit in force at that moment; null = unknown. `over` is the reading that went
 * furthest above its own limit, and how many did.
 */
export type GpuPower = {
  w: number;
  limit: number | null;
  over: { w: number; limit: number; count: number } | null;
};
export type PhaseSummary = Record<
  Sensor | "gpuW" | "apuW" | "peakCpu" | "peakGpu" | "peakSsd" | "ssdReadKbs" | "ssdWrittenKbs",
  Reading
> & {
  phase: string;
  n: number;
  expected: number;
  complete: boolean;
  /** How much RAM or disk the phase used, in words. */
  load: string | null;
};
export type Run = {
  id: string;
  start: string;
  end: string;
  duration: number;
  status: "running" | "done" | "aborted" | "interrupted" | "no-end";
  detail: string;
  validation: boolean;
  lastPhase: string;
  weather: Weather | null;
  phases: PhaseSummary[];
  /** Phases that did not fit in this machine. */
  skipped: { phase: string; reason: string }[];
  peaks: Record<Sensor | "gpuW", Reading>;
  gpuPower: GpuPower | null;
  power: Power | null;
};
/** Where the test stops, in °C. */
export type Limits = Record<Sensor, number>;
export type PlanPhase = [id: string, seconds: number];
export type RunList = {
  /** null = no place configured: no outdoor air. */
  place: { city: string } | null;
  limits: Limits;
  phases: PlanPhase[];
  weatherNow: Weather | null;
  runs: Run[];
};
export type RunDetail = {
  summary: Run;
  samples: Sample[];
  events: { time: string; text: string }[];
  ending: string;
  age: number;
};

export type Verdict = "better" | "probably-better" | "same" | "probably-worse" | "worse";
/** One sensor, before and after: the raw difference and the one without the change in outdoor air. */
export type Change = {
  sensor: Sensor;
  before: number;
  after: number;
  raw: number;
  adjusted: number | null;
  verdict: Verdict;
};
export type Comparison = {
  from: string;
  to: string;
  outdoor: number | null;
  /** False = no phases: the tests did not run on the same power source, or one of them changed it or does not say it. */
  samePower: boolean;
  phases: { phase: string; partial: boolean; items: Change[] }[];
};
/** Only fair pairs: idle with idle, and a program with itself, with 5 minutes or more on each day and the same power source. */
export type DayChange = Change & {
  kind: "idle" | "app";
  name: string;
  minutes: [number, number];
  power: PowerSource | null;
};
/** Power sources with enough minutes to compare. Two days make a pair when they share one; null is one like the others. */
export type Comparable = (PowerSource | null)[];

export type Metric = { mean: number; p95: number; max: number };
export type Interval = { start: string; end: string };
/** The readings of some of the minutes of a usage. */
export type Part = Record<Sensor | "gpuW", Metric | null> & { measured: number; outdoor: number | null };
/**
 * `minutes` is the time open (games found by their process) or on screen (other apps). While a game is open, the
 * minute belongs to it, even in the background.
 */
export type Usage = Part & {
  app: string;
  category: string | null;
  minutes: number;
  focusMinutes: number;
  detection: "process" | "focus";
  focused: Part | null;
  background: Part | null;
  comparable: Comparable;
  intervals: Interval[];
  /** For games these are inside `intervals`. */
  focusIntervals: Interval[];
};
/** A serious message of the kernel log and its repeats, which can differ in addresses, ids and quantities. */
export type KernelError = {
  /** As logged the first time. */
  text: string;
  count: number;
  varies: boolean;
  /** A PCIe error that the link corrected by itself, from builds that still recorded them. */
  corrected: boolean;
  first: string;
  last: string;
  /** Empty for the corrected ones. */
  intervals: Interval[];
};
export type Day = {
  date: string;
  onMinutes: number;
  metrics: Record<Sensor | "gpuW" | "apuW" | "cpuUse" | "gpuUse" | "ram", Metric | null>;
  gpuPower: GpuPower | null;
  /** Minutes on each source; null = a machine without a battery. */
  power: Record<Power, number> | null;
  idle:
    | (Record<Sensor, Reading> & { minutes: number; outdoor: number | null; comparable: Comparable })
    | null;
  minutesAbove: { cpu80: number; gpu80: number; ssd70: number; ssd83: number };
  weather: { mean: number; max: number } | null;
  usages: Usage[];
  outages: { time: string }[];
  kernelErrors: KernelError[];
};
/** A row of the database, with its own column names: `cpu_c`, `gpu_w`, `max_ssd_c`... */
export type Row = { ts: number } & Record<string, Reading>;
export type DayDetail = { start: number; day: Day; minutes: Row[] };
