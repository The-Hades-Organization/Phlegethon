// A4 PDF with selectable text and vector charts. This file, jsPDF and the font are only downloaded when someone asks for a PDF.
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import { brief, num } from "../text";
import {
  chartHeight,
  dumbbellsHeight,
  colorOf,
  BAND,
  HAIRLINE,
  FAINT,
  chart,
  dumbbells,
  icon,
  INK,
  type Quill,
} from "./drawing";
import {
  columnsFor,
  instantText,
  type Kind,
  type PeakItem,
  type Report,
  type Section,
  type Table,
  tablesOf,
  written,
} from "./model";

type Fonts = { regular: string; bold: string };
// the page, in mm
const MARGIN = 14;
const PAGE_W = 210;
const PAGE_H = 297;
const W = PAGE_W - 2 * MARGIN;
const TOP = 23;
const BOTTOM = PAGE_H - 15;

const breathe = () => new Promise(r => setTimeout(r));
/** `fonts` are the TTFs in base64. Between sections it gives the browser a turn, so a long period does not freeze the screen. */
export async function buildPdf(report: Report, fonts: Fonts): Promise<Blob> {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true, putOnlyUsedFonts: true });
  doc.addFileToVFS("r.ttf", fonts.regular);
  doc.addFont("r.ttf", "Geist", "normal");
  doc.addFileToVFS("b.ttf", fonts.bold);
  doc.addFont("b.ttf", "Geist", "bold");
  doc.setFont("Geist", "normal");
  const map = (
    doc.getFont() as unknown as { metadata: { cmap: { unicode: { codeMap: Record<number, number> } } } }
  ).metadata.cmap.unicode.codeMap;
  /** The font covers Latin and Cyrillic; anything else becomes "?" instead of vanishing. */
  const ok = (s: string) =>
    [...s.normalize("NFC")].map(c => (c === "\n" || map[c.codePointAt(0)!] ? c : "?")).join("");
  const put = (size: number, strong?: boolean) =>
    doc.setFont("Geist", strong ? "bold" : "normal").setFontSize(size);
  const width = (s: string, size: number, strong?: boolean) => {
    put(size, strong);
    return doc.getTextWidth(ok(s));
  };
  const text: Quill["text"] = (s, x, y, o = {}) => {
    put(o.size ?? 9, o.strong);
    doc.setTextColor(...(o.color ?? INK)).text(ok(s), x, y, { align: o.side ?? "left" });
  };
  const quill: Quill = { doc, text, width };
  let y = TOP;
  const newPage = () => {
    doc.addPage();
    y = TOP;
  };
  const fits = (h: number) => {
    if (y + h > BOTTOM) newPage();
  };
  const rowsOf = (s: string, size: number, w: number, strong?: boolean): string[] => {
    put(size, strong);
    return doc.splitTextToSize(ok(s), w);
  };
  const paragraph = (
    s: string,
    o: { size?: number; color?: typeof INK; strong?: boolean; x?: number; after?: number } = {},
  ) => {
    const size = o.size ?? 9;
    const x = o.x ?? MARGIN;
    const h = size * 0.49;
    for (const l of rowsOf(s, size, PAGE_W - MARGIN - x, o.strong)) {
      fits(h);
      y += h;
      text(l, x, y - h * 0.22, { ...o, size });
    }
    y += o.after ?? 1;
  };

  if (report.simulated) {
    doc
      .setFillColor(...BAND)
      .setDrawColor(...INK)
      .setLineWidth(0.4)
      .setLineDashPattern([], 0)
      .rect(MARGIN, y, W, 9, "FD");
    text(
      "DADOS SIMULADOS. Nada foi medido na sua máquina: as leituras, os usos, os testes e os erros foram inventados.",
      MARGIN + 3,
      y + 5.7,
      { size: 9, strong: true },
    );
    y += 13;
  }
  if (report.conclusion.seal) {
    const w = width(report.conclusion.seal, 9, true);
    doc
      .setDrawColor(...INK)
      .setLineWidth(0.3)
      .setLineDashPattern([], 0)
      .roundedRect(MARGIN, y, w + 5, 5.6, 1.4, 1.4, "S");
    text(report.conclusion.seal, MARGIN + 2.5, y + 3.9, { size: 9, strong: true });
    y += 8;
  }
  paragraph(report.conclusion.text, { size: 15, strong: true, after: 2 });
  for (const s of report.conclusion.support) paragraph(s, { size: 10, after: 0.8 });
  y += 2;
  filtersBlock();
  if (report.peaks?.items.length) peaksBlock(report.peaks);
  const tables = tablesOf(report);
  for (const section of report.sections) {
    if (section.dataOnly) continue;
    await breathe();
    const charts = section.charts ?? [];
    const first = charts.length
      ? chartHeight(charts[0])
      : section.dumbbells?.length
        ? Math.min(90, dumbbellsHeight(section.dumbbells))
        : section.table
          ? 24
          : 12;
    y += 4;
    fits(9 + first);
    y += 5;
    text(section.title, MARGIN, y, { size: 12, strong: true });
    y += 2.5;
    for (const phrase of section.phrases ?? []) {
      fits(10);
      y += 0.6;
      doc.setFillColor(...INK).rect(MARGIN + 0.4, y + 1.6, 1.3, 1.3, "F");
      paragraph(phrase.text, { size: 9.5, x: MARGIN + 4.5, after: 0.2 });
      if (phrase.support) paragraph(phrase.support, { size: 8.5, color: FAINT, x: MARGIN + 4.5, after: 0.8 });
    }
    if (section.dumbbells?.length) inChunks(section.dumbbells);
    for (const g of charts) {
      const t = tables.find(t => t.id === g.table);
      if (!t) continue;
      fits(chartHeight(g));
      y += 1;
      chart(quill, g.title === section.title ? { ...g, title: "" } : g, t, MARGIN, y, W);
      y += chartHeight(g) + 1;
    }
    if (section.table) frame(section.table);
    const am = section.table?.every;
    for (const n of [
      ...(section.notes ?? []),
      ...(am && am > 1 ? [`Mostra uma linha a cada ${am}. Todas estão no CSV e no JSON.`] : []),
    ])
      paragraph(n, { size: 8, color: FAINT, after: 0.4 });
  }
  y += 4;
  fits(20);
  y += 5;
  text("Como ler este relatório", MARGIN, y, { size: 12, strong: true });
  y += 2.5;
  for (const s of report.caveats) paragraph(s, { size: 8.5, after: 0.8 });
  await breathe();
  frames();
  doc.setProperties({
    title: ok(`Phlegethon: ${report.name}${report.simulated ? " (simulado)" : ""}`),
    subject: ok(report.conclusion.text),
    creator: "Phlegethon",
  });
  doc.setLanguage("pt-BR");
  return doc.output("blob");

  /** A long comparison goes on to the next page, without splitting a group. */
  function inChunks(l: NonNullable<Section["dumbbells"]>) {
    const groups = [...new Set(l.map(dumbbell => dumbbell.group))].map(g =>
      l.filter(dumbbell => dumbbell.group === g),
    );
    let batch: typeof l = [];
    const flush = () => {
      if (!batch.length) return;
      y += 1;
      dumbbells(quill, batch, MARGIN, y, W);
      y += dumbbellsHeight(batch) + 2;
      batch = [];
    };
    for (const g of groups) {
      if (y + dumbbellsHeight([...batch, ...g]) > BOTTOM) {
        flush();
        newPage();
      }
      batch.push(...g);
    }
    flush();
  }
  function filtersBlock() {
    const rows = [
      ["Filtros", report.filters.map(f => `${f.name}: ${f.text}`).join("  ·  ") || "Nenhum"],
      ["Origem", report.simulated ? "SIMULADO" : "Medido nesta máquina"],
      [
        "Gerado em",
        `${instantText(report.generated.slice(0, 19).replace("T", " "))} (${report.timeZone}, UTC${report.generated.slice(19)})`,
      ],
    ];
    for (const [a, b] of rows) {
      text(a, MARGIN, y + 3.4, { size: 8.5, color: FAINT });
      for (const l of rowsOf(b, 8.5, W - 22)) {
        text(l, MARGIN + 22, y + 3.4, { size: 8.5 });
        y += 4.4;
      }
    }
    y += 2;
  }
  function peaksBlock(m: NonNullable<Report["peaks"]>) {
    fits(36);
    y += 7;
    text(m.title, MARGIN, y, { size: 12, strong: true });
    y += 3;
    const n = Math.max(3, m.items.length);
    const gap = 5;
    const w = (W - gap * (n - 1)) / n;
    const span = Math.max(...m.items.map(i => rowsOf(sub(i), 7.5, w).length));
    m.items.forEach((i, k) => {
      const x = MARGIN + k * (w + gap);
      const over = i.value != null && i.limit != null && /^(passou|chegou)/.test(i.text);
      text(i.name, x, y + 3.5, { size: 9 });
      text(i.value == null ? "sem leitura" : `${num(i.value, i.decimals)} ${i.unit}`, x, y + 10.5, {
        size: i.value == null ? 10 : 15,
        strong: true,
      });
      if (i.limit != null) {
        doc
          .setLineDashPattern([], 0)
          .setDrawColor(...FAINT)
          .setLineWidth(0.2)
          .setFillColor(255, 255, 255)
          .rect(x, y + 12.5, w, 2.2, "FD");
        if (i.value != null)
          doc
            .setFillColor(...(over ? INK : colorOf(i.stroke)))
            .rect(x, y + 12.5, w * Math.min(1, i.value / i.limit), 2.2, "F");
      }
      rowsOf(sub(i), 7.5, w).forEach((l, j) => text(l, x, y + 18 + j * 3.5, { size: 7.5, strong: over }));
    });
    y += 18 + span * 3.5;
  }
  function sub(i: PeakItem) {
    return (
      [i.text || (i.limit != null ? `limite de ${brief(i.limit)} ${i.unit}` : ""), i.when]
        .filter(Boolean)
        .join(" · ") || " "
    );
  }
  function frame(t: Table) {
    const columns = columnsFor(t, "pdf");
    const n = t.every ?? 1;
    const number = (kind: Kind) => kind === "number" || kind === "minutes" || kind === "seconds";
    fits(24);
    y += 1.5;
    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN, right: MARGIN, top: TOP, bottom: PAGE_H - BOTTOM },
      theme: "plain",
      showHead: "everyPage",
      rowPageBreak: "avoid",
      head: [
        columns.map(({ column }) =>
          ok(column.unit && column.kind === "number" ? `${column.name}, ${column.unit}` : column.name),
        ),
      ],
      body: t.rows
        .filter((_, i) => i % n === 0)
        .map(l => columns.map(({ column, i }) => ok(written(column, l[i])))),
      styles: {
        font: "Geist",
        fontSize: columns.length > 8 ? 7.5 : 8.5,
        textColor: INK,
        cellPadding: { vertical: 1.1, horizontal: 1.2 },
        lineColor: HAIRLINE,
        lineWidth: { bottom: 0.12 },
        overflow: "linebreak",
        valign: "middle",
      },
      headStyles: {
        fontStyle: "bold",
        fillColor: BAND,
        lineColor: INK,
        lineWidth: { bottom: 0.3 },
        valign: "bottom",
      },
      columnStyles: Object.fromEntries(
        columns.map(({ column }, k) => [k, { halign: number(column.kind) ? "right" : "left" }]),
      ),
      didParseCell: d => {
        if (d.section === "head" && number(columns[d.column.index].column.kind))
          d.cell.styles.halign = "right";
      },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 2;
  }
  function frames() {
    const n = doc.getNumberOfPages();
    const when = instantText(report.generated.slice(0, 16).replace("T", " "));
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      icon(doc, MARGIN, 8, 8);
      text("Phlegethon", MARGIN + 10.5, 13.6, { size: 12, strong: true });
      text(report.name, PAGE_W - MARGIN, 13.4, { size: 9, side: "right" });
      if (report.simulated) text("SIMULADO", PAGE_W / 2, 13.5, { size: 10, strong: true, side: "center" });
      doc
        .setDrawColor(...HAIRLINE)
        .setLineWidth(0.2)
        .setLineDashPattern([], 0)
        .line(MARGIN, 18.5, PAGE_W - MARGIN, 18.5)
        .line(MARGIN, PAGE_H - 12, PAGE_W - MARGIN, PAGE_H - 12);
      text(`Gerado em ${when}${report.simulated ? " · dados simulados" : ""}`, MARGIN, PAGE_H - 7.5, {
        size: 8,
        color: FAINT,
      });
      text(`Página ${i} de ${n}`, PAGE_W - MARGIN, PAGE_H - 7.5, { size: 8, color: FAINT, side: "right" });
    }
  }
}
