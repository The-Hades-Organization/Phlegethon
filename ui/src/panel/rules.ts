// Turns measurements into sentences. The verdict always comes ready from the API; here we only choose what to say.
import type {
  Change,
  Comparison,
  Day,
  DayChange,
  GpuPower,
  Interval,
  KernelError,
  Part,
  PhaseSummary,
  PlanPhase,
  Power,
  Reading,
  Run,
  Sample,
  Usage,
  Verdict,
} from "@/lib/api";
import {
  ARTICLE,
  brief,
  ddmm,
  ddmmaaaa,
  minutesText,
  phaseOf,
  degrees,
  clock,
  atHour,
  fromTo,
  LIMIT,
  list,
  capitalize,
  minuteOf,
  stopReason,
  NB,
  NAME,
  appName,
  num,
  ON_POWER,
  airOrigin,
  plural,
  when,
  noAir,
  decimalsOf,
  type Sensor,
  SENSORS,
  addDays,
  secondsText,
} from "./text";

export type Tone = "ok" | "high" | "limit" | "failure" | "outage" | "kernel" | "doubt" | "progress";
export type Conclusion = { tone: Tone; seal: string; title: string };
/** The part of the chart the phrase points at. */
export type Highlight = {
  spans?: { from: number; to: number }[];
  peak?: Sensor;
  phase?: string;
  power?: boolean;
};
export type Phrase = {
  id: string;
  tone: Tone;
  text: string;
  support?: string;
  highlight?: Highlight;
  /** Text of the machine, in English and with long words. */
  raw?: boolean;
};

const IN: Record<Sensor, string> = { cpu: "na CPU", gpu: "na GPU", ssd: "no SSD" };
/** Minute of the day where an interval ends; the ones that cross midnight stop at 24 h. */
export const endOf = (i: Interval) => (i.end.slice(0, 10) > i.start.slice(0, 10) ? 1440 : minuteOf(i.end));
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const WEIGHT: Record<Verdict, number> = {
  worse: 0,
  better: 1,
  "probably-worse": 2,
  "probably-better": 3,
  same: 4,
};
export const byChange = <T extends { verdict: Verdict; raw: number }>(l: T[]) =>
  [...l].sort((a, b) => WEIGHT[a.verdict] - WEIGHT[b.verdict] || Math.abs(b.raw) - Math.abs(a.raw));
export function countVerdicts(items: { verdict: Verdict }[]): string {
  const n = (verdict: Verdict) => items.filter(i => i.verdict === verdict).length;
  const c: [number, string, string][] = [
    [n("worse"), "piorou", "pioraram"],
    [n("better"), "melhorou", "melhoraram"],
    [n("probably-worse"), "piora provável", "pioras prováveis"],
    [n("probably-better"), "melhora provável", "melhoras prováveis"],
    [n("same"), "sem mudança clara", "sem mudança clara"],
  ];
  return list(c.filter(x => x[0]).map(x => plural(...x)));
}
/** The sentence of a comparison: firm and probable never mix. */
export function changesPhrase(where: string, items: Change[]): string {
  const having = (verdict: Verdict) => items.filter(change => change.verdict === verdict);
  const names = (changes: Change[]) => list(changes.map(change => ARTICLE[change.sensor]));
  const worse = having("worse");
  const better = having("better");
  const maybeWorse = having("probably-worse");
  const maybeBetter = having("probably-better");
  const only = (changes: Change[]) => changes.length === 1;
  const masculine = (changes: Change[]) => changes.some(change => change.sensor === "ssd");
  const firm = [
    worse.length && `${names(worse)} ${only(worse) ? "ficou mais quente" : "ficaram mais quentes"}`,
    better.length &&
      `${names(better)} ${only(better) ? "ficou mais" : "ficaram mais"} ${masculine(better) ? "frio" : "fria"}${only(better) ? "" : "s"}`,
  ]
    .filter(Boolean)
    .join("; ");
  const probable = [
    maybeWorse.length && `piora provável ${list(maybeWorse.map(change => IN[change.sensor]))}`,
    maybeBetter.length && `melhora provável ${list(maybeBetter.map(change => IN[change.sensor]))}`,
  ]
    .filter(Boolean)
    .join("; ");
  if (!firm && !probable) return `${where}, sem mudança clara.`;
  return firm ? `${where}, ${firm}.${probable ? ` ${capitalize(probable)}.` : ""}` : `${where}, ${probable}.`;
}
/** How much the outdoor air changed from before to after: the part that the adjusted difference takes out. */
export const outdoorChange = (change?: Change) =>
  change?.adjusted == null ? null : Math.round((change.raw - change.adjusted) * 10) / 10;
export const outdoorPhrase = (x: number | null) =>
  x == null
    ? "Sem dado do ar de fora: vale só a diferença medida"
    : x === 0
      ? "Ar de fora igual nos dois lados (estimado)"
      : `Ar de fora ${degrees(Math.abs(x))} mais ${x > 0 ? "quente" : "frio"} no Depois (estimado, não é o quarto)`;
/** When raw and adjusted point to opposite sides, the verdict looks wrong without this sentence. */
export function explainOpposite(items: Change[]): string | null {
  const changes = items.filter(
    change =>
      change.adjusted != null &&
      Math.sign(change.raw) * Math.sign(change.adjusted) < 0 &&
      change.verdict.startsWith("probably"),
  );
  if (!changes.length) return null;
  const s = capitalize(
    list(
      SENSORS.filter(sensor => changes.some(change => change.sensor === sensor)).map(sensor => IN[sensor]),
    ),
  );
  const dropped = changes[0].raw < 0;
  if (changes.some(change => change.raw < 0 !== dropped)) return null;
  return dropped
    ? `${s}, a leitura caiu, mas o ar de fora caiu ainda mais. Por isso, piora provável.`
    : `${s}, a leitura subiu, mas o ar de fora subiu ainda mais. Por isso, melhora provável.`;
}

/* ---------- limits ---------- */
type PeakValues = Record<Sensor, Reading>;
/** Sensors with a reading; the others stay out of peaks and conclusions. */
const withReading = (values: PeakValues, sensors = SENSORS) => sensors.filter(s => values[s] != null);
const left = (values: PeakValues, sensor: Sensor) => LIMIT[sensor] - values[sensor]!;
/** Sensors with a reading, the closest to its limit first. */
export const byMargin = (values: PeakValues, sensors = SENSORS) =>
  withReading(values, sensors).sort((a, b) => left(values, a) - left(values, b));
const marginTone = (degreesLeft: number): Tone =>
  degreesLeft >= 5 ? "ok" : degreesLeft > 0 ? "high" : "limit";
/** The sensor that got closest to its limit, and by how much. */
function marginPhrase(id: string, values: PeakValues, decimals: number, support: string): Phrase {
  const sensor = byMargin(values)[0];
  const x = left(values, sensor);
  return {
    id,
    tone: marginTone(x),
    highlight: { peak: sensor },
    text:
      x > 0
        ? `${capitalize(ARTICLE[sensor])} foi quem chegou mais perto do limite: ficou a ${degrees(x, decimals)} dele.`
        : `${capitalize(ARTICLE[sensor])} chegou a ${degrees(values[sensor]!, decimals)}. O limite é ${degrees(LIMIT[sensor], 0)}.`,
    support,
  };
}
export type Peak = { v: number | null; when?: string };
/** The power of the GPU has its own limit at each moment. `over` = the reading that went furthest above its own. */
export type Watts = Peak & { limit?: number | null; over?: GpuPower["over"] };
type WattValues = { gpuW: Reading; gpuLimitW?: Reading; gpuOver?: GpuPower["over"] };
export const wattsOf = (power: GpuPower | null): WattValues => ({
  gpuW: power?.w ?? null,
  gpuLimitW: power?.limit ?? null,
  gpuOver: power?.over ?? null,
});
/** The same for several days: the highest peak, and the reading that went furthest above its limit in any of them. */
export function periodWatts(days: Day[]): Watts {
  const powers = days.flatMap(day => (day.gpuPower ? [{ ...day.gpuPower, date: day.date }] : []));
  const top = powers.reduce<(typeof powers)[number] | null>((a, b) => (a && a.w >= b.w ? a : b), null);
  const excess = (over: GpuPower["over"]) => (over ? over.w - over.limit : 0);
  const over = powers.map(power => power.over).reduce((a, b) => (excess(b) > excess(a) ? b : a), null);
  return {
    v: top?.w ?? null,
    limit: top?.limit ?? null,
    over,
    when: top && days.length > 1 ? `em ${ddmm(top.date)}` : undefined,
  };
}
/** Peaks against the limits, as the screen and the report show them. */
export type PeaksBox = {
  title: string;
  sensors: Sensor[];
  peaks: Record<Sensor, Peak>;
  watts: Watts;
  /** The reading of now: it still has room, instead of having had it. */
  live?: boolean;
};
export const peaksBox = (
  title: string,
  sensors: Sensor[],
  values: PeakValues & WattValues = { cpu: null, gpu: null, ssd: null, gpuW: null },
  live = false,
): PeaksBox => ({
  title,
  sensors,
  peaks: { cpu: { v: values.cpu }, gpu: { v: values.gpu }, ssd: { v: values.ssd } },
  watts: { v: values.gpuW, limit: values.gpuLimitW, over: values.gpuOver },
  live,
});
const overText = ({ w, limit }: NonNullable<GpuPower["over"]>) =>
  `passou ${num(Math.round(w) - limit, Number.isInteger(limit) ? 0 : 1)}${NB}W do limite de${NB}${brief(limit)}${NB}W`;
export function peakLines({ sensors, peaks, watts, live }: PeaksBox) {
  const decimals = decimalsOf(SENSORS.map(s => peaks[s].v));
  const line = (
    sensor: Sensor,
    name: string,
    { v, when }: Peak,
    limit: number | null,
    unit: string,
    decimals: number,
    over?: GpuPower["over"],
  ) => {
    // the card works at the power limit in force: only going over it is a warning, and it compares the number shown
    const watt = unit === "W";
    const x = v == null || limit == null ? null : limit - (watt ? Math.round(v) : v);
    const difference = `${num(Math.abs(x ?? 0), decimals)}${NB}${unit}`;
    let text = "";
    if (x != null) {
      const of = `de${NB}${brief(limit!)}`;
      if (x > 0) text = `${live ? "faltam" : "faltaram"} ${difference} para o limite ${of}`;
      else if (x === 0) text = `chegou ao limite ${of}${NB}${unit}`;
      else text = `passou ${difference} do limite ${of}`;
    }
    const elsewhere = watt && over && !(x != null && x < 0) ? over : null;
    if (elsewhere) text = [text, `${overText(elsewhere)} em outro momento`].filter(Boolean).join("; ");
    return {
      sensor,
      name,
      v,
      when,
      limit,
      unit,
      decimals,
      text,
      watt,
      over: !!elsewhere || (x != null && (watt ? x < 0 : x <= 0)),
    };
  };
  return [
    ...sensors.map(s => line(s, NAME[s], peaks[s], LIMIT[s], "°C", decimals)),
    ...(sensors.includes("gpu") ? [line("gpu", "Consumo da GPU", watts, watts.limit ?? null, "W", 0, watts.over)] : []),
  ];
}
const question = (id: string, text: string, support: string, highlight?: Highlight): Phrase => ({
  id,
  tone: "doubt",
  text,
  support,
  highlight,
});

/* ---------- power source ---------- */
const POWERS: Power[] = ["ac", "battery", "none", "changed", "unknown"];
/** "3 h na tomada e 40 min na bateria"; null on a machine without a battery. */
export function dayPower({ power }: Day): string | null {
  if (!power) return null;
  const used = POWERS.filter(source => power[source]);
  const text = list(used.map(source => `${minutesText(power[source])} ${ON_POWER[source]}`));
  const mixed = power.ac && power.battery ? " As médias do dia juntam as duas." : "";
  return `Fonte de energia: ${text}.${mixed}`;
}
/** The number that `power_source` has in the database, as the word of the API. */
export const powerOfRow = (code: unknown): Power =>
  (["none", "ac", "battery", "changed"] as const)[code as number] ?? "unknown";
const sourcesOf = (day: Day, usage: string) =>
  (usage === "idle" ? day.idle : day.usages.find(u => u.app === usage))?.comparable ?? [];
/** Whether two days have the usage on the same power source, for 5 minutes or more. */
export const makePair = (a: Day, b: Day, usage: string) => {
  const other = sourcesOf(b, usage);
  return sourcesOf(a, usage).some(power => other.includes(power));
};
/** Whether only the power source keeps the usage of the day from being compared with an earlier one. */
export const otherPower = (days: Day[], day: Day, usage: string) =>
  !!averages(day, usage) &&
  !previousWith(days, day, usage) &&
  days.some(other => other.date < day.date && !!averages(other, usage));
export const OTHER_POWER = "sem outro dia com a mesma fonte de energia";
/** In the list of tests, when nothing before this one had the same source. */
export const NO_SAME_POWER = "sem a mesma fonte de energia para comparar";
export const POWER_RULE =
  "Só comparamos com a mesma fonte de energia, porque na bateria a máquina costuma consumir e esquentar menos.";
/** On which source the usage was that day, for the charts over the days. */
export function usagePower(day: Day, usage: string): string | undefined {
  if (!day.power) return undefined;
  const sources = sourcesOf(day, usage).filter(power => power != null);
  if (sources.length) return list(sources.map(power => ON_POWER[power]));
  return "sem fonte de energia definida";
}
/** What the chart of a usage has to say when its days are not in the same condition. */
export function seriesPower(days: Day[], usage: string): string | null {
  const used = new Set(days.filter(day => averages(day, usage)).map(day => usagePower(day, usage)));
  return used.size > 1 ? `Os dias deste gráfico não têm todos a mesma fonte de energia. ${POWER_RULE}` : null;
}
/** The same for a chart of tests. */
export const runsPower = (runs: Run[]): string | null =>
  new Set(runs.map(run => run.power)).size > 1
    ? `Os testes deste gráfico não têm todos a mesma fonte de energia. ${POWER_RULE}`
    : null;
/** Why two tests get no verdict; null = same source. */
export function powerMismatch(a: Run, b: Run): string | null {
  const runs = [a, b];
  const having = (power: Power) => runs.filter(run => run.power === power);
  const names = (runs: Run[]) => list(runs.map(when));
  const changed = having("changed");
  if (changed.length)
    return `A fonte de energia mudou durante ${changed.length === 1 ? "o teste" : "os testes"} de ${names(changed)}. Por isso, não há comparação.`;
  const unknown = runs.filter(run => run.power === "unknown" || (run.power == null && a.power !== b.power));
  if (unknown.length)
    return `Não há registro da fonte de energia ${unknown.length === 1 ? "no teste" : "nos testes"} de ${names(unknown)}. Por isso, não há comparação.`;
  if (a.power === b.power) return null;
  return `O teste de ${when(a)} rodou ${ON_POWER[a.power!]} e o de ${when(b)}, ${ON_POWER[b.power!]}. ${POWER_RULE}`;
}
/** The test before this one: the last one on the same power source or, without any, just the last one. */
export const runBefore = (earlier: Run[], run: Run): Run | null =>
  earlier.findLast(other => !powerMismatch(other, run)) ?? earlier.at(-1) ?? null;

/* ---------- days ---------- */
/** From these temperatures on, in °C, we call it hot. */
export const HOT: Record<Sensor, number> = { cpu: 80, gpu: 80, ssd: 70 };
export const HOT_NOTE = "Esquentou: CPU ou GPU a partir de 80 °C, ou SSD a partir de 70 °C.";
export const peakOf = (day: Day, sensor: Sensor) => day.metrics[sensor]?.max ?? null;
export const peaksOf = (day: Day): PeakValues => ({
  cpu: peakOf(day, "cpu"),
  gpu: peakOf(day, "gpu"),
  ssd: peakOf(day, "ssd"),
});
const usageWeight = (usage: Usage) =>
  Math.max(...SENSORS.map(sensor => (usage[sensor]?.p95 ?? 0) / LIMIT[sensor]));
export const byWeight = (day: Day) =>
  day.usages.filter(usage => usage.measured > 0).sort((a, b) => usageWeight(b) - usageWeight(a));
/** Every usage of the day, the ones without readings at the end. */
export const allUsages = (day: Day) => [...byWeight(day), ...day.usages.filter(usage => !usage.measured)];
type Share = { how: string; minutes: number; part: Part | null; intervals: Interval[] };
/** A game found by its process has the time playing and the time in the background; any other usage has one share. */
export function sharesOf(usage: Usage): Share[] {
  const { minutes, intervals } = usage;
  if (usage.detection === "focus") return [{ how: "em uso", minutes, part: usage, intervals }];
  const playing = Math.min(usage.focusMinutes, minutes);
  const shares = [
    { how: "jogando", minutes: playing, part: usage.focused, intervals: usage.focusIntervals },
    { how: "em segundo plano", minutes: minutes - playing, part: usage.background, intervals },
  ];
  return usage.background || minutes > playing ? shares : shares.slice(0, 1);
}
/** What the list of days shows about each one, under each choice of the sensor filter. */
export type DayMeasure = {
  key: string;
  name: string;
  /** Shorter name, for a table that already says which sensor it is. */
  brief: string;
  unit: string;
  decimals: number;
  /** Set for the peak of a sensor, which goes against its limit. */
  peak?: Sensor;
  read: (day: Day) => Reading;
};
export function dayMeasures(sensor: string): DayMeasure[] {
  const memory = (key: "max" | "mean", name: string): DayMeasure => ({
    key: `memory_${key}`,
    name,
    brief: name,
    unit: "GB",
    decimals: 1,
    read: day => day.metrics.ram && day.metrics.ram[key] / 1024,
  });
  if (sensor === "ram") return [memory("max", "Memória máxima"), memory("mean", "Memória média")];
  const peak = (s: Sensor): DayMeasure => ({
    key: `max_${s}`,
    name: `Máxima ${NAME[s]}`,
    brief: `Máxima ${NAME[s]}`,
    unit: "°C",
    decimals: 1,
    peak: s,
    read: day => peakOf(day, s),
  });
  if (!sensor) return SENSORS.map(peak);
  const one = sensor as Sensor;
  const average = (key: string, brief: string, unit: string, metric: keyof Day["metrics"]): DayMeasure => ({
    key: `${key}_${one}`,
    name: `${brief} ${NAME[one]}`,
    brief,
    unit,
    decimals: unit === "°C" ? 1 : 0,
    read: day => day.metrics[metric]?.mean ?? null,
  });
  const temperature = [peak(one), average("mean", "Média", "°C", one)];
  if (one === "ssd") return temperature;
  return [
    ...temperature,
    average("mean_use", "Uso médio", "%", one === "cpu" ? "cpuUse" : "gpuUse"),
    average("mean_power", "Consumo médio", "W", one === "cpu" ? "apuW" : "gpuW"),
  ];
}
export const runsOf = (d: string, runs: Run[]) => runs.filter(run => run.start.startsWith(d));
/** Games compare only the minutes playing, as the API does. */
const partOf = (usage: Usage): Part | Usage | null => (usage.detection === "process" ? usage.focused : usage);
type Point = Record<Sensor, number | null> & { outdoor: number | null; minutes: number };
/** Averages of a usage in a day, or null without 5 measured minutes. */
export function averages(day: Day, usage: string): Point | null {
  if (usage === "idle") return day.idle;
  const u = day.usages.find(x => x.app === usage);
  const o = u && partOf(u);
  return o && o.measured >= 5 && (o.cpu || o.gpu || o.ssd)
    ? {
        cpu: o.cpu?.mean ?? null,
        gpu: o.gpu?.mean ?? null,
        ssd: o.ssd?.mean ?? null,
        outdoor: o.outdoor,
        minutes: o.measured,
      }
    : null;
}
export const hasUsage = (day: Day, usage: string) =>
  usage === "idle" ? !!day.idle : day.usages.some(u => u.app === usage);
export const isGame = (days: Day[], usage: string) =>
  days.some(day => day.usages.some(u => u.app === usage && u.category === "game"));
export const previousWith = (days: Day[], day: Day, usage: string) =>
  days.findLast(x => x.date < day.date && !!averages(x, usage) && makePair(x, day, usage)) ?? null;
export const where = (usage: string, game: boolean) =>
  usage === "idle" ? "Em repouso" : `${game ? "Jogando" : "Usando"} ${appName(usage)}`;
export const verb = (usage: string, game: boolean) =>
  usage === "idle" ? "em repouso" : game ? "jogando" : "em uso";
/** Options of the usage filter, with the number of days of each one. */
export function usagesOf(days: Day[]) {
  const m = new Map<
    string,
    { app: string; category: string | null; game: boolean; days: number; min: number }
  >();
  for (const day of days)
    for (const usage of day.usages) {
      const x = m.get(usage.app) ?? {
        app: usage.app,
        category: usage.category,
        game: false,
        days: 0,
        min: 0,
      };
      x.game ||= usage.category === "game";
      x.days++;
      x.min += usage.minutes;
      m.set(usage.app, x);
    }
  return [...m.values()].sort((a, b) => b.days - a.days || b.min - a.min);
}

type Outage = { time: string; during: string };
/** Outages seen by the collector plus the tests that stopped suddenly out of its sight, with what was going on. */
export function outages(day: Day, runs: Run[]): Outage[] {
  const stopped = runs.filter(run => run.status === "no-end");
  const together = (a: string, b: string) => Math.abs(minuteOf(a) - minuteOf(b)) < 3;
  const times = day.outages.map(outage => outage.time);
  for (const run of stopped) if (!times.some(time => together(time, run.end))) times.push(run.end);
  return times.sort().map(time => {
    const m = minuteOf(time);
    const usage = day.usages.find(
      usage =>
        usage.category === "game" &&
        usage.intervals.some(i => minuteOf(i.start) <= m && minuteOf(i.end) >= m - 3),
    );
    const inTest = stopped.some(run => together(run.end, time));
    return { time, during: inTest ? "durante um teste" : usage ? `com ${appName(usage.app)} aberto` : "" };
  });
}

/* ---------- kernel errors: what was logged, never what it caused ---------- */
/** Different errors of the day. The PCIe ones that were corrected do not count, do not mark the day and stay apart. */
export const kernelErrors = (day: Day) => day.kernelErrors.filter(error => !error.corrected);
export const correctedErrors = (day: Day) => day.kernelErrors.filter(error => error.corrected);
export const recordsOf = (errors: KernelError[]) => errors.reduce((sum, error) => sum + error.count, 0);
/** null when nothing was recorded, which is not a proof that nothing happened. */
export const kernelSeal = (day: Day) => {
  const { length } = kernelErrors(day);
  return length ? plural(length, "erro do kernel", "erros do kernel") : null;
};
export function loggedAt({ count, first, last }: KernelError): string {
  const [from, to] = [clock(first), clock(last)];
  const at = from === to ? atHour(from) : fromTo(from, to);
  return count > 1 ? `${plural(count, "registro", "registros")}, ${at}` : capitalize(at);
}
export const KERNEL_NOTE =
  "São mensagens do registro do kernel, no texto original. Elas não provam o que causou uma parada.";
export const REPEATS_NOTE =
  "Mensagens iguais contam juntas, mesmo que mudem endereços, números de processo ou quantidades. O texto é o do primeiro registro.";
export const CORRECTED_NOTE =
  "Versões anteriores do Phlegethon gravavam estes avisos do barramento PCIe, que o kernel marca como corrigidos, e os detalhes deles. A versão atual não grava. Não entram na contagem, na linha do tempo nem na marca do dia.";
export const kernelPhrases = (day: Day): Phrase[] =>
  kernelErrors(day).map((error, n) => ({
    id: `kernel-${n}`,
    tone: "kernel",
    text: error.text,
    raw: true,
    support: `${loggedAt(error)}.`,
    highlight: { spans: errorSpans([error]) },
  }));
/** A little to each side, or a moment would not show on the chart. */
const errorSpans = (errors: KernelError[]) =>
  errors
    .flatMap(error => error.intervals.map(i => ({ from: minuteOf(i.start) - 1, to: endOf(i) + 1 })))
    .sort((a, b) => a.from - b.from)
    .reduce<{ from: number; to: number }[]>((spans, next) => {
      const last = spans.at(-1);
      if (last && next.from - last.to < 2) last.to = Math.max(last.to, next.to);
      else spans.push(next);
      return spans;
    }, []);

const atLimit = (day: Day) => SENSORS.filter(sensor => (peakOf(day, sensor) ?? 0) >= LIMIT[sensor]);
/** Sensors that had minutes of high temperature, and how many. */
const highSensors = ({ minutesAbove }: Day) => {
  const minutes: [Sensor, number][] = [
    ["cpu", minutesAbove.cpu80],
    ["gpu", minutesAbove.gpu80],
    ["ssd", minutesAbove.ssd70],
  ];
  return minutes.filter(([, n]) => n);
};
export function concludeDay(day: Day, runs: Run[]): Conclusion {
  const on = `Em ${ddmm(day.date)}`;
  const at = ({ time, during }: Outage) => `às ${clock(time)}${during ? `, ${during}` : ""}`;
  const stops = outages(day, runs);
  if (stops.length) {
    const [first, ...others] = stops;
    const moments = others.length
      ? `${stops.length} vezes: ${stops.slice(0, 3).map(at).join("; ")}`
      : at(first);
    return {
      tone: "outage",
      seal: plural(stops.length, "parada inesperada", "paradas inesperadas"),
      title: `${on}, a máquina travou ou perdeu energia ${moments}.`,
    };
  }
  const reached = atLimit(day);
  if (reached.length) {
    const peaks = list(reached.map(sensor => `${ARTICLE[sensor]} chegou a ${degrees(peakOf(day, sensor)!)}`));
    const limit = reached.length === 1 ? ` O limite é ${degrees(LIMIT[reached[0]], 0)}.` : "";
    return { tone: "limit", seal: "Chegou ao limite", title: `${on}, ${peaks}.${limit}` };
  }
  const failed = runs.find(run => conclude(run).tone === "failure");
  if (failed)
    return {
      tone: "failure",
      seal: "Não passou no teste",
      title: `${on}, a máquina não passou no teste às ${clock(failed.start)}.`,
    };
  const high = highSensors(day);
  if (high.length) {
    const names = list(high.map(([sensor]) => ARTICLE[sensor]));
    return {
      tone: "high",
      seal: "Esquentou",
      title: `${on}, ${names} ${high.length > 1 ? "tiveram" : "teve"} temperatura alta, mas a máquina não parou.`,
    };
  }
  if (kernelErrors(day).length)
    return {
      tone: "kernel",
      seal: kernelSeal(day)!,
      title: `${on}, a máquina não parou, mas o kernel registrou ${plural(kernelErrors(day).length, "erro", "erros")}.`,
    };
  if (!withReading(peaksOf(day)).length)
    return {
      tone: "doubt",
      seal: "Sem temperatura",
      title: `${on}, a máquina não parou, mas não há leitura de temperatura.`,
    };
  if (day.onMinutes < 30)
    return {
      tone: "doubt",
      seal: "Poucos dados",
      title: `${on}, só há ${plural(day.onMinutes, "minuto medido", "minutos medidos")}. É pouco para concluir.`,
    };
  return {
    tone: "ok",
    seal: "Sem alertas",
    title: `${on}, a máquina não parou e não teve temperatura alta durante a medição.`,
  };
}
export function summarizePeriod(days: Day[], runs: Run[]): { title: string; weighed: string | null } {
  // a single day has its own conclusion
  const single = days.length === 1 ? days[0] : null;
  const stops = days.flatMap(day => outages(day, runsOf(day.date, runs)).map(() => day.date));
  const hotDays = days.filter(day => highSensors(day).length || atLimit(day).length);
  const heaviest = Map.groupBy(
    days.flatMap(day => byWeight(day).at(0)?.app ?? []),
    app => app,
  );
  const [top] = [...heaviest.values()].sort((a, b) => b.length - a.length);

  let title = "";
  if (single) title = concludeDay(single, runsOf(single.date, runs)).title;
  else {
    const where = new Set(stops).size === 1 ? `, em ${ddmm(stops[0])}` : "";
    const stopped = stops.length
      ? `parou de repente ${plural(stops.length, "vez", "vezes")}${where}`
      : "não parou de repente";
    const hot = hotDays.length
      ? `Temperatura alta em ${plural(hotDays.length, "dia", "dias")}.`
      : "Nenhuma temperatura alta.";
    const logged = days.filter(day => kernelSeal(day)).length;
    const kernel = logged ? ` Erros do kernel em ${plural(logged, "dia", "dias")}.` : "";
    title = `Em ${plural(days.length, "dia medido", "dias medidos")}, a máquina ${stopped}. ${hot}${kernel}`;
  }
  if (!top) return { title, weighed: null };
  const also =
    single && stops.length && hotDays.length
      ? `Também houve temperatura alta: ${list(highSensors(single).map(([sensor]) => NAME[sensor]))}. `
      : "";
  const often = single ? "" : `, em ${plural(top.length, "dia", "dias")}`;
  return { title, weighed: `${also}O que mais pesou foi ${appName(top[0])}${often}.` };
}
export function summarizeDay(day: Day): string {
  const measured = `${minutesText(day.onMinutes)} de medição.`;
  const top = byWeight(day).at(0);
  if (!top) return `${measured} Nenhum app tem temperatura medida ainda.`;
  const averages = SENSORS.filter(s => top[s]).map(s => `${NAME[s]} ${degrees(top[s]!.mean)}`);
  const scope = top.detection === "process" ? "com o jogo aberto" : "nesse uso";
  return `${measured} O uso mais quente foi ${appName(top.app)}. Média ${scope}: ${list(averages)}.`;
}
export function usageTime(usage: Usage): string {
  const total = minutesText(usage.minutes);
  if (usage.detection === "focus") return `${total} ${usage.category === "game" ? "jogando" : "em uso"}.`;
  const playing = Math.min(usage.focusMinutes, usage.minutes);
  const background = usage.minutes - playing;
  if (playing < 1) return `Aberto por ${total}, sempre em segundo plano.`;
  if (background < 1) return `Aberto por ${total}, jogando o tempo todo.`;
  return `Aberto por ${total}: ${minutesText(playing)} jogando e ${minutesText(background)} em segundo plano.`;
}
export function dayPhrases(day: Day, runs: Run[]): Phrase[] {
  const out: Phrase[] = [];
  const p = outages(day, runs);
  const peaks = peaksOf(day);
  const withData = withReading(peaks);
  if (p.length)
    out.push({
      id: "outages",
      tone: "outage",
      text: `A máquina travou ou perdeu energia. ${p.length === 1 ? "Última leitura antes da parada" : "Últimas leituras antes de cada parada"}: ${list(p.map(x => clock(x.time)))}.`,
      support: "O registro não mostra a causa. Desligar segurando o botão deixa o mesmo sinal.",
      highlight: { spans: p.map(x => ({ from: minuteOf(x.time) - 6, to: minuteOf(x.time) + 2 })) },
    });
  const errors = kernelErrors(day);
  if (errors.length) {
    const [n, records] = [errors.length, recordsOf(errors)];
    out.push({
      id: "kernel",
      tone: "kernel",
      text: `O kernel registrou ${plural(n, "erro", "erros diferentes")}${records > n ? `, com ${plural(records, "registro", "registros")} ao todo` : ""}.`,
      support: "O registro não diz se um erro tem relação com uma parada ou com a temperatura.",
      highlight: { spans: errorSpans(errors) },
    });
  }
  const q = highSensors(day);
  if (withData.length) {
    const support = `Máximas do dia: ${list(withData.map(sensor => `${NAME[sensor]} ${degrees(peaks[sensor]!)}`))}.`;
    out.push(marginPhrase("peak", peaks, 1, support));
    out.push(
      q.length
        ? {
            id: "high",
            tone: "high",
            text: `Temperatura alta: ${list(q.map(([sensor, n]) => `${NAME[sensor]} a ${HOT[sensor]}${NB}°C ou mais em ${plural(n, "minuto", "minutos")}`))}.`,
            support: "Conta cada minuto em que a temperatura chegou a esse valor, mesmo que por um instante.",
          }
        : {
            id: "high",
            tone: "ok",
            text: "Nenhuma temperatura alta durante a medição.",
            support: "Consideramos alta: CPU ou GPU a partir de 80 °C, SSD a partir de 70 °C.",
          },
    );
  }
  return out;
}
export function dayQuestions(day: Day, didCompare: boolean, first: Day): Phrase[] {
  const med = day.usages.filter(usage => usage.measured > 0);
  const without = day.usages.filter(usage => !usage.measured);
  const out: Phrase[] = [];
  const ask = (...args: Parameters<typeof question>) => out.push(question(...args));
  if (!didCompare)
    ask(
      "no-pair",
      "Se a máquina está melhorando ou piorando de um dia para o outro.",
      day.date === first.date
        ? `A medição começou em ${ddmmaaaa(day.date)}. A comparação aparece quando outro dia tiver o mesmo uso.`
        : `Nenhum dia anterior tem pelo menos 5 minutos do mesmo uso${day.power ? " com a mesma fonte de energia" : ""}.`,
    );
  if (day.onMinutes < 30)
    ask(
      "short",
      "Como a máquina se comportou no dia inteiro.",
      `Só há ${minutesText(day.onMinutes)} de medição.`,
    );
  if (med.length && without.length)
    ask(
      "unmeasured",
      `Quanto ${without.length === 1 ? `${appName(without[0].app)} esquentou` : `outros ${plural(without.length, "app", "apps")} esquentaram`} a máquina.`,
      `${without.length === 1 ? "Ficou" : "Ficaram"} pouco tempo na tela, sem medição na hora, ou havia um jogo aberto, que fica com a medição do minuto.`,
    );
  if (med.length)
    ask(
      "cause",
      "Se foi esse uso que causou o calor.",
      "Sabemos qual jogo estava aberto ou qual app estava na tela, não quanto cada programa exigiu.",
    );
  ask(
    "room",
    "Quanto do calor veio do quarto.",
    day.weather
      ? `O ar de fora ficou em ${degrees(day.weather.mean)} em média, com máxima de ${degrees(day.weather.max)}, nas horas medidas. ${airOrigin()}`
      : noAir("Falta o dado do ar de fora deste dia."),
  );
  return out;
}
/** The usage a change of /api/compare-days is about, by the key the rest of the panel uses. */
export const usageOf = (change: DayChange) => (change.kind === "idle" ? "idle" : change.name);
/** Splits the answer of /api/compare-days into one block per usage, the ones that changed first. */
export function dayBlocks(items: DayChange[]) {
  const blocks = [...Map.groupBy(items, usageOf)].map(([usage, own]) => ({ usage, items: own }));
  const first = (own: DayChange[]) => Math.min(...own.map(change => WEIGHT[change.verdict]));
  return blocks.sort((a, b) => first(a.items) - first(b.items));
}

/** A day against an earlier one, by one usage. `items`: undefined = still loading, null = failed. */
export type DayPair = { usage: string; previous: Day; items: DayChange[] | null | undefined };
export const MINUTES_NOTE =
  "A linha é a média de cada minuto, então a máxima do dia pode ficar acima dela. Onde não há linha, não houve medição.";

/* ---------- tests ---------- */
export const phaseIn = (run: Run, id: string) => run.phases.find(summary => summary.phase === id);
type PhaseSpan = { phase: string; from: number; to: number };
export const phaseSpans = (samples: Sample[]): PhaseSpan[] =>
  [...Map.groupBy(samples, sample => sample.phase)].map(([phase, own]) => ({
    phase,
    from: own[0].t,
    to: own.at(-1)!.t,
  }));
/** After the title of a running test: how many phases are still to come. */
export const phasesLeft = (plan: PlanPhase[], samples: Sample[]) => {
  const n = plan.length - new Set(samples.map(sample => sample.phase)).size;
  if (n <= 0) return "É a última fase.";
  return n === 1 ? "Depois desta, falta 1 fase." : `Depois desta, faltam ${n} fases.`;
};
export const RUNS_NOTE =
  "Cada ponto é a média das últimas 20 leituras da fase. Ponto vazado: a fase não terminou.";
/** `onBattery` = a machine with a battery, where the power source matters. */
export const runsIntro = (phase: string, onBattery: boolean) =>
  `${phase ? `Temperaturas no fim da fase ${phaseOf(phase).name}.` : "Máximas de cada teste."} Cada teste é comparado com o anterior${onBattery ? " que teve a mesma fonte de energia" : ""}, mesmo que o filtro esconda esse anterior.`;
const mbs = (kbs: number) => `${num(kbs / 1000, 0)}${NB}MB/s`;

export function conclude(run: Run): Conclusion {
  const name = phaseOf(run.lastPhase).name;
  if (run.status === "done") {
    const has = withReading(run.peaks);
    const close = has.filter(sensor => left(run.peaks, sensor) < 5);
    const did = `Completou ${plural(run.phases.length, "fase", "fases")} em ${secondsText(run.duration)}`;
    const without = SENSORS.filter(sensor => !has.includes(sensor));
    if (!has.length)
      return {
        tone: "doubt",
        seal: "Sem temperatura",
        title: `${did}, mas não dá para concluir: não há leitura de temperatura.`,
      };
    if (run.power === "changed")
      return {
        tone: "doubt",
        seal: "Sem conclusão",
        title: `Não dá para concluir. ${did}, mas a fonte de energia mudou no meio do teste.`,
      };
    const onBattery = run.power === "battery" ? " Isso vale na bateria: na tomada, a carga pode ser maior." : "";
    return close.length
      ? {
          tone: "high",
          seal: "Passou perto do limite",
          title: `A máquina passou, mas perto do limite. ${did}, com ${list(close.map(sensor => `${ARTICLE[sensor]} a ${degrees(run.peaks[sensor]!, 0)}`))}.${onBattery}`,
        }
      : {
          tone: "ok",
          seal: "Passou",
          title: `A máquina passou. ${did}, sem chegar aos limites de temperatura.${without.length ? ` Sem leitura: ${list(without.map(sensor => NAME[sensor]))}.` : ""}${onBattery}`,
        };
  }
  if (run.status === "running")
    return { tone: "progress", seal: "Em andamento", title: `Teste em andamento: ${name}.` };
  if (run.status === "no-end")
    return {
      tone: "outage",
      seal: "Não passou",
      title: `A máquina não passou. Ela travou ou perdeu energia na fase ${name}, ${secondsText(run.duration)} depois do início.`,
    };
  if (run.status === "interrupted")
    return {
      tone: "doubt",
      seal: "Sem conclusão",
      title: `Não dá para concluir. O teste foi interrompido na fase ${name}, ${secondsText(run.duration)} depois do início.`,
    };
  return /chegou a|passou do limite|power brake|devolveu|SSD falhou/i.test(run.detail)
    ? {
        tone: "failure",
        seal: "Não passou",
        title: `A máquina não passou. O teste parou sozinho na fase ${name}: ${stopReason(run)}.`,
      }
    : {
        tone: "doubt",
        seal: "Sem conclusão",
        title: `Não dá para concluir. O teste falhou na fase ${name}, e isso não diz nada sobre a máquina.`,
      };
}
export function summarizeRuns(runs: Run[]): string {
  const count = (...tones: Tone[]) => runs.filter(run => tones.includes(conclude(run).tone)).length;
  const results: [number, string, string][] = [
    [count("ok", "high"), "passou", "passaram"],
    [count("failure", "outage"), "não passou", "não passaram"],
    [count("doubt"), "sem conclusão", "sem conclusão"],
    [count("progress"), "em andamento", "em andamento"],
  ];
  const parts = results.filter(([n]) => n).map(result => plural(...result));
  return `${plural(runs.length, "teste", "testes")}: ${list(parts)}.`;
}
/** Compares the last minute with the one 2 min earlier, in the longest steady phase (4 min at least). */
function trend(samples: Sample[]) {
  const long = [...new Set(samples.map(sample => sample.phase))]
    .filter(f => ["cpu", "gpu-50%", "gpu-100%", "cpu+gpu"].includes(f))
    .map(f => samples.filter(sample => sample.phase === f))
    .filter(samples => samples.at(-1)!.t - samples[0].t >= 240);
  const q = long.sort((a, b) => b.length - a.length)[0];
  if (!q) return null;
  const end = q.at(-1)!.t;
  const a = q.filter(sample => sample.t > end - 180 && sample.t <= end - 120);
  const b = q.filter(sample => sample.t > end - 60);
  if (!a.length || !b.length) return null;
  const v = (samples: Sample[], sensor: Sensor) =>
    samples.map(sample => sample[sensor]).filter(x => x != null);
  const d = SENSORS.filter(sensor => v(a, sensor).length && v(b, sensor).length).map(sensor => ({
    sensor,
    delta: mean(v(b, sensor)) - mean(v(a, sensor)),
  }));
  if (!d.length) return null;
  return { phase: q[0].phase, duration: end - q[0].t, rising: d.filter(x => x.delta >= 1) };
}
export function runPhrases(
  run: Run,
  base: Run | null,
  comp: Comparison | null,
  samples: Sample[] | null,
  all: Run[],
): { result: Phrase[]; open: Phrase[] } {
  const out: Phrase[] = [];
  const conclusion = conclude(run);
  const incomplete = run.phases.filter(summary => !summary.complete);
  const n = run.phases.length;
  out.push({
    id: "end",
    tone: conclusion.tone === "high" ? "ok" : conclusion.tone,
    highlight: run.status === "done" ? undefined : { phase: run.lastPhase },
    text:
      run.status === "done"
        ? `${n === 1 ? "A única fase foi" : `As ${plural(n, "fase", "fases")} foram`} até o fim, sem parada por limite.`
        : run.status === "no-end"
          ? `As leituras acabaram de repente na fase ${phaseOf(run.lastPhase).name}: a máquina travou ou perdeu energia.`
          : run.status === "running"
            ? "O teste ainda está rodando."
            : `O teste parou antes do fim: ${stopReason(run)}.`,
    support: incomplete.length
      ? `${incomplete.length === 1 ? "Fase incompleta" : "Fases incompletas"}: ${list(incomplete.map(summary => `${phaseOf(summary.phase).name}, com ${plural(summary.n, "leitura", "leituras")}`))}.`
      : `${secondsText(run.duration)} de teste, com cerca de uma leitura por segundo.`,
  });
  if (run.power === "ac") out.push({ id: "power", tone: "ok", text: "O teste rodou na tomada." });
  if (run.power === "battery")
    out.push({
      id: "power",
      tone: "doubt",
      text: "O teste rodou na bateria.",
      support:
        "Nela os limites de CPU e GPU costumam ser menores. Só é comparado com outros testes na bateria.",
    });
  if (run.power === "changed")
    out.push({
      id: "power",
      tone: "doubt",
      text: "A fonte de energia mudou durante o teste.",
      support: "Parte dele rodou na tomada e parte na bateria. Por isso, não é comparado com nenhum outro.",
    });
  const sorted = byMargin(run.peaks);
  if (sorted.length) {
    const support = `Máximas: ${list(sorted.map(sensor => `${NAME[sensor]} ${degrees(run.peaks[sensor]!, 0)} (limite ${degrees(LIMIT[sensor], 0)})`))}.`;
    out.push(marginPhrase("margin", run.peaks, 0, support));
  }
  const t = samples && trend(samples);
  if (t && !t.rising.length)
    out.push({
      id: "same",
      tone: "ok",
      highlight: { phase: t.phase },
      text: "As temperaturas quase não subiam mais no fim da fase mais longa.",
      support: `${phaseOf(t.phase).name}, ${secondsText(t.duration)}: nenhum sensor subiu 1 °C ou mais nos últimos 3 min.`,
    });
  const w = run.peaks.gpuW;
  const lw = run.gpuPower?.limit;
  const over = run.gpuPower?.over;
  if (w != null)
    out.push({
      id: "gpu-w",
      tone: over ? "limit" : "ok",
      highlight: { power: true },
      text: over
        ? `A GPU consumiu ${num(over.w, 0)}${NB}W e passou do limite de ${brief(over.limit)}${NB}W em vigor naquele momento.`
        : `A GPU consumiu no máximo ${num(w, 0)}${NB}W.${lw == null ? "" : ` O limite era ${brief(lw)}${NB}W.`}`,
      support: run.phases.some(summary => summary.phase.includes("gpu"))
        ? undefined
        : "Este teste não chegou às fases que exigem a GPU.",
    });

  const ram = run.phases.find(summary => summary.phase === "ram" && summary.complete);
  const ssd = run.phases.find(summary => summary.phase === "ssd" && summary.complete);
  if (ram)
    out.push({
      id: "ram",
      tone: "ok",
      highlight: { phase: "ram" },
      text: "A RAM devolveu tudo o que foi gravado nela.",
      support: `${ram.load ? `Carga: ${ram.load}. ` : ""}Não substitui um teste completo de memória, como o Memtest86+.`,
    });
  if (ssd)
    out.push({
      id: "ssd",
      tone: "ok",
      highlight: { phase: "ssd" },
      text: "O SSD devolveu tudo o que foi gravado nele.",
      support:
        [
          ssd.ssdReadKbs != null &&
            ssd.ssdWrittenKbs != null &&
            `No fim da fase, lia ${mbs(ssd.ssdReadKbs)} e gravava ${mbs(ssd.ssdWrittenKbs)}`,
          ssd.load && `Carga: ${ssd.load}`,
        ]
          .filter(Boolean)
          .map(x => `${x}.`)
          .join(" ") || undefined,
    });

  const open: Phrase[] = [];
  const ask = (...args: Parameters<typeof question>) => open.push(question(...args));
  for (const p of run.skipped)
    ask(
      `skipped-${p.phase}`,
      `Como a máquina se comporta na fase ${phaseOf(p.phase).name}.`,
      `A fase foi pulada: ${p.reason}.`,
    );
  const noTemperature = SENSORS.filter(sensor => run.peaks[sensor] == null);
  if (noTemperature.length)
    ask(
      "no-reading",
      `Quanto ${list(noTemperature.map(sensor => ARTICLE[sensor]))} ${noTemperature.length > 1 ? "esquentaram" : "esquentou"}.`,
      "Não há leitura de temperatura neste teste.",
    );
  if (run.power === "unknown")
    ask(
      "no-power",
      "Se o teste rodou na tomada ou na bateria.",
      "Não há registro da fonte de energia. Por isso, ele não é comparado com nenhum outro.",
    );
  if (w == null) ask("no-watts", "Quanto a GPU consumiu.", "Não há leitura do consumo da GPU neste teste.");
  if (!base)
    ask(
      "no-base",
      "Se a máquina melhorou ou piorou.",
      "Só há um teste. A comparação aparece quando houver outro.",
    );
  const dropped = [run, base].filter((run): run is Run => run?.status === "no-end");
  if (dropped.length)
    ask(
      "cause",
      `Por que ${dropped.length === 1 ? "o teste" : "os testes"} de ${list(dropped.map(when))} ${dropped.length === 1 ? "parou" : "pararam"}.`,
      "Sabemos quando as leituras acabaram, não o motivo. Travar e perder energia deixam o mesmo registro.",
    );
  if (run.status === "done") {
    const upToHere = all.filter(x => x.id <= run.id);
    const i = upToHere.findLastIndex(run => run.status === "no-end");
    const good = plural(
      upToHere.slice(i + 1).filter(run => run.status === "done").length,
      "teste completo",
      "testes completos",
    );
    ask(
      "guarantee",
      i >= 0 ? "Se o problema acabou de vez." : "Se a máquina vai aguentar o uso do dia a dia.",
      i >= 0
        ? `${good} desde o último que parou de repente. É bom sinal, não garantia.`
        : `${good} e nenhum parou de repente. É bom sinal, não garantia.`,
    );
  }
  if (t?.rising.length)
    ask(
      "rising",
      `Até onde ${list(t.rising.map(x => ARTICLE[x.sensor]))} ${t.rising.length > 1 ? "chegariam" : "chegaria"} em um teste mais longo.`,
      `Na fase ${phaseOf(t.phase).name}, ${t.rising.length === 1 ? "ainda subiu" : "ainda subiram até"} ${degrees(Math.max(...t.rising.map(x => x.delta)))} nos últimos 3 min.`,
      { phase: t.phase },
    );
  const mismatch = base && powerMismatch(base, run);
  if (mismatch) ask("other-power", "Se a máquina melhorou ou piorou.", mismatch);
  if (base && !mismatch) {
    for (const [a, b] of [
      [run, base],
      [base, run],
    ] as const) {
      const v = a.phases
        .filter(summary => !b.phases.some(x => x.phase === summary.phase))
        .map(summary => phaseOf(summary.phase).name);
      if (v.length)
        ask(
          `no-pair-${a.id}`,
          `Se houve mudança em ${plural(v.length, "fase", "fases")} que o teste de ${when(b)} não fez.`,
          `Sem comparação: ${list(v)}.`,
        );
    }
    const few = comp
      ? run.phases
          .filter(
            summary =>
              base.phases.some(x => x.phase === summary.phase) &&
              !comp.phases.some(x => x.phase === summary.phase),
          )
          .map(summary => phaseOf(summary.phase).name)
      : [];
    if (few.length)
      ask(
        "few",
        `Se houve mudança na fase ${list(few)}.`,
        "Um dos testes tem poucas leituras ou fez outra fase logo antes, que muda a temperatura inicial.",
      );
    if (comp)
      ask(
        "weather",
        "Quanto da diferença vem do calor do quarto.",
        comp.outdoor == null
          ? `${noAir("Falta o ar de fora de um dos testes.")} A tela mostra só a diferença medida.`
          : `O ar de fora estava ${comp.outdoor === 0 ? "igual ao do" : `${degrees(Math.abs(comp.outdoor))} mais ${comp.outdoor > 0 ? "quente" : "frio"} que no`} teste de ${when(base)}. ${airOrigin()}`,
      );
  }
  const without = [run, base].filter(
    (run): run is Run => !!run && run.phases.every(summary => summary.apuW == null),
  );
  ask(
    "supply",
    "Quanto a máquina inteira consome.",
    `A fonte não tem medição. Só dá para ler o consumo da GPU e da CPU${without.length ? `, e falta o da CPU ${without.length === 1 ? "no teste" : "nos testes"} de ${list(without.map(when))}` : ""}.`,
    { power: true },
  );
  return { result: out, open };
}
type PhaseChange = Change & { phase: string; partial: boolean };
const changesOf = (comparison: Comparison): PhaseChange[] =>
  comparison.phases.flatMap(f => f.items.map(i => ({ ...i, phase: f.phase, partial: f.partial })));
/** Changes under the sensor and phase filters. */
export const matching = (comparison: Comparison, sensors: Sensor[], phase: string) =>
  changesOf(comparison).filter(
    change => sensors.includes(change.sensor) && (!phase || change.phase === phase),
  );
export const nothingToCompare = (phase: string, a: Run, b: Run) =>
  powerMismatch(a, b) ??
  (phase
    ? "Esta fase não pode ser comparada entre os dois testes."
    : "Estes dois testes não têm nenhuma fase para comparar.");
/** What stayed out of a comparison between two runs, and the phases that were cut short. */
export function comparisonNotes(a: Run, b: Run, comparison: Comparison, partial: string[], only: string) {
  if (!comparison.samePower) return [];
  const compared = new Set(comparison.phases.map(p => p.phase));
  const outside = [...new Set([...a.phases, ...b.phases].map(summary => summary.phase))].filter(
    id => (!only || id === only) && !compared.has(id),
  );
  const notes: [string, string[]][] = [
    ["Fase incompleta em um dos testes", [...new Set(partial)]],
    [`Fases que o teste de ${when(a)} não fez`, outside.filter(id => !phaseIn(a, id))],
    [`Fases que o teste de ${when(b)} não fez`, outside.filter(id => !phaseIn(b, id))],
    [
      "Fases com poucas leituras ou que vieram depois de outra fase",
      outside.filter(id => phaseIn(a, id) && phaseIn(b, id)),
    ],
  ];
  return notes
    .filter(([, ids]) => ids.length)
    .map(([text, ids]) => `${text}: ${list(ids.map(id => phaseOf(id).name))}.`);
}
/** One sentence for the comparison between two runs. */
export function summarizeRun(
  run: Run,
  base: Run | null,
  comp: Comparison | null,
  sensors: Sensor[],
  phase: string,
): string {
  if (!base) return "Ainda não há outro teste para comparar.";
  if (!comp) return "";
  if (!comp.samePower) return powerMismatch(base, run) ?? "";
  const changes = matching(comp, sensors, phase);
  if (!changes.length)
    return `${changesOf(comp).length ? "A fase escolhida não" : "Nenhuma fase"} pode ser comparada com o teste de ${when(base)}.`;
  const [largest] = changes
    .filter(change => change.verdict === "better" || change.verdict === "worse")
    .sort((a, b) => Math.abs(b.raw) - Math.abs(a.raw));
  const total = `Em ${plural(changes.length, "comparação", "comparações")}, ${countVerdicts(changes)}.`;
  if (!largest) return `Nenhuma mudança confirmada em relação ao teste de ${when(base)}. ${total}`;
  const { during } = phaseOf(largest.phase);
  const colder = largest.sensor === "ssd" ? "frio" : "fria";
  const how = `${degrees(Math.abs(largest.raw))} mais ${largest.raw > 0 ? "quente" : colder}`;
  return `Maior mudança: ${during[0].toLowerCase()}${during.slice(1)}, ${ARTICLE[largest.sensor]} ficou ${how} que no teste de ${when(base)}. ${total}`;
}
export const phasePeaks = (summary: PhaseSummary): PeakValues => ({
  cpu: summary.peakCpu,
  gpu: summary.peakGpu,
  ssd: summary.peakSsd,
});
/** The line written when a phase ends. */
export function phaseLine(run: Run, id: string): { text: string; support: string; tone: Tone } {
  const summary = phaseIn(run, id)!;
  const { during, focus } = phaseOf(id);
  const peaks = phasePeaks(summary);
  const [nearest] = byMargin(peaks);
  // in the bursts the average says nothing, so the line is about the peaks
  const bursts = id === "bursts";
  const shown = withReading(bursts ? peaks : summary, focus);
  const closest = nearest
    ? `Mais perto do limite: ${NAME[nearest]}, a ${degrees(left(peaks, nearest), 0)} dele.`
    : "Não dá para saber quanto faltou para o limite.";
  if (!nearest || !shown.length)
    return { tone: "doubt", text: `${during}, sem leitura de temperatura.`, support: closest };
  const readings = shown.map((sensor, i) => {
    const verb = i ? "" : bursts ? "chegou " : "terminou ";
    const reading = bursts ? `a ${degrees(peaks[sensor]!, 0)}` : `em ${brief(summary[sensor]!)}${NB}°C`;
    return `${ARTICLE[sensor]} ${verb}${reading}`;
  });
  const margin = left(peaks, nearest);
  return {
    tone: marginTone(margin),
    text: `${during}, ${list(readings)}.`,
    support: margin > 0 ? closest : `${NAME[nearest]} chegou ao limite.`,
  };
}

/* ---------- period ---------- */
/** First and last day of the period; `reference` is today, or the last day of the simulated week. */
export function periodRange(p: string, reference: string, first: string): [string, string] {
  if (p === "all") return [first, reference];
  const m = /^(\d{4}-\d\d-\d\d)\.\.(\d{4}-\d\d-\d\d)$/.exec(p);
  if (m) return m[1] <= m[2] ? [m[1], m[2]] : [m[2], m[1]];
  return [addDays(reference, 1 - (Number(p) || 7)), reference];
}
