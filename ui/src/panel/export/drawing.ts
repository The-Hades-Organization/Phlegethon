// Vector drawing on paper: icon, line charts and before/after. Each series has its own stroke and mark, so it still reads
// when printed in black and white.
import type { jsPDF } from "jspdf";
import { type Axis, ticks, TIME_FORMAT, TIME_STEPS, valueTicks, withUnit } from "../axes";
import { brief, decimalsOf, NB } from "../text";
import type { Chart, Curve, Dumbbell, Stroke, Table } from "./model";

type Color = [number, number, number];
export const INK: Color = [33, 24, 21];
export const FAINT: Color = [98, 82, 76];
export const HAIRLINE: Color = [214, 204, 200];
export const BAND: Color = [244, 240, 238];
type Style = {
  color: Color;
  stroke: number[];
  width: number;
  mark: "ball" | "frame" | "triangle" | "diamond" | null;
};
const STYLE: Record<Stroke, Style> = {
  cpu: { color: [29, 98, 176], stroke: [], width: 0.42, mark: "ball" },
  gpu: { color: [183, 70, 10], stroke: [2.2, 0.9], width: 0.42, mark: "frame" },
  ssd: { color: [0, 112, 86], stroke: [0.5, 0.8], width: 0.5, mark: "triangle" },
  outdoor: { color: [110, 98, 94], stroke: [3, 0.8, 0.5, 0.8], width: 0.35, mark: "diamond" },
  neutral: { color: INK, stroke: [], width: 0.42, mark: "ball" },
  before: { color: [120, 108, 104], stroke: [1.4, 0.9], width: 0.4, mark: "diamond" },
};
export const colorOf = (t: Stroke) => STYLE[t].color;
export type Quill = {
  doc: jsPDF;
  text: (
    s: string,
    x: number,
    y: number,
    o?: { size?: number; color?: Color; strong?: boolean; side?: "left" | "center" | "right" },
  ) => void;
  width: (s: string, size: number, strong?: boolean) => number;
};

/** Outline of the icon (assets of the panel, 512 x 512): only absolute M, C, H, V and Z commands. */
const ICON: [Color, string][] = [
  [
    [255, 209, 102],
    "M80 240C129 240 153 203 138 152C195 177 197 215 197 240C246 240 270 185 256 110C312 146 314 204 314 240C364 240 387 168 373 68C430 116 432 192 432 240V276C408 276 397 252 373 252C349 252 338 276 314 276C291 276 279 252 256 252C232 252 220 276 197 276C174 276 162 252 138 252C115 252 103 276 80 276Z",
  ],
  [
    [28, 13, 11],
    "M80 306C103 306 115 282 138 282C162 282 174 306 197 306C220 306 232 282 256 282C279 282 291 306 314 306C338 306 349 282 373 282C397 282 408 306 432 306V348C408 348 397 324 373 324C349 324 338 348 314 348C291 348 279 324 256 324C232 324 220 348 197 348C174 348 162 324 138 324C115 324 103 348 80 348Z",
  ],
  [
    [28, 13, 11],
    "M80 378C103 378 115 354 138 354C162 354 174 378 197 378C220 378 232 354 256 354C279 354 291 378 314 378C338 378 349 354 373 354C397 354 408 378 432 378V424H80Z",
  ],
];
export function icon(doc: jsPDF, x: number, y: number, side: number) {
  const k = side / 512;
  doc.setFillColor(228, 71, 42).roundedRect(x, y, side, side, 112 * k, 112 * k, "F");
  for (const [color, d] of ICON) {
    let px = 0;
    let py = 0;
    const ops: { op: string; c: number[] }[] = [];
    for (const [, c, a] of d.matchAll(/([MCVHZ])([^MCVHZ]*)/g)) {
      const n = (a.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
      if (c === "M") {
        [px, py] = n;
        ops.push({ op: "m", c: [x + px * k, y + py * k] });
      } else if (c === "C") {
        ops.push({ op: "c", c: n.map((v, i) => (i % 2 ? y : x) + v * k) });
        [px, py] = n.slice(4);
      } else if (c === "V") {
        py = n[0];
        ops.push({ op: "l", c: [x + px * k, y + py * k] });
      } else if (c === "H") {
        px = n[0];
        ops.push({ op: "l", c: [x + px * k, y + py * k] });
      } else ops.push({ op: "h", c: [] });
    }
    doc.setFillColor(...color);
    doc.path(ops).fill();
  }
}
function mark(doc: jsPDF, m: Style["mark"], x: number, y: number, r: number, color: Color, hollow = false) {
  if (hollow) doc.setFillColor(255, 255, 255);
  else doc.setFillColor(...color);
  doc
    .setDrawColor(...(hollow ? color : ([255, 255, 255] as Color)))
    .setLineWidth(hollow ? 0.3 : 0.15)
    .setLineDashPattern([], 0);
  if (m === "frame") doc.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8, "FD");
  else if (m === "triangle")
    doc.triangle(x, y - r * 1.2, x - r * 1.1, y + r * 0.8, x + r * 1.1, y + r * 0.8, "FD");
  else if (m === "diamond")
    doc.lines(
      [
        [r * 1.2, r * 1.2],
        [-r * 1.2, r * 1.2],
        [-r * 1.2, -r * 1.2],
      ],
      x,
      y - r * 1.2,
      [1, 1],
      "FD",
      true,
    );
  else doc.circle(x, y, r, "FD");
}
/** Paper also shows a few seconds of a test and many years. */
const STEPS: Record<Axis, number[]> = {
  ...TIME_STEPS,
  test: [5, ...TIME_STEPS.test],
  date: [...TIME_STEPS.date, 365],
};

export const chartHeight = (chart: Chart) => (chart.small ? 42 : 66) + 12;
/** Title, legend and chart. Takes exactly `chartHeight`. */
export function chart({ doc, text, width }: Quill, g: Chart, tab: Table, x: number, y: number, w: number) {
  text(g.title, x, y + 3.4, { size: 9, strong: true });
  let lx = x + w;
  const items = [...g.series].reverse(); // the legend aligns to the right, in the order of the series
  const topLeft =
    width(g.title, 9, true) + items.reduce((s, curve) => s + width(curve.name, 8) + 14, 0) > w ? 7 : 3.4;
  for (const c of items) {
    const e = STYLE[c.stroke];
    lx -= width(c.name, 8);
    text(c.name, lx, y + topLeft, { size: 8 });
    lx -= 10;
    doc
      .setDrawColor(...e.color)
      .setLineWidth(e.width + 0.1)
      .setLineDashPattern(e.stroke, 0)
      .line(lx, y + topLeft - 1.1, lx + 8.5, y + topLeft - 1.1);
    mark(doc, e.mark, lx + 4.25, y + topLeft - 1.1, 0.8, e.color);
    lx -= 4;
  }
  const x0 = x + 13;
  const x1 = x + w - 2;
  const y0 = y + (topLeft > 4 ? 12 : 9) + (g.phases?.length || g.marks?.length ? 2.5 : 0);
  const y1 = y + chartHeight(g) - 7;
  const span = g.y[1] - g.y[0];
  const X = (t: number) => x0 + ((t - g.x[0]) / Math.max(1e-9, g.x[1] - g.x[0])) * (x1 - x0);
  const Y = (v: number) => y1 - ((v - g.y[0]) / span) * (y1 - y0);
  g.phases?.forEach((f, i) => {
    const a = X(f.from);
    const b = X(f.to);
    if (i % 2) doc.setFillColor(...BAND).rect(a, y0, b - a, y1 - y0, "F");
    const name = `${i + 1} ${f.name}`;
    const fits = width(name, 6.5) < b - a;
    if (b - a > 1.6)
      text(fits ? name : String(i + 1), (a + b) / 2, y0 - 1.2, { size: 6.5, color: FAINT, side: "center" });
  });
  const ty = valueTicks(g.y);
  const decimals = decimalsOf(ty);
  for (const v of ty) {
    doc
      .setDrawColor(...HAIRLINE)
      .setLineWidth(0.12)
      .setLineDashPattern([], 0)
      .line(x0, Y(v), x1, Y(v));
    text(withUnit(v, g.unit, decimals), x0 - 1.5, Y(v) + 0.9, { size: 7, color: FAINT, side: "right" });
  }
  const time = g.x[1] - g.x[0];
  const step = STEPS[g.axis].find(s => time / s <= 8) ?? Math.ceil(time / 8);
  doc
    .setDrawColor(...FAINT)
    .setLineWidth(0.2)
    .line(x0, y1, x1, y1);
  for (const t of ticks(g.x, step)) {
    doc
      .setDrawColor(...FAINT)
      .setLineWidth(0.2)
      .line(X(t), y1, X(t), y1 + 0.9);
    text(TIME_FORMAT[g.axis](t), X(t), y1 + 3.8, { size: 7, color: FAINT, side: "center" });
  }
  for (const l of g.limits ?? [])
    if (l.y >= g.y[0] && l.y <= g.y[1])
      doc
        .setDrawColor(...INK)
        .setLineWidth(0.25)
        .setLineDashPattern([1.6, 1.1], 0)
        .line(x0, Y(l.y), x1, Y(l.y));
  // the name of the limit goes to a corner where it covers no reading; without one, it stays under the lines
  const dots = g.series.flatMap(curve => {
    const k = tab.columns.findIndex(column => column.key === curve.column);
    return tab.rows.flatMap((l, i) => (typeof l[k] === "number" ? [[X(g.t[i]), Y(l[k] as number)]] : []));
  });
  for (const l of g.limits ?? [])
    if (l.y >= g.y[0] && l.y <= g.y[1]) {
      const s = `${l.name}: ${brief(l.y)}${NB}${g.unit}`;
      const lw = width(s, 7, true);
      const ly =
        Y(l.y) + ((g.limits ?? []).some(o => o.y > l.y && Y(l.y) - Y(o.y) < 5) || Y(l.y) - y0 < 3 ? 3 : -0.9);
      const slots = [0, 0.25, 0.5, 0.75, 1].map(f => x0 + 1 + f * (x1 - x0 - lw - 2));
      const lx =
        slots.find(
          a =>
            !dots.some(([px, py]) => px > a - 2 && px < a + lw + 2 && py > ly - 4 && py < ly + 2) &&
            !(g.marks ?? []).some(m => X(m.t) > a - 1 && X(m.t) < a + lw + 1),
        ) ?? slots[0];
      background(doc, lx, ly, lw);
      text(s, lx, ly, { size: 7, strong: true });
    }
  for (const c of g.series) curve(doc, c, g, tab, X, Y);
  for (const m of g.marks ?? []) {
    doc
      .setDrawColor(...INK)
      .setLineWidth(0.3)
      .setLineDashPattern([], 0)
      .line(X(m.t), y0, X(m.t), y1);
    text(m.name, X(m.t), y0 - 1.2, { size: 7, strong: true, side: "center" });
  }
  if (g.peak && g.peak.v <= g.y[1]) {
    const { t, v, name } = g.peak;
    const right = X(t) > (x0 + x1) / 2;
    doc
      .setDrawColor(...INK)
      .setFillColor(255, 255, 255)
      .setLineWidth(0.4)
      .setLineDashPattern([], 0)
      .circle(X(t), Y(v), 1, "FD");
    const lw = width(name, 7.5, true);
    const tx = right ? X(t) - 2 - lw : X(t) + 2;
    background(doc, tx, Y(v) + 1, lw);
    text(name, tx, Y(v) + 1, { size: 7.5, strong: true });
  }
}
const background = (doc: jsPDF, x: number, y: number, w: number) =>
  doc.setFillColor(255, 255, 255).rect(x - 0.4, y - 2.4, w + 0.8, 3.1, "F");
function curve(
  doc: jsPDF,
  c: Curve,
  chart: Chart,
  tab: Table,
  X: (t: number) => number,
  Y: (v: number) => number,
) {
  const e = STYLE[c.stroke];
  const k = tab.columns.findIndex(column => column.key === c.column);
  const pieces: { x: number; y: number; i: number }[][] = [];
  let u: { x: number; y: number; i: number }[] | null = null;
  let ta = -Infinity;
  tab.rows.forEach((l, i) => {
    const v = l[k];
    const t = chart.t[i];
    if (typeof v !== "number") {
      u = null;
      return;
    }
    if (!u || (chart.gap != null && t - ta > chart.gap)) pieces.push((u = []));
    u.push({ x: X(t), y: Y(Math.min(chart.y[1], Math.max(chart.y[0], v))), i });
    ta = t;
  });
  doc.setLineJoin("round").setLineCap("butt");
  for (const p of pieces)
    if (p.length > 1)
      doc
        .setDrawColor(...e.color)
        .setLineWidth(e.width)
        .setLineDashPattern(e.stroke, 0)
        .lines(
          p.slice(1).map((q, n) => [q.x - p[n].x, q.y - p[n].y]),
          p[0].x,
          p[0].y,
          [1, 1],
          "S",
        );
  // with many points, a mark now and then is enough to tell the line without color
  const all = pieces.flat();
  const days = chart.dots && all.length <= 45;
  const step = 26;
  const outside = { cpu: 0, gpu: 9, ssd: 18, outdoor: 5, neutral: 0, before: 13 }[c.stroke];
  let next = (all[0]?.x ?? 0) + (chart.dots ? 0 : 3 + outside);
  for (const p of pieces)
    for (const q of p)
      if (days || p.length === 1 || q.x >= next) {
        mark(doc, e.mark, q.x, q.y, days ? 0.95 : 0.8, e.color, !!chart.hollow?.[q.i]);
        if (q.x >= next) next = q.x + step;
      }
}

export const dumbbellsHeight = (dumbbells: Dumbbell[]) =>
  13 + dumbbells.length * 5 + new Set(dumbbells.map(dumbbell => dumbbell.group)).size * 5;
/** Before and after of each sensor on one scale, with the limit and what the outdoor air alone would give. */
export function dumbbells(p: Quill, l: Dumbbell[], x: number, y: number, w: number) {
  const { doc, text } = p;
  const v = l.flatMap(dumbbell => [
    dumbbell.before,
    dumbbell.after,
    ...(dumbbell.expected == null ? [] : [dumbbell.expected]),
  ]);
  const from = Math.floor((Math.min(...v) - 2) / 10) * 10;
  const to = Math.max(95, Math.ceil(Math.max(...v) + 1));
  const x0 = x + 14;
  const x1 = x + w - 4;
  const X = (t: number) => x0 + ((t - from) / (to - from)) * (x1 - x0);
  const y1 = y + dumbbellsHeight(l);
  const L: [string, (cx: number, cy: number) => void][] = [
    ["antes", (a, b) => mark(doc, "ball", a, b, 1.1, INK, true)],
    ["depois", (a, b) => mark(doc, "ball", a, b, 1.1, INK)],
    ...(l.some(dumbbell => dumbbell.expected != null)
      ? [
          [
            "esperado só pelo ar de fora",
            (a, b) =>
              doc
                .setDrawColor(...FAINT)
                .setLineWidth(0.3)
                .setLineDashPattern([0.5, 0.4], 0)
                .line(a, b - 1.6, a, b + 1.6),
          ] as [string, (a: number, b: number) => void],
        ]
      : []),
    [
      "limite",
      (a, b) =>
        doc
          .setDrawColor(...INK)
          .setLineWidth(0.6)
          .setLineDashPattern([], 0)
          .line(a, b - 1.6, a, b + 1.6),
    ],
  ];
  let lx = x0;
  for (const [name, d] of L) {
    d(lx + 1, y + 2.4);
    text(name, lx + 3.4, y + 3.4, { size: 8 });
    lx += p.width(name, 8) + 9;
  }
  for (const t of ticks([from, to], to - from > 50 ? 20 : 10)) {
    doc
      .setDrawColor(...HAIRLINE)
      .setLineWidth(0.12)
      .setLineDashPattern([], 0)
      .line(X(t), y + 9, X(t), y1 - 1);
    text(`${t}${NB}°C`, X(t), y + 7.8, { size: 7, color: FAINT, side: "center" });
  }
  let cy = y + 10;
  let g = "";
  for (const i of l) {
    if (i.group !== g) {
      g = i.group;
      cy += 5;
      background(doc, x, cy - 1.2, p.width(g, 8, true));
      text(g, x, cy - 1.2, { size: 8, strong: true });
    }
    const m = cy + 2.5;
    const color = STYLE[i.stroke].color;
    cy += 5;
    text(i.name, x, m + 1, { size: 8 });
    doc
      .setDrawColor(...color)
      .setLineWidth(0.7)
      .setLineDashPattern([], 0)
      .line(X(i.before), m, X(i.after), m);
    if (i.expected != null) L[2][1](X(i.expected), m);
    L.at(-1)![1](X(i.limit), m);
    mark(doc, "ball", X(i.before), m, 1.2, color, true);
    mark(doc, "ball", X(i.after), m, 1.2, color);
  }
}
