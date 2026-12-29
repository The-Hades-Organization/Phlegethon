// One builder for each screen. It gets what the screen already worked out (filters, title, comparisons) and only
// arranges it: the file cannot disagree with what is in front of the person.
import type { Comparison, Day, DayChange, KernelError, PlanPhase, Row, Run, RunDetail, Sample } from "@/lib/api";
import { dayNumber, type Range, valueRange } from "../axes";
import {
  type ChartRow,
  componentsOf,
  type Frame,
  gpuPowerFrame,
  overlaySeries,
  readValue,
  temperatureFrame,
} from "../frames";
import {
  allUsages,
  byChange,
  byWeight,
  changesPhrase,
  comparisonNotes,
  conclude,
  concludeDay,
  CORRECTED_NOTE,
  correctedErrors,
  countVerdicts,
  type DayPair,
  dayMeasures,
  dayPower,
  explainOpposite,
  HOT_NOTE,
  isGame,
  KERNEL_NOTE,
  kernelErrors,
  matching,
  MINUTES_NOTE,
  NO_SAME_POWER,
  nothingToCompare,
  outdoorChange,
  outdoorPhrase,
  type PeaksBox,
  phaseIn,
  phaseLine,
  phasePeaks,
  phaseSpans,
  type Phrase,
  POWER_RULE,
  powerMismatch,
  powerOfRow,
  recordsOf,
  REPEATS_NOTE,
  RUNS_NOTE,
  runsIntro,
  runsPower,
  runsOf,
  sharesOf,
  usageTime,
  where,
} from "../rules";
import type { State } from "../state";
import {
  appName,
  clock,
  dateTime,
  ddmm,
  fromTo,
  hhmm,
  minutesText,
  minuteOf,
  NAME,
  ON_POWER,
  phaseOf,
  plural,
  POWER_NAME,
  type Sensor,
  SENSORS,
  shortDay,
  usageName,
  when,
} from "../text";
import {
  type Cell,
  type Chart,
  clean,
  type Column,
  type Report,
  report,
  type Section,
  type Table,
} from "./model";
import {
  CAVEAT,
  changesTable,
  chartsOf,
  column,
  DATA,
  datesChart,
  dumbbellOf,
  FILTER,
  limits,
  number,
  openQuestions,
  outdoorColumn,
  peakColumns,
  readings,
  reportPeaks,
  reportPhrases,
  runText,
  temperatureColumns,
  usageSection,
  type UsageSeriesOf,
} from "./parts";

/** What every screen hands over: the filters of the URL, the visible sensors and the words of the opening. */
type Screen = { state: State; sensors: Sensor[]; title: string; support: string[] };
const instant = (key: string, name: string, extra = {}) => column(key, name, "instant", extra);
/** Only on a machine with a battery. */
const powerColumn = <T,>(read: (row: T) => Cell): [Column, (row: T) => Cell] => [
  column("power", "Fonte de energia", "text", DATA),
  read,
];
const minutes = (key: string, name: string, extra = {}) =>
  column(key, name, "minutes", { unit: "min", ...extra });

/* ---------- days ---------- */
export function daysReport({
  state,
  sensors,
  title,
  support,
  days,
  shown,
  runs,
  from,
  to,
  series,
  seriesTitle,
  pairOf,
  comparedDays,
  box,
}: Screen & {
  days: Day[];
  /** Days of the period. */
  shown: Day[];
  runs: Run[];
  from: string;
  to: string;
  /** Usage of the chart over the days. */
  series: string;
  seriesTitle: string;
  /** What the column "Melhorou ou piorou?" shows. */
  pairOf: (day: Day) => DayPair | undefined;
  /** Days the list compares. */
  comparedDays: Day[];
  box: PeaksBox | null;
}): Report {
  const first = from < days[0].date ? days[0].date : from;
  const newest = shown.toReversed();
  const changesOfDay = (day: Day) =>
    pairOf(day)?.items?.filter(change => sensors.includes(change.sensor)) ?? [];
  const usageMinutes = (day: Day) =>
    (state.usage === "idle" ? day.idle : day.usages.find(usage => usage.app === state.usage))?.minutes ??
    null;
  const changeText = (day: Day) => {
    const pair = pairOf(day);
    if (pair) {
      const changes = changesOfDay(day);
      if (changes.length) return `${countVerdicts(changes)}, em relação a ${ddmm(pair.previous.date)}`;
      return pair.items?.length ? "sem leitura para comparar" : "não deu para comparar";
    }
    if (state.usage && usageMinutes(day) == null) return "sem este uso";
    return comparedDays.includes(day) ? "primeiro dia para comparar" : "fora desta lista: exporte o dia";
  };
  const columns: [Column, (day: Day) => Cell | undefined][] = [
    [column("day", "Dia", "date"), day => day.date],
    [column("state", "Situação"), day => concludeDay(day, runsOf(day.date, runs)).seal],
    [minutes("measured_min", "Medição"), day => clean(day.onMinutes)],
    // an empty cell and not 0: nothing recorded does not prove that nothing happened
    [
      column("kernel_errors", "Erros do kernel", "number", { decimals: 0, empty: "–" }),
      day => kernelErrors(day).length || null,
    ],
    [column("kernel_records", "Registros do kernel", "number", DATA), day => recordsOf(kernelErrors(day)) || null],
    [
      column("heaviest", "O que mais pesou", "text", { empty: "sem leitura" }),
      day => {
        const top = byWeight(day).at(0);
        return top && appName(top.app);
      },
    ],
    [minutes("heaviest_min", "Tempo do que mais pesou", DATA), day => clean(byWeight(day).at(0)?.minutes)],
  ];
  if (state.usage)
    columns.push([
      minutes("filtered_usage_min", `Tempo de ${usageName(state.usage)}`, { empty: "sem este uso" }),
      day => clean(usageMinutes(day)),
    ]);
  for (const { key, name, unit, decimals, read } of dayMeasures(state.sensor))
    columns.push([number(key, name, unit, decimals), day => clean(read(day))]);
  columns.push(
    [outdoorColumn(), day => day.weather?.mean],
    ...(days.some(day => day.power) ? [powerColumn(dayPower)] : []),
    [column("change", "Melhorou ou piorou?", "text", { only: "pdf" }), changeText],
    [column("compared_with", "Comparado com", "date", DATA), day => pairOf(day)?.previous.date],
    [
      column("compared_usage", "Uso comparado", "text", DATA),
      day => {
        const pair = pairOf(day);
        return pair && usageName(pair.usage);
      },
    ],
  );
  for (const sensor of sensors) {
    const change = (day: Day) => changesOfDay(day).find(change => change.sensor === sensor);
    columns.push(
      [number(`raw_${sensor}`, `Medido ${NAME[sensor]}`, "°C", 1, DATA), day => change(day)?.raw],
      [
        number(`adjusted_${sensor}`, `Descontado ${NAME[sensor]}`, "°C", 1, DATA),
        day => change(day)?.adjusted,
      ],
      [
        column(`verdict_${sensor}`, `Conclusão ${NAME[sensor]}`, "verdict", DATA),
        day => change(day)?.verdict,
      ],
    );
  }
  const changes = newest.flatMap(day =>
    changesOfDay(day).map(change => ({ ...change, day: day.date, pair: pairOf(day)! })),
  );
  const sections: Section[] = [
    {
      title: "Dia a dia",
      table: {
        id: "days",
        name: "Dia a dia",
        columns: columns.map(([c]) => c),
        rows: newest.map(day => columns.map(([, read]) => read(day) ?? null)),
      },
      notes: [HOT_NOTE],
    },
    usageSection({ from: first, to, title: seriesTitle }, days, series, isGame(days, series), sensors),
  ];
  if (changes.length)
    sections.push({
      title: "Cada dia em relação ao anterior de mesmo uso",
      table: changesTable("Comparações", changes, [
        [column("day", "Dia", "date"), change => change.day],
        [column("compared_with", "Comparado com", "date"), change => change.pair.previous.date],
        [column("usage", "Uso"), change => usageName(change.pair.usage)],
      ]),
    });
  return report({
    tab: "days",
    target: `${first}_${to}`,
    name: "Dias",
    period: { from: first, to },
    conclusion: { text: title, support },
    filters: [FILTER.period(state, first, to), FILTER.usage(state), FILTER.sensor(state, true)],
    limits: limits(sensors, box),
    main: "days",
    peaks: box && reportPeaks(box),
    sections,
    caveats: [CAVEAT.outdoor, CAVEAT.compare, CAVEAT.noEnd, CAVEAT.empty],
  });
}

/* ---------- a day against another, used in one day and in the comparison ---------- */
type Block = { usage: string; a: Day; b: Day; items: DayChange[] };
function daysSection(title: string, blocks: Block[], days: Day[], sensors: Sensor[]): Section {
  const compared = blocks
    .filter(block => block.items.length)
    .map(({ usage, a, b, items }) => {
      const game = isGame(days, usage);
      return {
        a,
        b,
        first: items[0],
        measured: items.filter(change => sensors.includes(change.sensor)),
        place: where(usage, game),
        name: `${usageName(usage)}${game ? ", só jogando" : ""}`,
      };
    });
  const changes = compared.flatMap(({ measured, a, b, name }) =>
    measured.map(change => ({ ...change, name, a: a.date, b: b.date })),
  );
  return {
    title,
    phrases: compared.map(({ a, b, first, measured, place }) => ({
      text: measured.length
        ? changesPhrase(place, measured)
        : `${place}: falta a leitura deste sensor em um dos dois dias.`,
      support: [
        explainOpposite(measured),
        `Antes: ${minutesText(first.minutes[0])} em ${ddmm(a.date)}. Depois: ${minutesText(first.minutes[1])} em ${ddmm(b.date)}.`,
        first.power && `Os dois ${ON_POWER[first.power]}.`,
        `${outdoorPhrase(outdoorChange(first))}.`,
      ]
        .filter(Boolean)
        .join(" "),
    })),
    dumbbells: changes.map(change =>
      dumbbellOf(change, `${change.name} (${ddmm(change.a)} e ${ddmm(change.b)})`),
    ),
    table: changesTable(
      title,
      changes,
      [
        [column("usage", "Uso"), change => change.name],
        [column("day_before", "Dia antes", "date"), change => change.a],
        [column("day_after", "Dia depois", "date"), change => change.b],
      ],
      [
        [minutes("minutes_before", "Tempo antes", DATA), change => clean(change.minutes[0])],
        [minutes("minutes_after", "Tempo depois", DATA), change => clean(change.minutes[1])],
        ...(changes.some(change => change.power)
          ? [powerColumn((change: DayChange) => change.power && POWER_NAME[change.power])]
          : []),
      ],
    ),
    notes: [
      "Médias. Compara só o que se repetiu nos dois dias, com pelo menos 5 minutos em cada um. O mesmo jogo ou app pode exigir mais em um dia que no outro.",
    ],
  };
}

/* ---------- one day ---------- */
function usagesTable(day: Day): Table {
  const rows = allUsages(day).flatMap(usage =>
    sharesOf(usage).map(({ how, minutes, part, intervals }): Cell[] => {
      const enough = part && part.measured >= 5 ? part : null;
      return [
        appName(usage.app),
        usage.category,
        how,
        clean(minutes),
        clean(part?.measured ?? 0),
        ...SENSORS.map(sensor => enough?.[sensor]?.mean ?? null),
        enough?.gpuW?.mean ?? null,
        part?.outdoor ?? null,
        intervals.map(i => fromTo(clock(i.start), clock(i.end))).join("; "),
      ];
    }),
  );
  const { idle } = day;
  if (idle)
    rows.push([
      usageName("idle"),
      null,
      null,
      idle.minutes,
      idle.minutes,
      ...SENSORS.map(sensor => idle[sensor]),
      null,
      idle.outdoor,
      null,
    ]);
  return {
    id: "usages",
    name: "O que pesou",
    columns: [
      column("usage", "Uso"),
      column("category", "Categoria", "text", DATA),
      column("how", "Como"),
      minutes("minutes", "Tempo"),
      minutes("measured", "Tempo medido"),
      ...SENSORS.map(sensor => number(sensor, `Média ${NAME[sensor]}`, "°C", 1, { empty: "–" })),
      number("gpu_w", "Média GPU", "W", 0, { empty: "–" }),
      outdoorColumn(),
      column("spans", "Trechos", "text", DATA),
    ],
    rows,
  };
}
function errorsSection(id: string, title: string, errors: KernelError[], notes: string[]): Section[] {
  if (!errors.length) return [];
  return [
    {
      title,
      table: {
        id,
        name: title,
        columns: [
          instant("first", "Primeira vez"),
          instant("last", "Última vez"),
          column("count", "Registros", "number", { decimals: 0 }),
          column("text", "Texto do primeiro registro"),
        ],
        rows: errors.map(({ first, last, count, text }) => [first, last, count, text]),
      },
      notes,
    },
  ];
}
export function dayReport({
  state,
  sensors,
  title,
  support,
  day,
  days,
  runs,
  frames,
  rows,
  x,
  peak,
  pairs,
  apart = [],
  fixed,
  phrases,
  questions,
  seal,
  box,
}: Screen & {
  day: Day;
  days: Day[];
  runs: Run[];
  frames: Frame[];
  /** The measured minutes of the chart. */
  rows: ChartRow[];
  x: Range;
  peak?: Chart["peak"];
  pairs: DayPair[];
  /** Usages that only the power source keeps from being compared. */
  apart?: string[];
  /** The day chosen to compare with. */
  fixed?: Day;
  phrases: Phrase[];
  questions: Phrase[];
  seal: string;
  box: PeaksBox;
}): Report {
  const { columns, cells } = readings(frames);
  const blocks = pairs.flatMap(({ usage, previous, items }) =>
    items?.length ? [{ usage, a: previous, b: day, items }] : [],
  );
  const picked = day.usages.find(usage => usage.app === state.usage);
  const story = reportPhrases(phrases);
  if (picked) story.push({ text: `${appName(picked.app)}: ${usageTime(picked)}` });
  const sections: Section[] = [{ title: "Como foi o dia", phrases: story }];
  if (rows.length)
    sections.push({
      title: "Minuto a minuto",
      charts: chartsOf(frames, rows, { table: "minutes", axis: "clock", x, gap: 2, peak }),
      notes: [MINUTES_NOTE],
    });
  sections.push({
    title: "O que pesou",
    table: usagesTable(day),
    notes: [
      "Temperaturas médias, só com 5 minutos medidos ou mais. Traço: menos que isso, ou sem leitura. Com um jogo aberto, o minuto conta para o jogo, mesmo em segundo plano.",
    ],
  });
  if (runs.length)
    sections.push({
      title: "Testes do dia",
      table: {
        id: "tests",
        name: "Testes do dia",
        columns: [
          instant("start", "Início"),
          column("result", "Resultado"),
          column("duration", "Duração", "seconds", { unit: "s" }),
          column("last_phase", "Última fase"),
        ],
        rows: runs.map(run => [run.start, conclude(run).seal, run.duration, phaseOf(run.lastPhase).name]),
      },
    });
  if (blocks.length)
    sections.push(
      daysSection(
        fixed ? `Comparado com ${ddmm(fixed.date)}` : "Comparado com dias de mesmo uso",
        blocks,
        days,
        sensors,
      ),
    );
  if (apart.length)
    sections.push({
      title: "Sem a mesma fonte de energia, fora da comparação",
      phrases: [{ text: `${apart.map(usageName).join(", ")}.`, support: POWER_RULE }],
    });
  sections.push(
    ...errorsSection("kernel_errors", "Erros do kernel", kernelErrors(day), [KERNEL_NOTE, REPEATS_NOTE]),
    ...errorsSection("corrected_pcie_errors", "Avisos PCIe corrigidos", correctedErrors(day), [CORRECTED_NOTE]),
    ...openQuestions(questions),
  );
  if (rows.length)
    sections.push({
      title: "Leituras",
      table: {
        id: "minutes",
        name: "Minuto a minuto",
        every: Math.max(1, Math.ceil(rows.length / 150)),
        columns: [
          instant("instant", "Data e hora", DATA),
          column("hour", "Hora", "hour", { only: "pdf" }),
          column("usage", "Na tela", "text", DATA),
          ...(day.power ? [column("power", "Fonte de energia", "text", DATA)] : []),
          ...columns,
        ],
        rows: rows.map(row => [
          `${day.date} ${hhmm(row.t)}:00`,
          hhmm(row.t),
          (row.note as string | undefined) ?? null,
          ...(day.power ? [POWER_NAME[powerOfRow(row.power)]] : []),
          ...cells(row),
        ]),
      },
    });
  return report({
    tab: "day",
    target: day.date,
    name: `Dia ${shortDay(day.date)}`,
    period: { from: day.date, to: day.date },
    conclusion: { text: title, seal, support },
    filters: [
      FILTER.usage(state),
      FILTER.sensor(state, true),
      FILTER.comparedWith(fixed?.date ?? "", fixed ? shortDay(fixed.date) : "Último dia com o mesmo uso"),
    ],
    limits: limits(sensors, box),
    peaks: reportPeaks(box),
    sections,
    main: rows.length ? "minutes" : "usages",
    caveats: [CAVEAT.outdoor, ...(blocks.length ? [CAVEAT.compare] : []), CAVEAT.noEnd, CAVEAT.empty],
  });
}

/* ---------- comparison of days and usages ---------- */
export function compareDaysReport({
  state,
  sensors,
  title,
  support,
  byUsage,
  a,
  b,
  usage,
  blocks,
  blocksTitle,
  days,
  period: [from, to],
  series,
  unpaired,
}: Screen & {
  byUsage: boolean;
  a: Day;
  b: Day;
  usage: string;
  blocks: { usage: string; items: DayChange[] }[];
  blocksTitle: string;
  days: Day[];
  period: [from: string, to: string];
  /** The chart over the days, only when one usage is compared. */
  series: UsageSeriesOf;
  /** Lines of "Sem par, fora da comparação". */
  unpaired: string[];
}): Report {
  const sections = [
    daysSection(
      blocksTitle,
      blocks.map(block => ({ ...block, a, b })),
      days,
      sensors,
    ),
  ];
  if (byUsage) sections.push(usageSection(series, days, usage, isGame(days, usage), sensors));
  if (unpaired.length)
    sections.push({ title: "Sem par, fora da comparação", phrases: unpaired.map(text => ({ text })) });
  return report({
    tab: byUsage ? "compare-usages" : "compare-days",
    target: `${a.date}_${b.date}`,
    name: byUsage ? `Comparar ${usageName(usage)}` : "Comparar dias",
    period: { from: a.date, to: b.date },
    conclusion: { text: title, support },
    filters: [
      ...FILTER.sides(
        byUsage ? "usage" : "day",
        byUsage ? "Mesmo uso" : "Dia com dia",
        [a.date, shortDay(a.date)],
        [b.date, shortDay(b.date)],
      ),
      FILTER.period(state, from, to),
      FILTER.usage(state, byUsage ? usage : ""),
      FILTER.sensor(state),
    ],
    limits: limits(sensors),
    peaks: null,
    sections,
    main: "changes",
    caveats: [CAVEAT.outdoor, CAVEAT.compare],
  });
}

/* ---------- comparison of tests ---------- */
function phasesSection(
  title: string,
  a: Run,
  b: Run,
  comparison: Comparison,
  sensors: Sensor[],
  only: string,
): Section {
  const changes = matching(comparison, sensors, only);
  const partial = changes.filter(change => change.partial).map(change => change.phase);
  return {
    title,
    dumbbells: changes.map(change => dumbbellOf(change, phaseOf(change.phase).name)),
    phrases: changes.length ? [] : [{ text: nothingToCompare(only, a, b) }],
    table: changesTable(
      title,
      only ? changes : byChange(changes),
      [[column("phase", "Fase"), change => phaseOf(change.phase).name]],
      [[column("phase_complete", "Fase completa"), change => (change.partial ? "não" : "sim")]],
    ),
    notes: [
      "Média no fim de cada fase.",
      ...(changes.length ? [`${outdoorPhrase(comparison.outdoor)}.`] : []),
      ...comparisonNotes(a, b, comparison, partial, only),
    ],
  };
}
/** The readings of one phase of both runs on the same clock. */
function overlaySection(a: Run, b: Run, phase: string, rows: ChartRow[], sensors: Sensor[]): Section {
  const title = `${phaseOf(phase).name}, segundo a segundo`;
  const keys = sensors.flatMap(sensor => [`before_${sensor}`, `after_${sensor}`]);
  const place = { table: "overlay", axis: "test" as const, x: [0, Math.max(1, rows.at(-1)!.t)] as Range };
  const frames = sensors.map(sensor => ({
    ...temperatureFrame([sensor], NAME[sensor]),
    series: overlaySeries(sensor, a, b),
  }));
  const y = valueRange(rows.flatMap(row => keys.map(key => row[key] as number | null | undefined)));
  return {
    title,
    table: {
      id: "overlay",
      name: title,
      every: rows.length < 200 ? 5 : 10,
      columns: [
        column("second", "Tempo", "seconds", { unit: "s" }),
        ...sensors.flatMap(sensor => [
          number(`before_${sensor}`, `${NAME[sensor]} antes`, "°C", 0),
          number(`after_${sensor}`, `${NAME[sensor]} depois`, "°C", 0),
        ]),
      ],
      rows: rows.map(row => [row.t, ...keys.map(key => clean(row[key] as number | null))]),
    },
    charts: chartsOf(frames, rows, place).map(chart => ({ ...chart, y, small: true })),
  };
}
export function compareRunsReport({
  state,
  sensors,
  title,
  support,
  a,
  b,
  comparison,
  overlay,
}: Screen & {
  a: Run;
  b: Run;
  comparison: Comparison;
  overlay?: { phase: string; rows: ChartRow[] } | null;
}): Report {
  const scope = state.phase ? phaseOf(state.phase).name : "Todas as fases";
  const sections = [phasesSection(scope, a, b, comparison, sensors, state.phase)];
  if (overlay?.rows.length) sections.push(overlaySection(a, b, overlay.phase, overlay.rows, sensors));
  const seal = (run: Run) =>
    `teste de ${when(run)}, ${conclude(run).seal.toLowerCase()}${run.power ? `, ${ON_POWER[run.power]}` : ""}`;
  return report({
    tab: "compare-runs",
    target: `${a.id}_${b.id}`,
    name: "Comparar testes",
    period: { from: a.start.slice(0, 10), to: b.start.slice(0, 10) },
    conclusion: { text: title, support: [...support, `Antes: ${seal(a)}. Depois: ${seal(b)}.`] },
    filters: [
      ...FILTER.sides("test", "Teste com teste", [a.id, when(a)], [b.id, when(b)]),
      FILTER.phase(state),
      FILTER.sensor(state),
    ],
    limits: limits(sensors),
    peaks: null,
    sections,
    main: "changes",
    caveats: [CAVEAT.outdoor, CAVEAT.compare, CAVEAT.noEnd],
  });
}

/* ---------- tests ---------- */
export function runsReport({
  state,
  sensors,
  title,
  support,
  shown,
  charted,
  seriesTitle,
  from,
  to,
  previous,
  comparisonTo,
}: Screen & {
  /** Tests of the period. */
  shown: Run[];
  /** Phase of the chart. */
  charted: string;
  seriesTitle: string;
  from: string;
  to: string;
  previous: (run: Run) => Run | null;
  comparisonTo: (before: Run, run: Run) => Comparison | null | undefined;
}): Report {
  const { phase } = state;
  const phaseState = (run: Run, id: string) => {
    const summary = phaseIn(run, id);
    if (!summary) return "não feita";
    return summary.complete ? "completa" : "incompleta";
  };
  const newest = shown.toReversed().map(run => {
    const before = previous(run);
    const comparison = before && comparisonTo(before, run);
    return { run, before, changes: comparison ? matching(comparison, sensors, phase) : [] };
  });
  const onBattery = shown.some(run => run.power);
  const list: Table = {
    id: "tests",
    name: "Todos os testes",
    columns: [
      instant("start", "Teste"),
      column("id", "Id", "text", DATA),
      column("result", "Resultado"),
      column("duration", "Duração", "seconds", { unit: "s" }),
      column("last_phase", "Última fase", "text", DATA),
      ...(phase
        ? [...temperatureColumns(sensors, 1, { empty: "–" }), column("phase_state", "Fase")]
        : peakColumns(sensors)),
      outdoorColumn(),
      ...(onBattery ? [column("power", "Fonte de energia")] : []),
      instant("compared_with", "Comparado com", { empty: "primeiro teste", ...DATA }),
      column("change", "Em relação ao anterior", "text", { empty: "nada para comparar" }),
    ],
    rows: newest.map(({ run, before, changes }) => {
      let change = before ? null : "primeiro teste";
      if (changes.length) change = countVerdicts(changes);
      else if (before && powerMismatch(before, run)) change = NO_SAME_POWER;
      const summary = phaseIn(run, phase);
      return [
        run.start,
        run.id,
        conclude(run).seal,
        run.duration,
        phaseOf(run.lastPhase).name,
        ...(phase
          ? [...sensors.map(sensor => summary?.[sensor] ?? null), phaseState(run, phase)]
          : sensors.map(sensor => run.peaks[sensor])),
        run.weather?.temp ?? null,
        ...(onBattery ? [run.power && POWER_NAME[run.power]] : []),
        before?.start ?? null,
        change,
      ];
    }),
  };
  const points = shown.map(run => {
    const summary = phaseIn(run, charted);
    return {
      run,
      t: dayNumber(run.start) + minuteOf(run.start) / 1440,
      cpu: summary?.cpu ?? null,
      gpu: summary?.gpu ?? null,
      ssd: summary?.ssd ?? null,
      outdoor: summary ? (run.weather?.temp ?? null) : null,
      hollow: !!summary && !summary.complete,
    };
  });
  const sections: Section[] = [{ title: "Todos os testes", table: list, notes: [runsIntro(phase, onBattery)] }];
  if (points.some(point => sensors.some(sensor => point[sensor] != null)))
    sections.push({
      title: seriesTitle,
      table: {
        id: "phase_by_run",
        name: seriesTitle,
        columns: [
          instant("start", "Teste"),
          ...temperatureColumns(sensors, 1, { empty: "–" }),
          outdoorColumn("–"),
          column("state", "Fase"),
        ],
        rows: points.map(point => [
          point.run.start,
          ...sensors.map(sensor => point[sensor]),
          point.outdoor,
          phaseState(point.run, charted),
        ]),
      },
      notes: [RUNS_NOTE, runsPower(shown)].filter(text => text != null),
      charts: [
        datesChart(
          seriesTitle,
          "phase_by_run",
          points,
          sensors,
          [dayNumber(shown[0].start), dayNumber(shown.at(-1)!.start) + 1],
          { hollow: points.map(point => point.hollow) },
        ),
      ],
    });
  else sections.push({ title: seriesTitle, phrases: [{ text: "Nenhum teste do período fez esta fase." }] });
  const changes = newest.flatMap(({ run, before, changes }) =>
    changes.map(change => ({ ...change, run: run.start, previous: before!.start })),
  );
  if (changes.length)
    sections.push({
      title: "Cada teste em relação ao anterior",
      dataOnly: true,
      table: changesTable("Comparações", changes, [
        [instant("start", "Teste"), change => change.run],
        [instant("compared_with", "Comparado com"), change => change.previous],
        [column("phase", "Fase"), change => phaseOf(change.phase).name],
      ]),
    });
  return report({
    tab: "tests",
    target: `${from}_${to}`,
    name: "Testes",
    period: { from, to },
    conclusion: { text: title, support },
    filters: [FILTER.period(state, from, to), FILTER.phase(state), FILTER.sensor(state)],
    limits: limits(sensors),
    peaks: null,
    sections,
    main: "tests",
    caveats: [CAVEAT.outdoor, CAVEAT.compare, CAVEAT.noEnd, CAVEAT.empty],
  });
}

/* ---------- one test ---------- */
const samplesTable = (samples: Sample[], sensors: Sensor[], onBattery: boolean): Table => ({
  id: "samples",
  name: "Leituras",
  every: 10,
  columns: [
    instant("instant", "Data e hora", DATA),
    column("hour", "Hora", "hour", { only: "pdf" }),
    column("second", "Segundo do teste", "number", { unit: "s", ...DATA }),
    column("phase", "Fase"),
    ...temperatureColumns(sensors, 0),
    number("gpu_w", "Consumo da GPU", "W"),
    number("apu_w", "Consumo da CPU", "W"),
    number("gpu_use", "Uso da GPU", "%", 0, DATA),
    number("ram_mb", "RAM em uso", "MB", 0, DATA),
    number("ssd_read_kbs", "Leitura do SSD", "kB/s", 0, DATA),
    number("ssd_written_kbs", "Gravação no SSD", "kB/s", 0, DATA),
    number("gpu_limit_w", "Limite de consumo da GPU", "W", 1, DATA),
    ...(onBattery ? [column("power", "Fonte de energia", "text", DATA)] : []),
  ],
  rows: samples.map(sample => [
    sample.time,
    sample.time.slice(11),
    sample.t,
    phaseOf(sample.phase).name,
    ...sensors.map(sensor => sample[sensor]),
    sample.gpuW,
    sample.apuW,
    sample.gpuUse,
    sample.ramMb,
    sample.ssdReadKbs,
    sample.ssdWrittenKbs,
    sample.gpuLimitW,
    ...(onBattery ? [POWER_NAME[sample.power ?? "unknown"]] : []),
  ]),
});
function phasesTable(run: Run, phases: PlanPhase[], sensors: Sensor[]): Table {
  const gpu = sensors.includes("gpu");
  const empty = { empty: "–" };
  const state = (id: string) => {
    const summary = phaseIn(run, id);
    if (!summary) return run.skipped.some(skipped => skipped.phase === id) ? "Pulada" : "Não feita";
    if (summary.complete) return "Completa";
    return run.status === "running" ? "Em andamento" : "Parou aqui";
  };
  return {
    id: "phases",
    name: "Fases do teste",
    columns: [
      column("phase", "Fase"),
      column("planned", "Previsto", "seconds", { unit: "s" }),
      column("state", "Situação"),
      column("samples", "Leituras", "number", { decimals: 0, empty: "0" }),
      ...temperatureColumns(sensors, 1, empty),
      ...peakColumns(sensors, empty),
      ...(gpu ? [number("gpu_w", "Consumo da GPU", "W", 0, empty)] : []),
    ],
    rows: phases.map(([id, seconds]) => {
      const summary = phaseIn(run, id);
      const peaks = summary && phasePeaks(summary);
      return [
        phaseOf(id).name,
        seconds,
        state(id),
        summary?.n ?? 0,
        ...sensors.map(sensor => summary?.[sensor] ?? null),
        ...sensors.map(sensor => peaks?.[sensor] ?? null),
        ...(gpu ? [summary?.gpuW ?? null] : []),
      ];
    }),
  };
}
type RunScreen = Screen & {
  run: Run;
  /** Phases of the plan under the filter. */
  phases: PlanPhase[];
  samples: Sample[];
  result: Phrase[];
  box: PeaksBox;
};
export function runReport({
  state,
  sensors,
  title,
  support,
  run,
  base = null,
  comparison = null,
  samples,
  phases,
  result,
  questions = [],
  box,
  live = false,
}: RunScreen & {
  base?: Run | null;
  comparison?: Comparison | null;
  questions?: Phrase[];
  live?: boolean;
}): Report {
  const { phase } = state;
  const own = phase ? samples.filter(sample => sample.phase === phase) : samples;
  const sections: Section[] = [
    {
      title: live ? "Fases que já terminaram" : "Resultado do teste",
      phrases: result.length ? reportPhrases(result) : [{ text: "Nenhuma fase terminou ainda." }],
    },
  ];
  if (own.length) {
    const spans = phaseSpans(own).map(span => ({ ...span, name: phaseOf(span.phase).brief }));
    const x: Range = phase ? [own[0].t, own.at(-1)!.t] : [0, Math.max(1, samples.at(-1)!.t)];
    const frames = [temperatureFrame(sensors, "Temperaturas")];
    if (sensors.includes("gpu")) frames.push(gpuPowerFrame(own));
    const place = { table: "samples", axis: "test" as const, x, phases: phase ? [] : spans, gap: 15 };
    sections.push({
      title: phase ? `${phaseOf(phase).name}, a cada segundo` : "Do início ao fim",
      // the scale is the one of the whole test, as on the screen
      charts: chartsOf(frames, samples, { ...place, t: own.map(sample => sample.t) }),
    });
  } else if (phase && samples.length)
    sections.push({
      title: phaseOf(phase).name,
      phrases: [{ text: `Este teste não fez a fase ${phaseOf(phase).name}.` }],
    });
  sections.push({
    title: "Fases do teste",
    table: phasesTable(run, phases, sensors),
    notes: [
      "Temperaturas no fim da fase: média das últimas 20 leituras. Traço: fase não feita ou sensor sem leitura.",
    ],
  });
  if (base && comparison)
    sections.push(
      phasesSection(
        `O que mudou em relação ao teste de ${when(base)}`,
        base,
        run,
        comparison,
        sensors,
        phase,
      ),
    );
  sections.push(...openQuestions(questions));
  if (own.length) sections.push({ title: "Leituras", table: samplesTable(own, sensors, !!run.power) });
  const filters = [FILTER.phase(state), FILTER.sensor(state)];
  if (!live) filters.push(FILTER.comparedWith(base?.id ?? "", base ? runText(base) : "Não há outro teste"));
  return report({
    tab: "test",
    target: run.id,
    name: runText(run),
    period: { from: run.start, to: run.end },
    conclusion: { text: title, seal: conclude(run).seal, support },
    limits: limits(sensors, box),
    main: own.length ? "samples" : "phases",
    filters,
    peaks: reportPeaks(box),
    sections,
    caveats: [CAVEAT.outdoor, ...(comparison ? [CAVEAT.compare] : []), CAVEAT.noEnd, CAVEAT.empty],
  });
}

/* ---------- now ---------- */
export function nowReport({
  state,
  sensors,
  title,
  support,
  readings: raw,
  rows,
  frames,
  box,
}: Screen & {
  readings: Row[];
  /** The same readings, in the units of the chart. */
  rows: ChartRow[];
  frames: Frame[];
  box: PeaksBox;
}): Report {
  const last = raw.at(-1)!;
  const moment = dateTime(last.ts);
  const { columns, cells } = readings(frames);
  const several = raw.length > 1;
  const x: Range = [rows[0].t, rows.at(-1)!.t];
  return report({
    tab: "now",
    target: moment.slice(0, 16).replace(":", "").replace(" ", "-"),
    name: "Agora",
    period: { from: dateTime(raw[0].ts), to: moment },
    conclusion: { text: title, support },
    filters: [FILTER.sensor(state, true)],
    limits: limits(sensors, box),
    peaks: reportPeaks({ ...box, title: "Última leitura" }),
    main: "samples",
    sections: [
      {
        title: `Componentes às ${moment.slice(11)}`,
        table: {
          id: "components",
          name: "Componentes",
          columns: [
            column("component", "Componente"),
            column("measure", "Medida"),
            column("value", "Valor", "number"),
            column("unit", "Unidade"),
          ],
          rows: componentsOf(state.sensor).flatMap(({ name, measures }) =>
            measures.map(([measure, key, unit]) => [name, measure, clean(readValue(last, key)), unit]),
          ),
        },
      },
      {
        title: several
          ? `Últimos ${plural(Math.max(1, Math.round((last.ts - raw[0].ts) / 60)), "minuto", "minutos")}`
          : "Última leitura",
        table: {
          id: "samples",
          name: "Últimas leituras",
          columns: [instant("instant", "Data e hora"), ...columns],
          rows: raw.map((row, i) => [dateTime(row.ts), ...cells(rows[i])]),
        },
        charts: several ? chartsOf(frames, rows, { table: "samples", axis: "clock", x, gap: 2 }) : [],
      },
    ],
    caveats: [CAVEAT.empty],
  });
}
/** A running test: what was read so far, with no conclusion and no comparison. */
export function liveRunReport({
  state,
  detail: { summary: run, samples },
  plan,
  ...screen
}: Screen & { detail: RunDetail; plan: PlanPhase[]; box: PeaksBox }): Report {
  const finished = phaseSpans(samples)
    .slice(0, -1)
    .filter(({ phase }) => phaseIn(run, phase));
  const full = runReport({
    ...screen,
    state: { ...state, phase: "" },
    run,
    samples,
    phases: plan,
    result: finished.map(({ phase }) => ({ id: phase, ...phaseLine(run, phase) })),
    live: true,
  });
  return {
    ...full,
    tab: "now",
    target: `test-${run.id}`,
    name: "Teste em andamento",
    filters: full.filters.filter(f => f.key === "sensor"),
  };
}
