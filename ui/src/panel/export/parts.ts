// Pieces that the reports of every tab share. Conclusions, limits, frames and axes come from the panel: nothing is judged again here.
import type { Change, Day, Run } from "@/lib/api";
import { dayNumber, limitLines, type Range, valueRange } from "../axes";
import { AIR, type ChartRow, columnsOf, type Frame, rangeOf, type Series, temperatures } from "../frames";
import { averages, outdoorChange, peakLines, type PeaksBox, type Phrase, seriesPower } from "../rules";
import type { State } from "../state";
import {
  AIR_SOURCE,
  ddmmaaaa,
  LIMIT,
  NAME,
  NB,
  PERIODS,
  phaseText,
  type Sensor,
  sensorChoice,
  sensorText,
  usageText,
  when,
} from "../text";
import {
  type Cell,
  type Chart,
  clean,
  type Column,
  type Curve,
  type Dumbbell,
  type Filter,
  type Kind,
  type Report,
  type ReportPhrase,
  type Section,
  type Stroke,
  type Table,
} from "./model";

/* ---------- columns ---------- */
type Extra = Partial<Omit<Column, "key" | "name" | "kind">>;
export const column = (key: string, name: string, kind: Kind = "text", extra: Extra = {}): Column => ({
  key,
  name,
  kind,
  empty: kind === "text" ? "" : undefined,
  ...extra,
});
export const number = (key: string, name: string, unit: string, decimals = 1, extra: Extra = {}) =>
  column(key, name, "number", { unit, decimals, ...extra });
/** One column in °C for each sensor. */
export const temperatureColumns = (sensors: Sensor[], decimals = 1, extra: Extra = {}) =>
  sensors.map(sensor => number(sensor, NAME[sensor], "°C", decimals, extra));
export const peakColumns = (sensors: Sensor[], extra: Extra = {}) =>
  sensors.map(sensor => number(`max_${sensor}`, `Máxima ${NAME[sensor]}`, "°C", 0, extra));
export const outdoorColumn = (empty = "sem dado") => number("outdoor", "Ar de fora", "°C", 1, { empty });
export const DATA: Extra = { only: "data" };

/* ---------- filters ---------- */
const between = (from: string, to: string) =>
  from === to ? ddmmaaaa(from) : `${ddmmaaaa(from)} a ${ddmmaaaa(to)}`;
const filter = (key: string, name: string, value: string, text: string): Filter => ({
  key,
  name,
  value: value || null,
  text,
});
/** The fields of the bar of this screen, even at the default: the file says what it shows and what was not filtered. */
export const FILTER = {
  other: filter,
  period: ({ period }: State, from: string, to: string) => {
    const dates = between(from, to);
    return filter(
      "period",
      "Período",
      `${from}..${to}`,
      PERIODS[period] ? `${PERIODS[period]} (${dates})` : dates,
    );
  },
  usage: ({ usage }: State, auto = "") => filter("usage", "Uso", usage || auto, usageText(usage || auto)),
  sensor: (state: State, memory = false) => {
    const sensor = sensorChoice(state.sensor, memory);
    return filter("sensor", "Sensor", sensor, sensorText(sensor));
  },
  phase: ({ phase }: State) => filter("phase", "Fase do teste", phase, phaseText(phase)),
  comparedWith: (value: string, text: string) => filter("compare_with", "Comparar com", value, text),
  sides: (mode: string, modeText: string, [a, before]: [string, string], [b, after]: [string, string]) => [
    filter("mode", "Comparação", mode, modeText),
    filter("before", "Antes", a, before),
    filter("after", "Depois", b, after),
  ],
};

/* ---------- limits ---------- */
export const reportPeaks = (box: PeaksBox): NonNullable<Report["peaks"]> => ({
  title: box.title,
  items: peakLines(box).map(({ sensor, name, v, unit, limit, when, decimals, text, watt }) => ({
    key: `max_${sensor}${watt ? "_w" : ""}`,
    name,
    value: v,
    unit,
    limit,
    when,
    decimals,
    stroke: sensor,
    text: text.replace(`de${NB}`, "de "),
  })),
});
/** The GPU limit is the one in force at the peak that the report shows. Without a peak there is none to tell. */
export const limits = (sensors: Sensor[], box?: PeaksBox | null): Report["limits"] => [
  ...sensors.map(sensor => ({ sensor, value: LIMIT[sensor], unit: "°C" })),
  ...(sensors.includes("gpu") && box?.watts.limit != null
    ? [{ sensor: "gpu", value: box.watts.limit, unit: "W" }]
    : []),
];

/* ---------- phrases ---------- */
export const reportPhrases = (phrases: Phrase[]): ReportPhrase[] =>
  phrases.map(({ text, support }) => ({ text, support }));
export const openQuestions = (questions: Phrase[]): Section[] =>
  questions.length ? [{ title: "O que ainda não dá para afirmar", phrases: reportPhrases(questions) }] : [];
export const CAVEAT = {
  outdoor: `O ar de fora é ${AIR_SOURCE}, não é a temperatura do quarto.`,
  compare:
    "Medido é a diferença entre as leituras. Descontado é essa diferença menos a mudança do ar de fora, e é uma estimativa. Provável: a mudança só aparece no descontado. Só conta como mudança a partir de 2 °C.",
  noEnd:
    "Quando as leituras acabam de repente, a máquina travou ou perdeu energia. O registro não mostra a causa.",
  empty: "“Sem leitura” quer dizer que o sensor não respondeu. Não é zero.",
};

/* ---------- comparison ---------- */
const difference: Extra = { sign: true, empty: "sem dado" };
const CHANGE_COLUMNS: Column[] = [
  column("sensor", "Sensor"),
  number("before", "Antes", "°C"),
  number("after", "Depois", "°C"),
  number("raw", "Medido", "°C", 1, { sign: true }),
  number("adjusted", "Descontado", "°C", 1, difference),
  number("outdoor_change", "Ar de fora mudou", "°C", 1, { ...difference, ...DATA }),
  column("verdict", "Conclusão", "verdict"),
];
const changeCells = (change: Change): Cell[] => [
  NAME[change.sensor],
  change.before,
  change.after,
  change.raw,
  change.adjusted,
  outdoorChange(change),
  change.verdict,
];
/** One row for each change, between the columns that say what was compared and the ones about the measurement. */
export const changesTable = <T extends Change>(
  name: string,
  changes: T[],
  head: [Column, (change: T) => Cell][],
  tail: [Column, (change: T) => Cell][] = [],
): Table => ({
  id: "changes",
  name,
  columns: [...head.map(([c]) => c), ...CHANGE_COLUMNS, ...tail.map(([c]) => c)],
  rows: changes.map(change => [
    ...head.map(([, read]) => read(change)),
    ...changeCells(change),
    ...tail.map(([, read]) => read(change)),
  ]),
});
export const dumbbellOf = (change: Change, group: string): Dumbbell => ({
  group,
  name: NAME[change.sensor],
  stroke: change.sensor,
  before: change.before,
  after: change.after,
  expected: change.adjusted == null ? null : change.before + (change.raw - change.adjusted),
  limit: LIMIT[change.sensor],
});

/* ---------- charts ---------- */
/** `gpuW` on the screen, `gpu_w` in the file. */
const snake = (key: string) => key.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
function strokeOf({ key, color, dashed }: Series): Stroke {
  if (key === AIR.key) return "outdoor";
  if (dashed) return "before";
  return (/--(cpu|gpu|ssd)/.exec(color)?.[1] as Sensor | undefined) ?? "neutral";
}
const curvesOf = (series: Series[]): Curve[] =>
  series.map(line => ({ column: snake(line.key), name: line.name, stroke: strokeOf(line) }));
/** The columns of the frames of the screen, and how to fill them. */
export function readings(frames: Frame[]) {
  const lines = columnsOf(frames);
  return {
    columns: lines.map(line => number(snake(line.key), line.name, line.unit, line.decimals)),
    cells: (row: ChartRow) => lines.map(line => clean(row[line.key] as number | null)),
  };
}
type Place = Pick<Chart, "table" | "axis" | "x"> & Partial<Chart>;
/** The frames of the screen on paper: the first one is the largest and has the peak. */
export const chartsOf = (frames: Frame[], rows: ChartRow[], { peak, ...place }: Place): Chart[] =>
  frames.map((frame, n) => ({
    t: rows.map(row => row.t),
    ...place,
    peak: n ? null : peak,
    title: frame.title,
    unit: frame.unit,
    y: rangeOf(frame, rows),
    limits: frame.limits,
    small: n > 0,
    series: curvesOf(frame.series),
  }));

/** One value of each sensor and of the outdoor air on each date. */
type DatePoint = Record<Sensor | "outdoor", number | null> & { t: number };
export const datesChart = (
  title: string,
  table: string,
  points: DatePoint[],
  sensors: Sensor[],
  x: Range,
  extra: Partial<Chart>,
): Chart => ({
  title,
  unit: "°C",
  axis: "date",
  table,
  t: points.map(point => point.t),
  x,
  y: valueRange(points.flatMap(point => [point.outdoor, ...sensors.map(sensor => point[sensor])])),
  series: curvesOf([{ ...AIR, name: "Ar de fora" }, ...temperatures(sensors)]),
  limits: limitLines(sensors),
  dots: true,
  ...extra,
});
export type UsageSeriesOf = { from: string; to: string; title: string; marks?: Chart["marks"] };
/** Average of a usage on each day of the period: the same series of the chart of the screen. */
export function usageSection(
  { from, to, title, marks }: UsageSeriesOf,
  days: Day[],
  usage: string,
  game: boolean,
  sensors: Sensor[],
): Section {
  const points = days.flatMap(({ date }, i) => {
    const point = date >= from && date <= to ? averages(days[i], usage) : null;
    return point && sensors.some(sensor => point[sensor] != null)
      ? [{ date, t: dayNumber(date), ...point }]
      : [];
  });
  if (!points.length)
    return { title, phrases: [{ text: "Nenhum dia do período tem 5 minutos medidos deste uso." }] };
  const otherPower = seriesPower(
    days.filter(({ date }) => date >= from && date <= to),
    usage,
  );
  const x: Range = [dayNumber(from) - 0.35, dayNumber(to) + 0.35];
  return {
    title,
    table: {
      id: "usage_by_day",
      name: title,
      columns: [
        column("day", "Dia", "date"),
        ...temperatureColumns(sensors),
        outdoorColumn(),
        column("minutes", "Tempo medido", "minutes", { unit: "min" }),
      ],
      rows: points.map(p => [p.date, ...sensors.map(sensor => p[sensor]), p.outdoor, p.minutes]),
    },
    notes: [
      `Média de cada dia neste uso${game ? ", só nos minutos jogando" : ""}.`,
      ...(otherPower ? [otherPower] : []),
    ],
    charts:
      points.length > 1 ? [datesChart(title, "usage_by_day", points, sensors, x, { gap: 1.5, marks })] : [],
  };
}
export const runText = (run: Run) => `Teste de ${when(run)}`;
