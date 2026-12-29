import { describe, expect, test } from "bun:test";
import type { Comparison, Day, DayChange, KernelError, Metric, Power, PowerSource, Run, Sample } from "@/lib/api";
import { gpuPowerFrame, temperatureFrame } from "../frames";
import type { State } from "../state";
import {
  conclude,
  concludeDay,
  dayPhrases,
  dayPower,
  kernelPhrases,
  otherPower,
  peakLines,
  peaksBox,
  periodWatts,
  powerMismatch,
  previousWith,
  runBefore,
  runPhrases,
  seriesPower,
  summarizePeriod,
  summarizeRun,
  wattsOf,
} from "../rules";
import { type Sensor, signed } from "../text";
import {
  compareDaysReport,
  dayReport,
  daysReport,
  liveRunReport,
  nowReport,
  runReport,
  runsReport,
} from "./build";
import { toCsv } from "./csv";
import { toJson, toObject } from "./json";
import { fileName, isoNow, mainTable, type Report, tablesOf, written } from "./model";
import { reportPeaks } from "./parts";

const stateOf = (m: Partial<State> = {}) =>
  ({
    view: "days",
    mode: "day",
    period: "7",
    usage: "",
    sensor: "",
    phase: "",
    day: "",
    with: "",
    to: "",
    run: "",
    withRun: "",
    toRun: "",
    replay: "",
    ...m,
  }) as State;
const m = (mean: number, max = mean + 5): Metric => ({ mean, p95: max, max });
const empty = { cpu: null, gpu: null, ssd: null, gpuW: null };
const day = (date: string, app: string, gpu: Metric | null = m(50)): Day => ({
  date,
  onMinutes: 95.5,
  metrics: {
    cpu: m(60.25, 81.5),
    gpu,
    ssd: m(40),
    gpuW: m(100),
    apuW: null,
    cpuUse: m(30),
    gpuUse: null,
    ram: m(2048, 3000),
  },
  gpuPower: { w: 105, limit: 170, over: null },
  power: null,
  idle: { minutes: 10, outdoor: null, cpu: 40, gpu: null, ssd: 35, comparable: [null] },
  minutesAbove: { cpu80: 1, gpu80: 0, ssd70: 0, ssd83: 0 },
  weather: null,
  outages: [],
  kernelErrors: [],
  usages: [
    {
      app,
      category: "dev",
      minutes: 60,
      focusMinutes: 60,
      measured: 60,
      detection: "focus",
      focused: null,
      background: null,
      comparable: [null],
      outdoor: 25,
      intervals: [{ start: `${date} 09:00:00`, end: `${date} 10:00:00` }],
      focusIntervals: [],
      ...empty,
      cpu: m(61),
    },
  ],
});
const A = day("2026-01-02", "editor");
const B = day("2026-01-03", "editor", null);
const days = [A, B];
const items: DayChange[] = [
  {
    kind: "app",
    name: "editor",
    sensor: "cpu",
    before: 63.5,
    after: 61,
    raw: -2.5,
    adjusted: -4.1,
    verdict: "better",
    minutes: [60, 60],
    power: null,
  },
  {
    kind: "app",
    name: "editor",
    sensor: "ssd",
    before: 40,
    after: 41,
    raw: 1,
    adjusted: null,
    verdict: "same",
    minutes: [60, 60],
    power: null,
  },
];
const ALL: Sensor[] = ["cpu", "gpu", "ssd"];
const words = { title: "Título da tela.", support: ["Apoio da tela."] };
const listOf = (state = stateOf(), sensors = ALL, shown = days) =>
  daysReport({
    state,
    sensors,
    ...words,
    days: shown,
    shown,
    runs: [],
    from: "2026-01-01",
    to: "2026-01-03",
    series: "editor",
    seriesTitle: "Usando Editor, ao longo dos dias",
    pairOf: day => (day === shown[1] ? { usage: "editor", previous: shown[0], items } : undefined),
    comparedDays: shown,
    box: peaksBox("Máximas do período", sensors, { cpu: 81.5, gpu: null, ssd: 45, gpuW: 105 }),
  });
/** Reads the CSV like a program would. */
function read(csv: string) {
  const lines: string[][] = [[]];
  const text = csv.slice(1);
  for (const [, quoted, bare, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^;\r\n]*))(;|\r\n)/g)) {
    lines.at(-1)!.push(quoted?.replaceAll('""', '"') ?? bare);
    if (end !== ";") lines.push([]);
  }
  const [head, ...rows] = lines.slice(0, -1);
  return rows.map(row => Object.fromEntries(head.map((name, i) => [name, row[i]])));
}

describe("CSV", () => {
  test("BOM, CRLF, semicolon and decimal comma", () => {
    const s = toCsv(listOf());
    const [l] = read(s);
    expect(s.charCodeAt(0)).toBe(0xfeff);
    expect(s.endsWith("\r\n")).toBe(true);
    expect(l["Dia"]).toBe("2026-01-03");
    expect(l["Máxima CPU (°C)"]).toBe("81,5");
    expect(l["Medição (min)"]).toBe("95,5");
    expect(l["Origem"]).toBe("medido");
  });
  test("no reading stays empty, never zero", () => {
    const [l] = read(toCsv(listOf()));
    expect(l["Máxima GPU (°C)"]).toBe("");
    expect(l["Ar de fora (°C)"]).toBe("");
    expect(l["Descontado SSD (°C)"]).toBe("");
  });
  test("a negative number stays a number", () => {
    const [l] = read(toCsv(listOf()));
    expect(l["Medido CPU (°C)"]).toBe("-2,5");
    expect(l["Conclusão CPU"]).toBe("Melhorou");
  });
  for (const bad of ["=1+1", "+cmd", "-2+3", "@SUM(A1)", "\t=1", "  =1", "＝1", '=HYPERLINK("http://x";"y")'])
    test(`a formula in a text is harmless: ${JSON.stringify(bad)}`, () => {
      const [l] = read(toCsv(listOf(stateOf(), ["cpu"], [day("2026-01-02", bad), day("2026-01-03", bad)])));
      expect(l["O que mais pesou"][0]).toBe("'");
      expect(Object.keys(l).length).toBeGreaterThan(5);
    });
  test("quotes, semicolons and line breaks survive", () => {
    const app = 'A "b"; c\nd';
    const days = [A, day("2026-01-03", app)];
    expect(read(toCsv(listOf(stateOf(), ["cpu"], days)))[0]["O que mais pesou"]).toBe(app);
  });
});
describe("JSON", () => {
  test("raw values, null and verdict by its code", () => {
    const o = JSON.parse(toJson(listOf()));
    const t = o.sections[0].table;
    expect(o.schema).toBe("phlegethon.report");
    expect(o.version).toBe(1);
    expect(o.origin).toBe("measured");
    expect(t.rows[0].max_cpu).toBe(81.5);
    expect(t.rows[0].max_gpu).toBeNull();
    expect(t.rows[0].raw_cpu).toBe(-2.5);
    expect(t.rows[0].adjusted_cpu).toBe(-4.1);
    expect(t.rows[0].verdict_cpu).toBe("better");
    expect(t.rows[0].adjusted_ssd).toBeNull();
    expect(o.peaks.find((x: { key: string }) => x.key === "max_gpu").value).toBeNull();
    expect(t.columns.find((c: { key: string }) => c.key === "max_cpu").unit).toBe("°C");
    expect(toJson(listOf()).includes("\u00a0")).toBe(false);
  });
  test("no column that is only for the PDF, no repeated key", () => {
    for (const t of tablesOf(listOf()))
      expect(new Set(t.columns.map(column => column.key)).size).toBe(t.columns.length);
    expect(JSON.stringify(toObject(listOf())).includes('"change"')).toBe(false);
  });
});
describe("model", () => {
  test("filters: applied and at the default", () => {
    const f = Object.fromEntries(
      listOf(stateOf({ usage: "editor", sensor: "cpu" }), ["cpu"]).filters.map(x => [x.key, x]),
    );
    expect(f.usage.value).toBe("editor");
    expect(f.sensor.text).toBe("CPU");
    expect(f.period.text).toBe("Últimos 7 dias (02/01/2026 a 03/01/2026)");
    expect(listOf().filters.find(x => x.key === "sensor")!.value).toBeNull();
  });
  test("the sensor filter takes the others out of every table", () => {
    const o = JSON.stringify(toObject(listOf(stateOf({ sensor: "cpu" }), ["cpu"])).sections);
    expect(o.includes("ssd")).toBe(false);
    expect(o.includes("Uso médio CPU")).toBe(true);
  });
  test("the same numbers in the CSV, the JSON and the text of the PDF", () => {
    const report = listOf();
    const t = mainTable(report);
    const j = JSON.parse(toJson(report)).sections[0].table.rows;
    const c = read(toCsv(report));
    t.rows.forEach((l, i) =>
      t.columns.forEach((column, n) => {
        if (typeof l[n] !== "number") return;
        expect(j[i][column.key]).toBe(l[n]);
        expect(
          Number(c[i][column.unit ? `${column.name} (${column.unit})` : column.name].replace(",", ".")),
        ).toBe(l[n]);
      }),
    );
  });
  test("the text of the PDF rounds like the screen and says what is missing", () => {
    const c = { key: "x", name: "x", kind: "number" as const };
    expect(written(c, null)).toBe("sem leitura");
    expect(written(c, 0)).toBe("0,0");
    expect(written({ ...c, sign: true }, -2.55)).toBe(signed(-2.55));
    expect(written({ ...c, kind: "minutes" }, 95)).toBe("1\u00a0h\u00a035\u00a0min");
  });
  test("peaks: below, at and over the limit", () => {
    const x = (v: number | null) =>
      reportPeaks(peaksBox("", ["cpu"], { cpu: v, gpu: null, ssd: null, gpuW: null })).items[0];
    expect(x(80).text).toContain("faltaram 10");
    expect(x(90).text).toContain("chegou ao limite");
    expect(x(91).text).toContain("passou 1");
    expect(x(null).text).toBe("");
  });
  test("the GPU power goes against the limit of its own moment", () => {
    const watts = (power: Day["gpuPower"]) =>
      peakLines(peaksBox("", ["gpu"], { cpu: null, gpu: null, ssd: null, ...wattsOf(power) }))[1];
    const fine = watts({ w: 90, limit: 95, over: null });
    expect([fine.over, fine.text]).toEqual([false, "faltaram 5\u00a0W para o limite de\u00a095"]);
    const unknown = watts({ w: 300, limit: null, over: null });
    expect([unknown.over, unknown.text]).toEqual([false, ""]);
    const elsewhere = watts({ w: 90, limit: 95, over: { w: 45, limit: 35, count: 2 } });
    expect(elsewhere.over).toBe(true);
    expect(elsewhere.text).toContain("passou 10\u00a0W do limite de\u00a035\u00a0W em outro momento");
    // The peak of the period keeps the limit of its own day, whatever the last one had.
    const battery = { ...B, gpuPower: { w: 34, limit: 35, over: null } };
    expect(periodWatts([{ ...A, gpuPower: { w: 90, limit: 95, over: null } }, battery])).toEqual({
      v: 90,
      limit: 95,
      over: null,
      when: "em 02/01",
    });
  });
  test("the GPU limit is a line when steady, a curve when it moved, and nothing when unknown", () => {
    const frame = (...limits: (number | null)[]) =>
      gpuPowerFrame(limits.map(gpuLimitW => ({ t: 0, gpuW: 30, gpuLimitW })));
    expect(frame(170, 170).limits).toEqual([{ y: 170, name: "Limite de consumo da GPU" }]);
    expect(frame(170, 170).series).toHaveLength(1);
    expect(frame(95, 35).series[1].key).toBe("gpuLimitW");
    expect(frame(null, 35).limits).toBeUndefined();
    expect(frame(null, 35).series).toHaveLength(2);
    expect(frame(null, null).series).toHaveLength(1);
  });
  test("the time of the report has its offset", () =>
    expect(isoNow().generated).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/));
});
describe("file name", () => {
  test("tab, period and simulated", () => {
    const report = listOf();
    expect(fileName(report, "csv")).toBe("phlegethon-days-2026-01-02_2026-01-03.csv");
    expect(fileName({ ...report, simulated: true }, "pdf")).toBe(
      "phlegethon-days-2026-01-02_2026-01-03-simulated.pdf",
    );
  });
  test("nothing a system refuses", () =>
    expect(fileName({ ...listOf(), target: '../a:b*"ção"/..' } as Report, "json")).toBe(
      "phlegethon-days-a-b-cao.json",
    ));
  test("simulated shows in the data formats", () => {
    const r = { ...listOf(), simulated: true };
    expect(JSON.parse(toJson(r)).origin).toBe("simulated");
    expect(read(toCsv(r)).every(l => l["Origem"] === "simulado")).toBe(true);
  });
});

const samples: Sample[] = Array.from({ length: 60 }, (_, t) => ({
  t,
  time: `2026-01-03 10:00:${String(t).padStart(2, "0")}`,
  phase: t < 30 ? "idle" : "cpu",
  cpu: 40 + t / 2,
  gpu: null,
  ssd: 35,
  gpuW: null,
  gpuUse: null,
  apuW: 20,
  ramMb: 3900,
  ssdReadKbs: null,
  ssdWrittenKbs: 0,
  gpuLimitW: null,
  power: null,
}));
const run = (id: string, status: Run["status"] = "done"): Run => ({
  id,
  start: "2026-01-03 10:00:00",
  end: "2026-01-03 10:01:00",
  duration: 60,
  status,
  detail: "",
  validation: false,
  lastPhase: "cpu",
  weather: null,
  peaks: { cpu: 70, gpu: null, ssd: 35, gpuW: null },
  gpuPower: null,
  power: null,
  phases: ["idle", "cpu"].map(phase => ({
    phase,
    n: 30,
    expected: 30,
    complete: true,
    cpu: 50,
    gpu: null,
    ssd: 35,
    gpuW: null,
    apuW: 20,
    peakCpu: 70,
    peakGpu: null,
    peakSsd: 35,
    ssdReadKbs: null,
    ssdWrittenKbs: null,
    load: null,
  })),
  skipped: [],
});
const comp: Comparison = {
  from: "a",
  to: "b",
  outdoor: null,
  samePower: true,
  phases: [
    {
      phase: "cpu",
      partial: false,
      items: [{ sensor: "cpu", before: 52, after: 50, raw: -2, adjusted: null, verdict: "probably-better" }],
    },
  ],
};
const plan: [string, number][] = [
  ["idle", 30],
  ["cpu", 30],
  ["bursts", 60],
];
const box = peaksBox("Máximas", ALL, { cpu: 70, gpu: null, ssd: 35, gpuW: null });
describe("other screens", () => {
  test("one day: every minute, with the time and the usage", () => {
    const rows = [
      { t: 540, cpu: 50.5, gpu: null, ssd: 35, note: "Editor" },
      { t: 600, cpu: 51, gpu: null, ssd: 36 },
    ];
    const report = dayReport({
      state: stateOf(),
      day: B,
      days,
      runs: [],
      sensors: ALL,
      frames: [temperatureFrame(ALL)],
      rows,
      x: [540, 660],
      pairs: [{ usage: "editor", previous: A, items }],
      phrases: [],
      questions: [],
      seal: "Sem alertas",
      ...words,
      box,
    });
    const c = read(toCsv(report));
    expect(c).toHaveLength(2);
    expect(c[0]["Data e hora"]).toBe("2026-01-03 09:00:00");
    expect(c[0]["GPU (°C)"]).toBe("");
    expect(c[0]["Na tela"]).toBe("Editor");
    expect(fileName(report, "csv")).toBe("phlegethon-day-2026-01-03.csv");
    const usages = tablesOf(report).find(t => t.id === "usages")!;
    expect(usages.rows.map(l => l[2])).toEqual(["em uso", null]);
  });
  test("comparing days: raw and adjusted together", () => {
    const report = compareDaysReport({
      state: stateOf({ view: "compare" }),
      byUsage: false,
      a: A,
      b: B,
      usage: "",
      blocks: [{ usage: "editor", items }],
      days,
      sensors: ["cpu"],
      blocksTitle: "02/01 e 03/01, uso por uso",
      period: ["2026-01-01", "2026-01-03"],
      series: { from: "2026-01-01", to: "2026-01-03", title: "" },
      unpaired: [],
      ...words,
    });
    const c = read(toCsv(report));
    expect(c).toHaveLength(1);
    expect(c[0]["Medido (°C)"]).toBe("-2,5");
    expect(c[0]["Descontado (°C)"]).toBe("-4,1");
    expect(fileName(report, "pdf")).toBe("phlegethon-compare-days-2026-01-02_2026-01-03.pdf");
  });
  test("one test: the filtered phase counts for readings, phases and comparison", () => {
    const r = run("20260103-100000");
    const fr = runPhrases(r, null, null, samples, [r]);
    const report = runReport({
      state: stateOf({ phase: "cpu" }),
      run: r,
      base: run("20260102-100000"),
      comparison: comp,
      samples,
      phases: plan.filter(p => p[0] === "cpu"),
      sensors: ALL,
      result: fr.result,
      questions: fr.open,
      ...words,
      box,
    });
    expect(read(toCsv(report))).toHaveLength(30);
    expect(tablesOf(report).find(t => t.id === "phases")!.rows).toHaveLength(1);
    expect(fileName(report, "csv")).toBe("phlegethon-test-20260103-100000.csv");
  });
  test("RAM and SSD load: what was checked, the skipped phase and the wrong data", () => {
    const r = run("b");
    const summary = r.phases[0];
    r.phases.push({
      ...summary,
      phase: "ssd",
      load: "arquivo de 2,0 GB",
      ssdReadKbs: 2_900_000,
      ssdWrittenKbs: 136_000,
    });
    r.skipped = [{ phase: "ram", reason: "só há 1,0 GB de RAM livres" }];
    const { result, open: openQuestions } = runPhrases(r, null, null, samples, [r]);
    const ssd = result.find(phrase => phrase.id === "ssd")!;
    expect(ssd.support).toContain("lia 2.900\u00a0MB/s e gravava 136\u00a0MB/s");
    expect(result.some(phrase => phrase.id === "ram")).toBe(false);
    expect(openQuestions.find(phrase => phrase.id === "skipped-ram")!.support).toBe(
      "A fase foi pulada: só há 1,0 GB de RAM livres.",
    );
    const failure = (detail: string) => conclude({ ...run("c", "aborted"), detail }).tone;
    expect(failure("ABORTED: a RAM devolveu um dado diferente do gravado")).toBe("failure");
    expect(failure("ABORTED: o espaço livre no disco ficou baixo")).toBe("doubt");
  });
  test("a phase that did not run does not become zero", () => {
    const report = runsReport({
      state: stateOf({ phase: "bursts" }),
      shown: [run("b")],
      sensors: ["cpu"],
      charted: "bursts",
      seriesTitle: "Carga alternada",
      from: "2026-01-01",
      to: "2026-01-03",
      previous: () => null,
      comparisonTo: () => null,
      ...words,
    });
    const [l] = read(toCsv(report));
    expect(l["CPU (°C)"]).toBe("");
    expect(l["Fase"]).toBe("não feita");
  });
  test("a running test promises no conclusion", () => {
    const report = liveRunReport({
      state: stateOf(),
      detail: { summary: run("c", "running"), samples, events: [], ending: "", age: 0 },
      plan,
      sensors: ["cpu"],
      ...words,
      box,
    });
    expect(report.conclusion.seal).toBe("Em andamento");
    expect(report.sections.some(section => section.title.startsWith("O que ainda não"))).toBe(false);
    expect(fileName(report, "json")).toBe("phlegethon-now-test-c.json");
  });
  test("now: last reading and a sensor that did not answer", () => {
    const readings = [{ ts: 1767441600, cpu_c: 50, gpu_c: null, ssd_c: 40, gpu_w: null }];
    const report = nowReport({
      state: stateOf({ sensor: "gpu" }),
      readings,
      rows: [{ t: 1, gpu: null }],
      frames: [temperatureFrame(["gpu"])],
      sensors: ["gpu"],
      ...words,
      box,
    });
    expect(read(toCsv(report))[0]["GPU (°C)"]).toBe("");
    expect(tablesOf(report)[0].rows.every(l => l[2] === null)).toBe(true);
  });
});

describe("kernel errors", () => {
  const error = (text: string, times: string[], corrected = false): KernelError => ({
    text,
    count: times.length,
    varies: false,
    corrected,
    first: `2026-01-03 ${times[0]}`,
    last: `2026-01-03 ${times.at(-1)}`,
    intervals: corrected
      ? []
      : times.map(time => ({ start: `2026-01-03 ${time}`, end: `2026-01-03 ${time}` })),
  });
  const xid = error("NVRM: Xid (PCI:0000:01:00): 79", ["09:10:05", "09:40:00"]);
  const old = error("AER: Corrected error message received", ["09:00:00", "09:00:05", "09:59:00"], true);
  const dayWith = (...kernelErrors: KernelError[]): Day => ({
    ...B,
    minutesAbove: { ...B.minutesAbove, cpu80: 0 },
    kernelErrors,
  });
  const reportOf = (day: Day) =>
    dayReport({
      state: stateOf(),
      day,
      days: [A, day],
      runs: [],
      sensors: ALL,
      frames: [temperatureFrame(ALL)],
      rows: [{ t: 540, cpu: 50, gpu: null, ssd: 35 }],
      x: [540, 600],
      pairs: [],
      phrases: dayPhrases(day, []),
      questions: [],
      seal: "",
      ...words,
      box,
    });

  test("mark the day and say what was logged, with no cause", () => {
    const day = dayWith(xid);
    expect(concludeDay(day, []).seal).toBe("1\u00a0erro do kernel");
    expect(summarizePeriod([A, day], []).title).toContain("Erros do kernel em 1\u00a0dia.");
    const [phrase] = kernelPhrases(day);
    expect(phrase.text).toBe(xid.text);
    expect(phrase.support).toBe("2\u00a0registros, das 09:10 às 09:40.");
    expect(kernelPhrases(dayWith(error("Oops", ["01:05:00"])))[0].support).toBe("À 01:05.");
  });
  test("an unexpected stop keeps the seal, and the errors are still said", () => {
    const day = { ...dayWith(xid), outages: [{ time: "2026-01-03 09:41:00" }] };
    expect(concludeDay(day, []).tone).toBe("outage");
    expect(dayPhrases(day, []).map(phrase => phrase.id)).toContain("kernel");
  });
  test("corrected PCIe errors of old databases neither mark the day nor join the others", () => {
    const day = dayWith(old);
    expect(concludeDay(day, []).seal).toBe("Sem alertas");
    expect(dayPhrases(day, []).some(phrase => phrase.id === "kernel")).toBe(false);
    const tables = tablesOf(reportOf(dayWith(xid, old)));
    expect(tables.find(t => t.id === "kernel_errors")!.rows).toHaveLength(1);
    expect(tables.find(t => t.id === "corrected_pcie_errors")!.rows[0][2]).toBe(3);
  });
  test("the report of the day has every error with its first and last time", () => {
    const o = JSON.parse(toJson(reportOf(dayWith(xid))));
    const { table } = o.sections.find((s: { title: string }) => s.title === "Erros do kernel");
    expect(table.rows).toEqual([{ first: xid.first, last: xid.last, count: 2, text: xid.text }]);
    expect(tablesOf(reportOf(dayWith())).some(t => t.id === "kernel_errors")).toBe(false);
  });
  test("the list of days counts them, and nothing recorded is empty, not zero", () => {
    const rows = read(toCsv(listOf(stateOf(), ALL, [A, dayWith(xid)])));
    expect(rows.map(row => [row["Erros do kernel"], row["Registros do kernel"]])).toEqual([
      ["1", "2"],
      ["", ""],
    ]);
  });
});
describe("power source", () => {
  const minutes = { ac: 0, battery: 0, none: 0, changed: 0, unknown: 0 };
  const on = (date: string, ...sources: PowerSource[]): Day => {
    const d = day(date, "editor");
    d.power = { ...minutes, ...Object.fromEntries(sources.map(source => [source, 60])) };
    d.usages[0].comparable = d.idle!.comparable = sources;
    return d;
  };
  const tested = (id: string, power: Power | null) => ({ ...run(id), power });
  test("a desktop has nothing to show and loses no pair", () => {
    expect(dayPower(B)).toBeNull();
    expect(previousWith(days, B, "editor")).toBe(A);
    expect(seriesPower(days, "editor")).toBeNull();
    expect(powerMismatch(tested("a", null), tested("b", null))).toBeNull();
    expect(JSON.stringify(toObject(listOf())).includes("Fonte de energia")).toBe(false);
  });
  test("a day finds the last one on the same source", () => {
    const [first, second, third] = [
      on("2026-01-01", "battery"),
      on("2026-01-02", "ac"),
      on("2026-01-03", "battery"),
    ];
    const all = [first, second, third];
    expect(previousWith(all, third, "editor")).toBe(first);
    expect(previousWith(all, second, "editor")).toBeNull();
    expect(otherPower(all, second, "editor")).toBe(true);
    expect(otherPower(all, third, "editor")).toBe(false);
    expect(seriesPower(all, "editor")).toContain("não têm todos a mesma fonte");
    // A day from before the source was recorded pairs with nothing.
    expect(previousWith([on("2026-01-01"), third], third, "editor")).toBeNull();
  });
  test("the page of the day says how long it was on each one", () => {
    const both = on("2026-01-03", "ac", "battery");
    expect(dayPower(both)).toBe(
      "Fonte de energia: 1\u00a0h na tomada e 1\u00a0h na bateria. As médias do dia juntam as duas.",
    );
    const old = { ...both, power: { ...minutes, unknown: 30 } };
    expect(dayPower(old)).toBe("Fonte de energia: 30\u00a0min sem registro da fonte.");
  });
  test("tests on different sources get the reason instead of a verdict", () => {
    const [ac, battery, changed, unknown] = (["ac", "battery", "changed", "unknown"] as const).map((power, i) =>
      tested(`2026010${i + 1}-100000`, power),
    );
    const none: Comparison = { from: "a", to: "b", outdoor: null, samePower: false, phases: [] };
    expect(summarizeRun(battery, ac, none, ALL, "")).toContain("rodou na tomada e o de");
    expect(powerMismatch(changed, changed)).toContain("mudou durante");
    expect(powerMismatch(unknown, unknown)).toContain("Não há registro");
    expect(powerMismatch(tested("x", null), ac)).toContain("Não há registro");
    expect(powerMismatch(ac, ac)).toBeNull();
    expect(runBefore([ac, battery, changed], tested("z", "ac"))).toBe(ac);
    expect(runBefore([battery], tested("z", "ac"))).toBe(battery);
    expect([conclude(ac).tone, conclude(changed).tone]).toEqual(["ok", "doubt"]);
    expect(conclude(battery).title).toContain("Isso vale na bateria");
    // A machine that went down did, whatever fed it.
    expect(conclude({ ...changed, status: "no-end" }).tone).toBe("outage");
    const { open } = runPhrases(battery, ac, none, samples, [ac, battery]);
    expect(open.some(phrase => phrase.id === "other-power")).toBe(true);
    expect(open.some(phrase => phrase.id === "few")).toBe(false);
  });
  test("the reports carry the source of each test and of each reading", () => {
    const report = runsReport({
      state: stateOf(),
      shown: [tested("a", "ac"), tested("b", "battery")],
      sensors: ["cpu"],
      charted: "cpu",
      seriesTitle: "CPU",
      from: "2026-01-01",
      to: "2026-01-03",
      previous: r => (r.id === "b" ? tested("a", "ac") : null),
      comparisonTo: () => ({ from: "a", to: "b", outdoor: null, samePower: false, phases: [] }),
      ...words,
    });
    const [last] = read(toCsv(report));
    expect(last["Fonte de energia"]).toBe("Na bateria");
    expect(last["Em relação ao anterior"]).toBe("sem a mesma fonte de energia para comparar");
  });
  test("a day with kernel errors and two sources has both in the same report", () => {
    const day = on("2026-01-03", "ac", "battery");
    day.kernelErrors = [
      {
        text: "Oops: 0002",
        count: 1,
        varies: false,
        corrected: false,
        first: "2026-01-03 09:10:05",
        last: "2026-01-03 09:10:05",
        intervals: [{ start: "2026-01-03 09:10:05", end: "2026-01-03 09:10:05" }],
      },
    ];
    const [row] = read(toCsv(listOf(stateOf(), ALL, [day])));
    expect(row["Erros do kernel"]).toBe("1");
    expect(row["Fonte de energia"]).toContain("na tomada e");
    const report = dayReport({
      state: stateOf(),
      day,
      days: [day],
      runs: [],
      sensors: ALL,
      frames: [temperatureFrame(ALL)],
      rows: [{ t: 540, cpu: 50, gpu: null, ssd: 35, power: 2 }],
      x: [540, 600],
      pairs: [],
      apart: ["editor"],
      phrases: dayPhrases(day, []),
      questions: [],
      seal: "",
      ...words,
      box,
    });
    expect(tablesOf(report).some(t => t.id === "kernel_errors")).toBe(true);
    expect(report.sections.map(s => s.title)).toContain("Sem a mesma fonte de energia, fora da comparação");
    expect(read(toCsv(report))[0]["Fonte de energia"]).toBe("Na bateria");
  });
});
