import { columnsFor, plain, type Report, SCHEMA, type Table, VERSION } from "./model";

const tableObject = (table: Table) => {
  const columns = columnsFor(table, "data");
  return {
    id: table.id,
    name: table.name,
    columns: columns.map(({ column: { key, name, kind, unit = null } }) => ({ key, name, kind, unit })),
    rows: table.rows.map(row =>
      Object.fromEntries(columns.map(({ column, i }) => [column.key, row[i] ?? null])),
    ),
  };
};
/** The whole report: raw values, null without a reading, verdict by the code of the API. */
export const toObject = (report: Report) => ({
  schema: SCHEMA,
  version: VERSION,
  report: report.tab,
  name: report.name,
  origin: report.simulated ? "simulated" : "measured",
  generated_at: report.generated,
  time_zone: report.timeZone,
  period: report.period,
  filters: report.filters,
  conclusion: {
    text: report.conclusion.text,
    seal: report.conclusion.seal ?? null,
    support: report.conclusion.support,
  },
  limits: report.limits,
  peaks: (report.peaks?.items ?? []).map(({ key, name, value, unit, limit, text, when = null }) => ({
    key,
    name,
    value,
    unit,
    limit,
    situation: text || null,
    when,
  })),
  main_table: report.main,
  sections: report.sections.map(({ title, phrases = [], notes = [], table, charts = [] }) => ({
    title,
    phrases,
    notes,
    table: table ? tableObject(table) : null,
    charts: charts.map(chart => ({
      title: chart.title,
      unit: chart.unit,
      table: chart.table,
      columns: chart.series.map(curve => curve.column),
    })),
  })),
  caveats: report.caveats,
});
export const toJson = (report: Report) =>
  `${JSON.stringify(toObject(report), (_, v) => (typeof v === "string" ? plain(v) : v), 2)}\n`;
