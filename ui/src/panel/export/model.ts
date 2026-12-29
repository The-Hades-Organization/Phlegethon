// The report the three formats read. PDF, JSON and CSV come out of this object, so their numbers agree.
import { DEMO, type Verdict } from "@/lib/api";
import type { Axis, LimitLine, Range } from "../axes";
import { ddmmaaaa, minutesText, NB, num, secondsText, shortDay, signed, VERDICT_NAME } from "../text";

export const SCHEMA = "phlegethon.report";
export const VERSION = 1;
/** date: YYYY-MM-DD. instant: YYYY-MM-DD HH:MM:SS, in the time zone of the machine. hour: HH:MM. */
export type Kind = "text" | "number" | "minutes" | "seconds" | "date" | "instant" | "hour" | "verdict";
/** null = no reading. It never becomes 0. */
export type Cell = string | number | null;
export type Column = {
  key: string;
  name: string;
  kind: Kind;
  unit?: string;
  /** Decimals in the PDF; JSON and CSV carry the raw value. */
  decimals?: number;
  sign?: boolean;
  /** What the PDF writes when there is no value. */
  empty?: string;
  /** Without it the column goes to the three formats. */
  only?: "pdf" | "data";
};
export type Table = {
  id: string;
  name: string;
  columns: Column[];
  rows: Cell[][];
  /** The PDF shows one row out of N, like the screen; JSON and CSV carry them all. */
  every?: number;
};
export type Stroke = "cpu" | "gpu" | "ssd" | "outdoor" | "neutral" | "before";
export type Curve = { column: string; name: string; stroke: Stroke };
/** Reads the values from the table `table`: `t` has the position of each of its rows on the axis. */
export type Chart = {
  title: string;
  unit: string;
  axis: Axis;
  table: string;
  t: number[];
  x: Range;
  y: Range;
  series: Curve[];
  limits?: LimitLine[];
  phases?: { name: string; from: number; to: number }[];
  marks?: { t: number; name: string }[];
  peak?: { t: number; v: number; name: string } | null;
  /** Distance on the axis from which the line breaks: nothing was measured there. */
  gap?: number;
  dots?: boolean;
  hollow?: boolean[];
  small?: boolean;
};
export type Dumbbell = {
  group: string;
  name: string;
  stroke: Stroke;
  before: number;
  after: number;
  expected: number | null;
  limit: number;
};
export type ReportPhrase = { text: string; support?: string };
export type Section = {
  title: string;
  phrases?: ReportPhrase[];
  notes?: string[];
  table?: Table;
  charts?: Chart[];
  dumbbells?: Dumbbell[];
  /** Goes to the JSON and stays out of the PDF. */
  dataOnly?: boolean;
};
export type Filter = {
  key: string;
  name: string;
  /** As it is on the screen; null = at the default. */
  value: string | null;
  text: string;
};
export type PeakItem = {
  key: string;
  name: string;
  value: number | null;
  unit: string;
  limit: number | null;
  text: string;
  when?: string;
  decimals: number;
  stroke: Stroke;
};
type Tab = "days" | "day" | "compare-days" | "compare-usages" | "compare-runs" | "tests" | "test" | "now";
export type Report = {
  tab: Tab;
  /** Part of the file name: period or id. */
  target: string;
  name: string;
  simulated: boolean;
  /** ISO 8601 with the offset from UTC. */
  generated: string;
  timeZone: string;
  period: { from: string; to: string } | null;
  conclusion: { text: string; seal?: string; support: string[] };
  filters: Filter[];
  limits: { sensor: string; value: number; unit: string }[];
  peaks: { title: string; items: PeakItem[] } | null;
  sections: Section[];
  /** Id of the table the CSV carries. */
  main: string;
  caveats: string[];
};

const p2 = (n: number) => String(Math.trunc(n)).padStart(2, "0");
export function isoNow(d = new Date()): Pick<Report, "generated" | "timeZone"> {
  const offset = -d.getTimezoneOffset();
  const size = Math.abs(offset);
  const date = [d.getFullYear(), p2(d.getMonth() + 1), p2(d.getDate())].join("-");
  const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map(p2).join(":");
  return {
    generated: `${date}T${time}${offset < 0 ? "-" : "+"}${p2(size / 60)}:${p2(size % 60)}`,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}
export const report = (r: Omit<Report, "simulated" | "generated" | "timeZone">): Report => ({
  ...r,
  simulated: DEMO,
  ...isoNow(),
});

/** Common spaces instead of the ones that do not break: spreadsheets and programs do not expect those. */
export const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
/** Unit conversions (kB to MB) leave long tails; six decimals do not change what the screen rounds. */
export const clean = (x: number | null | undefined) =>
  x == null || !Number.isFinite(x) ? null : Math.round(x * 1e6) / 1e6;
export const tablesOf = (report: Report) => report.sections.flatMap(section => section.table ?? []);
export const mainTable = (report: Report) => {
  const tables = tablesOf(report);
  return tables.find(table => table.id === report.main) ?? tables[0];
};
/** The columns that go to one side, with their place in the rows. */
export const columnsFor = (table: Table, side: "pdf" | "data") =>
  table.columns.map((column, i) => ({ column, i })).filter(({ column }) => (column.only ?? side) === side);
export const instantText = (s: string) => `${ddmmaaaa(s)}${s.length > 10 ? ` ${s.slice(11)}` : ""}`;
/** Text of a cell in the PDF, rounded like the screen. */
export function written(column: Column, v: Cell | undefined): string {
  if (v == null || v === "") return column.empty ?? "sem leitura";
  if (typeof v === "string") {
    if (column.kind === "date") return shortDay(v);
    if (column.kind === "instant") return instantText(v);
    return column.kind === "verdict" ? VERDICT_NAME[v as Verdict] : v;
  }
  if (column.kind === "minutes") return minutesText(v).replaceAll(" ", NB);
  if (column.kind === "seconds") return secondsText(v).replaceAll(" ", NB);
  return column.sign ? signed(v) : num(v, column.decimals ?? 1);
}
/** `phlegethon-<tab>-<period or id>[-simulated].<ext>`, only with characters every system accepts. */
export function fileName({ tab, target, simulated }: Report, extension: string): string {
  const safe = target
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 80);
  return `${["phlegethon", tab, safe, simulated && "simulated"].filter(Boolean).join("-")}.${extension}`;
}
