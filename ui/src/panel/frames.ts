// The frames of a chart of readings (temperature, use, power...) and the rows that feed them.
import type { Day, Interval, Row, Run, Sample } from "@/lib/api";
import { type LimitLine, limitLines, type Range, valueRange, wattRange } from "./axes";
import { endOf } from "./rules";
import { appName, minuteOf, NAME, SENSORS, type Sensor, sensorsOf, when } from "./text";

export type Series = { key: string; name: string; color: string; dashed?: boolean };
export type ChartRow = { t: number; [key: string]: number | string | boolean | null | undefined };
export type Frame = {
  title: string;
  unit: string;
  series: Series[];
  range: (values: (number | null)[]) => Range;
  limits?: LimitLine[];
};

export const temperatures = (sensors: Sensor[] = SENSORS): Series[] =>
  sensors.map(s => ({ key: s, name: NAME[s], color: `var(--${s})` }));
export const AIR: Series = {
  key: "outdoor",
  name: "Ar de fora (estimado)",
  color: "var(--base)",
  dashed: true,
};
/** The same sensor in two runs, before and after. */
export const overlaySeries = (sensor: Sensor, a: Run, b: Run): Series[] => [
  { key: `before_${sensor}`, name: `Antes, ${when(a)}`, color: "var(--base)", dashed: true },
  { key: `after_${sensor}`, name: `Depois, ${when(b)}`, color: `var(--${sensor})` },
];
const single = (title: string, unit: string, key: string, sensor: Sensor, range: Frame["range"]): Frame => ({
  title,
  unit,
  series: [{ key, name: title, color: `var(--${sensor})` }],
  range,
});
const percent = (): Range => [0, 100];
const fromZero: Frame["range"] = values => valueRange(values, true);
export const temperatureFrame = (sensors: Sensor[], title = "Temperatura"): Frame => ({
  title,
  unit: "°C",
  series: temperatures(sensors),
  range: () => [20, 100],
  limits: limitLines(sensors),
});
/** The power of the GPU and its limit: one line if it was the same all the time, or a curve with what is known of it. */
export function gpuPowerFrame(rows: (ChartRow | Sample)[]): Frame {
  const frame = single("Consumo da GPU", "W", "gpuW", "gpu", wattRange);
  const limits = new Set(rows.filter(row => row.gpuW != null).map(row => (row.gpuLimitW ?? null) as number | null));
  const [limit] = limits;
  if (limits.size === 1 && limit != null)
    return {
      ...frame,
      range: values => wattRange([...values, limit]),
      limits: [{ y: limit, name: "Limite de consumo da GPU" }],
    };
  if (limits.size > 1)
    frame.series.push({ key: "gpuLimitW", name: "Limite em vigor", color: "var(--base)", dashed: true });
  return frame;
}
/** What the readings charts show under each choice of the sensor filter. */
export function framesOf(sensor: string, rows: ChartRow[]): Frame[] {
  switch (sensor) {
    case "cpu":
      return [
        temperatureFrame(["cpu"], "Temperatura da CPU"),
        single("Uso da CPU", "%", "cpuUse", "cpu", percent),
        single("Consumo da CPU", "W", "apuW", "cpu", fromZero),
      ];
    case "gpu":
      return [
        temperatureFrame(["gpu"], "Temperatura da GPU"),
        single("Uso da GPU", "%", "gpuUse", "gpu", percent),
        gpuPowerFrame(rows),
      ];
    case "ssd":
      return [
        temperatureFrame(["ssd"], "Temperatura do SSD"),
        {
          title: "Leitura e escrita",
          unit: "MB/s",
          series: [
            { key: "read", name: "Leitura", color: "var(--ssd)" },
            { key: "written", name: "Escrita", color: "var(--base)", dashed: true },
          ],
          range: fromZero,
        },
      ];
    case "ram":
      return [
        {
          title: "Memória em uso",
          unit: "GB",
          series: [
            { key: "ram", name: "Memória", color: "var(--foreground)" },
            { key: "swap", name: "Swap", color: "var(--base)", dashed: true },
          ],
          range: fromZero,
        },
      ];
    default:
      return [temperatureFrame(sensorsOf(sensor))];
  }
}
export const rangeOf = (frame: Frame, rows: ChartRow[]) =>
  frame.range(rows.flatMap(row => frame.series.map(line => row[line.key] as number | null)));
/** The frames as columns of a table. */
export const columnsOf = (frames: Frame[]) =>
  frames.flatMap(frame =>
    frame.series.map(line => ({
      ...line,
      unit: frame.unit,
      decimals: frame.unit === "W" || frame.unit === "%" ? 0 : 1,
    })),
  );

/** Column of the database behind each series, and what to divide it by. */
const COLUMN: Record<string, [name: string, divisor?: number]> = {
  cpu: ["cpu_c"],
  gpu: ["gpu_c"],
  ssd: ["ssd_c"],
  cpuUse: ["cpu_use"],
  gpuUse: ["gpu_use"],
  gpuW: ["gpu_w"],
  gpuLimitW: ["gpu_limit_w"],
  apuW: ["apu_w"],
  read: ["ssd_read_kbs", 1024],
  written: ["ssd_written_kbs", 1024],
  ram: ["ram_mb", 1024],
  swap: ["swap_mb", 1024],
};
export function readValue(row: Row, key: string) {
  const [column, divisor = 1] = COLUMN[key];
  return row[column] == null ? null : row[column] / divisor;
}
type Measure = [name: string, key: string, unit: string, decimals: number];
/** What the last reading shows of each component. */
const COMPONENTS: { id: Sensor | "ram"; name: string; measures: Measure[] }[] = [
  {
    id: "cpu",
    name: "CPU",
    measures: [
      ["Temperatura", "cpu", "°C", 1],
      ["Uso", "cpuUse", "%", 0],
      ["Consumo", "apuW", "W", 0],
    ],
  },
  {
    id: "gpu",
    name: "GPU",
    measures: [
      ["Temperatura", "gpu", "°C", 1],
      ["Uso", "gpuUse", "%", 0],
      ["Consumo", "gpuW", "W", 0],
    ],
  },
  {
    id: "ssd",
    name: "SSD",
    measures: [
      ["Temperatura", "ssd", "°C", 1],
      ["Leitura", "read", "MB/s", 1],
      ["Escrita", "written", "MB/s", 1],
    ],
  },
  {
    id: "ram",
    name: "Memória",
    measures: [
      ["Em uso", "ram", "GB", 1],
      ["Swap", "swap", "GB", 1],
    ],
  },
];
export const componentsOf = (sensor: string) => COMPONENTS.filter(c => !sensor || sensor === c.id);
export const chartRow = (row: Row, t: number): ChartRow => ({
  t,
  power: row.power_source,
  ...Object.fromEntries(Object.keys(COLUMN).map(key => [key, readValue(row, key)])),
});

/** Minutes as rows of the chart, with a hole where the measurement stopped, and the usage of each minute. */
export function curveOf(minutes: Row[], day: Day, midnight: number) {
  const rows: ChartRow[] = [];
  const measured: Range[] = [];
  const inside = (intervals: Interval[], t: number) =>
    intervals.some(i => minuteOf(i.start) <= t + 0.5 && endOf(i) > t + 0.5);
  const noteAt = (t: number) => {
    const open = day.usages.find(u => u.detection === "process" && inside(u.intervals, t));
    if (open)
      return `${appName(open.app)}, ${inside(open.focusIntervals, t) ? "jogando" : "em segundo plano"}`;
    const focused = day.usages.find(u => inside(u.focusIntervals, t));
    return focused && appName(focused.app);
  };
  for (const minute of minutes) {
    const t = Math.round(minute.ts / 60 - midnight);
    const last = rows.at(-1);
    if (last && t - last.t > 2) rows.push({ t: last.t + 1 });
    rows.push({ ...chartRow(minute, t), note: noteAt(t) });
    const span = measured.at(-1);
    if (span && t - span[1] <= 2) span[1] = t + 1;
    else measured.push([t, t + 1]);
  }
  return { rows, measured };
}
