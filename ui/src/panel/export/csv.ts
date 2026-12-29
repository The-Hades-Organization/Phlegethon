// CSV: the main table of the screen, one header row and nothing before it. Semicolon, decimal comma, UTF-8 with BOM and
// CRLF: it opens right in Excel and LibreOffice in Portuguese.
import type { Verdict } from "@/lib/api";
import { VERDICT_NAME } from "../text";
import { type Cell, type Column, columnsFor, mainTable, plain, type Report } from "./model";

/** Text a spreadsheet would read as a formula gets an apostrophe. Negative numbers do not come through here. */
const harmless = (s: string) => (/^\s*[=+\-@\uff1d\uff0b\uff0d\uff20]|^[\t\r\n]/.test(s) ? `'${s}` : s);
const quoted = (s: string) => (/[";\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
const text = (s: string) => quoted(harmless(plain(s)));
function cell(column: Column, v: Cell | undefined) {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v).replace(".", ",") : "";
  return text(column.kind === "verdict" ? VERDICT_NAME[v as Verdict] : v);
}
export function toCsv(report: Report): string {
  const table = mainTable(report);
  const columns = columnsFor(table, "data");
  const filters = report.filters.map(f => `${f.name}: ${f.text}`).join(" | ");
  const end = [report.simulated ? "simulado" : "medido", text(filters)];
  const lines = [
    [...columns.map(({ column: c }) => text(c.unit ? `${c.name} (${c.unit})` : c.name)), "Origem", "Filtros"],
    ...table.rows.map(row => [...columns.map(({ column, i }) => cell(column, row[i])), ...end]),
  ];
  return `\ufeff${lines.map(line => `${line.join(";")}\r\n`).join("")}`;
}
