// Scales of the charts, the same on the screen and in the PDF.
import { ddmm, GPU_W_LIMIT, hhmm, LIMIT, list, NAME, NB, num, type Sensor } from "./text";

export type Axis = "test" | "clock" | "date";
export type Range = [number, number];
export type LimitLine = { y: number; name: string };

/** Limit lines of the temperatures; sensors with the same value share one. */
export const limitLines = (sensors: Sensor[]): LimitLine[] =>
  [...new Set(sensors.map(s => LIMIT[s]))].map(y => ({
    y,
    name: `Limite ${list(sensors.filter(s => LIMIT[s] === y).map(s => (s === "ssd" ? "do SSD" : `da ${NAME[s]}`)))}`,
  }));
export const wattLimit = (): LimitLine[] =>
  GPU_W_LIMIT == null ? [] : [{ y: GPU_W_LIMIT, name: "Limite de consumo da GPU" }];

type Values = (number | null | undefined)[];
/** Axis of the GPU power: fits the highest reading and the limit of the card. */
export const wattRange = (values: Values): Range => [
  0,
  Math.max(200, Math.ceil(Math.max(GPU_W_LIMIT ?? 0, ...values.map(x => x ?? 0)) / 100) * 100),
];
const Y_STEPS = [0.2, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000, 10000, 50000];
/** Range of the Y axis that covers the values, in round steps. */
export function valueRange(values: Values, fromZero = false): Range {
  const v = values.filter((x): x is number => x != null);
  if (!v.length) return [0, 100];
  const max = Math.max(...v);
  if (!fromZero)
    return [Math.floor((Math.min(...v) - 1) / 10) * 10, Math.max(10, Math.ceil((max + 1) / 10) * 10)];
  const step = Y_STEPS.find(s => max / s <= 5) ?? 500000;
  return [0, Math.max(step, Math.ceil(max / step) * step)];
}

export const TIME_STEPS: Record<Axis, number[]> = {
  test: [15, 30, 60, 120, 240, 300, 600, 1200],
  clock: [1, 2, 5, 10, 15, 30, 60, 120, 180, 240],
  date: [1, 2, 5, 7, 14, 30, 60, 90, 180],
};
export function ticks([from, to]: Range, step: number) {
  const out: number[] = [];
  for (let t = Math.ceil(from / step - 1e-9) * step; t <= to + 1e-9; t += step)
    out.push(Math.round(t * 1e4) / 1e4 + 0);
  return out;
}
export const valueTicks = (y: Range) => ticks(y, Y_STEPS.find(s => (y[1] - y[0]) / s <= 5) ?? y[1] - y[0]);

export const dayNumber = (date: string) => Date.parse(date.slice(0, 10) + "T00:00:00Z") / 864e5;
export const numberDay = (n: number) => new Date(Math.floor(n + 1e-6) * 864e5).toISOString().slice(0, 10);
export const TIME_FORMAT: Record<Axis, (t: number) => string> = {
  test: t => (!t ? "0" : t < 60 ? `${t}${NB}s` : `${num(t / 60, t % 60 ? 1 : 0)}${NB}min`),
  clock: hhmm,
  date: n => ddmm(numberDay(n)),
};
export const withUnit = (v: number, unit: string, decimals: number) =>
  `${num(v, decimals)}${unit === "%" ? "" : NB}${unit}`;
