// Desenho vetorial no papel: icone, graficos de linha e antes/depois. Cada serie tem traco e marca proprios: impressa em preto e branco, continua legivel.
import type { jsPDF } from "jspdf";
import { curto, hhmm, NB, num } from "../texto";
import type { Curva, Grafico, Haltere, Tabela, Traco } from "./modelo";

type Cor = [number, number, number];
export const TINTA: Cor = [33, 24, 21], FRACA: Cor = [98, 82, 76], FIO: Cor = [214, 204, 200], FAIXA: Cor = [244, 240, 238];
type Estilo = { cor: Cor; traco: number[]; largura: number; marca: "bola" | "quadro" | "triangulo" | "losango" | null };
const ESTILO: Record<Traco, Estilo> = {
  cpu: { cor: [29, 98, 176], traco: [], largura: 0.42, marca: "bola" }, gpu: { cor: [183, 70, 10], traco: [2.2, 0.9], largura: 0.42, marca: "quadro" }, ssd: { cor: [0, 112, 86], traco: [0.5, 0.8], largura: 0.5, marca: "triangulo" },
  ar: { cor: [110, 98, 94], traco: [3, 0.8, 0.5, 0.8], largura: 0.35, marca: "losango" }, neutro: { cor: TINTA, traco: [], largura: 0.42, marca: "bola" }, antes: { cor: [120, 108, 104], traco: [1.4, 0.9], largura: 0.4, marca: "losango" },
};
export const corDe = (t: Traco) => ESTILO[t].cor;
export type Pena = { doc: jsPDF; texto: (s: string, x: number, y: number, o?: { tam?: number; cor?: Cor; forte?: boolean; lado?: "left" | "center" | "right" }) => void; largura: (s: string, tam: number, forte?: boolean) => number };

/** Contorno do icone (assets do painel, 512 x 512): so comandos absolutos M, C, V e Z. */
const ICONE: [Cor, string][] = [
  [[255, 209, 102], "M80 240C129 240 153 203 138 152C195 177 197 215 197 240C246 240 270 185 256 110C312 146 314 204 314 240C364 240 387 168 373 68C430 116 432 192 432 240V276C408 276 397 252 373 252C349 252 338 276 314 276C291 276 279 252 256 252C232 252 220 276 197 276C174 276 162 252 138 252C115 252 103 276 80 276Z"],
  [[28, 13, 11], "M80 306C103 306 115 282 138 282C162 282 174 306 197 306C220 306 232 282 256 282C279 282 291 306 314 306C338 306 349 282 373 282C397 282 408 306 432 306V348C408 348 397 324 373 324C349 324 338 348 314 348C291 348 279 324 256 324C232 324 220 348 197 348C174 348 162 324 138 324C115 324 103 348 80 348Z"],
  [[28, 13, 11], "M80 378C103 378 115 354 138 354C162 354 174 378 197 378C220 378 232 354 256 354C279 354 291 378 314 378C338 378 349 354 373 354C397 354 408 378 432 378V424H80Z"],
];
export function icone(doc: jsPDF, x: number, y: number, lado: number) {
  const k = lado / 512; doc.setFillColor(228, 71, 42).roundedRect(x, y, lado, lado, 112 * k, 112 * k, "F");
  for (const [cor, d] of ICONE) {
    let px = 0, py = 0; const ops: { op: string; c: number[] }[] = [];
    for (const [, c, a] of d.matchAll(/([MCVHZ])([^MCVHZ]*)/g)) {
      const n = (a.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
      if (c === "M") { [px, py] = n; ops.push({ op: "m", c: [x + px * k, y + py * k] }); }
      else if (c === "C") { ops.push({ op: "c", c: n.map((v, i) => (i % 2 ? y : x) + v * k) }); [px, py] = n.slice(4); }
      else if (c === "V") { py = n[0]; ops.push({ op: "l", c: [x + px * k, y + py * k] }); } else if (c === "H") { px = n[0]; ops.push({ op: "l", c: [x + px * k, y + py * k] }); } else ops.push({ op: "h", c: [] });
    }
    doc.setFillColor(...cor); doc.path(ops).fill();
  }
}
function marca(doc: jsPDF, m: Estilo["marca"], x: number, y: number, r: number, cor: Cor, vazada = false) {
  if (vazada) doc.setFillColor(255, 255, 255); else doc.setFillColor(...cor);
  doc.setDrawColor(...(vazada ? cor : ([255, 255, 255] as Cor))).setLineWidth(vazada ? 0.3 : 0.15).setLineDashPattern([], 0);
  if (m === "quadro") doc.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8, "FD"); else if (m === "triangulo") doc.triangle(x, y - r * 1.2, x - r * 1.1, y + r * 0.8, x + r * 1.1, y + r * 0.8, "FD"); else if (m === "losango") doc.lines([[r * 1.2, r * 1.2], [-r * 1.2, r * 1.2], [-r * 1.2, -r * 1.2]], x, y - r * 1.2, [1, 1], "FD", true); else doc.circle(x, y, r, "FD");
}
const PY = [0.2, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000, 10000, 50000];
const PX = { teste: [5, 15, 30, 60, 120, 240, 300, 600, 1200], relogio: [1, 2, 5, 10, 15, 30, 60, 120, 180, 240], data: [1, 2, 5, 7, 14, 30, 60, 90, 180, 365] };
const dataDe = (n: number) => { const d = new Date(Math.floor(n + 1e-6) * 864e5).toISOString(); return `${d.slice(8, 10)}/${d.slice(5, 7)}`; };
const NOME_X = { teste: (t: number) => (!t ? "0" : t < 60 ? `${t}${NB}s` : `${num(t / 60, t % 60 ? 1 : 0)}${NB}min`), relogio: hhmm, data: dataDe };
const ticks = (de: number, ate: number, passo: number) => { const v: number[] = []; for (let t = Math.ceil(de / passo - 1e-9) * passo; t <= ate + 1e-9; t += passo) v.push(Math.round(t * 1e4) / 1e4 + 0); return v; };

export const alturaGrafico = (g: Grafico) => (g.baixo ? 42 : 66) + 12;
/** Titulo, legenda e grafico. Ocupa exatamente `alturaGrafico`. */
export function grafico({ doc, texto, largura }: Pena, g: Grafico, tab: Tabela, x: number, y: number, w: number) {
  texto(g.titulo, x, y + 3.4, { tam: 9, forte: true });
  let lx = x + w; const itens = [...g.series].reverse(); // a legenda se alinha a direita, na ordem das series
  const topoL = largura(g.titulo, 9, true) + itens.reduce((s, c) => s + largura(c.nome, 8) + 14, 0) > w ? 7 : 3.4;
  for (const c of itens) { const e = ESTILO[c.traco]; lx -= largura(c.nome, 8); texto(c.nome, lx, y + topoL, { tam: 8 }); lx -= 10; doc.setDrawColor(...e.cor).setLineWidth(e.largura + 0.1).setLineDashPattern(e.traco, 0).line(lx, y + topoL - 1.1, lx + 8.5, y + topoL - 1.1); marca(doc, e.marca, lx + 4.25, y + topoL - 1.1, 0.8, e.cor); lx -= 4; }
  const x0 = x + 13, x1 = x + w - 2, y0 = y + (topoL > 4 ? 12 : 9) + (g.fases?.length || g.marcas?.length ? 2.5 : 0), y1 = y + alturaGrafico(g) - 7, alt = g.y[1] - g.y[0];
  const X = (t: number) => x0 + ((t - g.x[0]) / Math.max(1e-9, g.x[1] - g.x[0])) * (x1 - x0), Y = (v: number) => y1 - ((v - g.y[0]) / alt) * (y1 - y0);
  g.fases?.forEach((f, i) => { const a = X(f.de), b = X(f.ate); if (i % 2) doc.setFillColor(...FAIXA).rect(a, y0, b - a, y1 - y0, "F"); const nome = `${i + 1} ${f.nome}`, cabe = largura(nome, 6.5) < b - a; if (b - a > 1.6) texto(cabe ? nome : String(i + 1), (a + b) / 2, y0 - 1.2, { tam: 6.5, cor: FRACA, lado: "center" }); });
  const ty = ticks(g.y[0], g.y[1], PY.find(p => alt / p <= 5) ?? alt), casas = ty.some(v => !Number.isInteger(v)) ? 1 : 0;
  for (const v of ty) { doc.setDrawColor(...FIO).setLineWidth(0.12).setLineDashPattern([], 0).line(x0, Y(v), x1, Y(v)); texto(`${num(v, casas)}${g.unidade === "%" ? "" : NB}${g.unidade}`, x0 - 1.5, Y(v) + 0.9, { tam: 7, cor: FRACA, lado: "right" }); }
  const vao = g.x[1] - g.x[0], px = PX[g.eixo].find(p => vao / p <= 8) ?? Math.ceil(vao / 8); doc.setDrawColor(...FRACA).setLineWidth(0.2).line(x0, y1, x1, y1);
  for (const t of ticks(g.x[0], g.x[1], px)) { doc.setDrawColor(...FRACA).setLineWidth(0.2).line(X(t), y1, X(t), y1 + 0.9); texto(NOME_X[g.eixo](t), X(t), y1 + 3.8, { tam: 7, cor: FRACA, lado: "center" }); }
  for (const l of g.limites ?? []) if (l.y >= g.y[0] && l.y <= g.y[1]) doc.setDrawColor(...TINTA).setLineWidth(0.25).setLineDashPattern([1.6, 1.1], 0).line(x0, Y(l.y), x1, Y(l.y));
  // o nome do limite vai para o canto onde nao cobre nenhuma leitura; sem canto livre, fica por baixo das linhas
  const pontos = g.series.flatMap(c => { const k = tab.colunas.findIndex(o => o.chave === c.coluna); return tab.linhas.flatMap((l, i) => (typeof l[k] === "number" ? [[X(g.t[i]), Y(l[k] as number)]] : [])); });
  for (const l of g.limites ?? []) if (l.y >= g.y[0] && l.y <= g.y[1]) {
    const s = `${l.nome}: ${curto(l.y)}${NB}${g.unidade}`, lw = largura(s, 7, true), ly = Y(l.y) + ((g.limites ?? []).some(o => o.y > l.y && Y(l.y) - Y(o.y) < 5) || Y(l.y) - y0 < 3 ? 3 : -0.9);
    const vagas = [0, 0.25, 0.5, 0.75, 1].map(f => x0 + 1 + f * (x1 - x0 - lw - 2)), lx = vagas.find(a => !pontos.some(([px, py]) => px > a - 2 && px < a + lw + 2 && py > ly - 4 && py < ly + 2) && !(g.marcas ?? []).some(m => X(m.t) > a - 1 && X(m.t) < a + lw + 1)) ?? vagas[0]; fundo(doc, lx, ly, lw); texto(s, lx, ly, { tam: 7, forte: true });
  }
  for (const c of g.series) curva(doc, c, g, tab, X, Y);
  for (const m of g.marcas ?? []) { doc.setDrawColor(...TINTA).setLineWidth(0.3).setLineDashPattern([], 0).line(X(m.t), y0, X(m.t), y1); texto(m.nome, X(m.t), y0 - 1.2, { tam: 7, forte: true, lado: "center" }); }
  if (g.pico && g.pico.v <= g.y[1]) { const { t, v, nome } = g.pico, dir = X(t) > (x0 + x1) / 2; doc.setDrawColor(...TINTA).setFillColor(255, 255, 255).setLineWidth(0.4).setLineDashPattern([], 0).circle(X(t), Y(v), 1, "FD"); const lw = largura(nome, 7.5, true), tx = dir ? X(t) - 2 - lw : X(t) + 2; fundo(doc, tx, Y(v) + 1, lw); texto(nome, tx, Y(v) + 1, { tam: 7.5, forte: true }); }
}
const fundo = (doc: jsPDF, x: number, y: number, w: number) => doc.setFillColor(255, 255, 255).rect(x - 0.4, y - 2.4, w + 0.8, 3.1, "F");
function curva(doc: jsPDF, c: Curva, g: Grafico, tab: Tabela, X: (t: number) => number, Y: (v: number) => number) {
  const e = ESTILO[c.traco], k = tab.colunas.findIndex(o => o.chave === c.coluna), pedacos: { x: number; y: number; i: number }[][] = []; let u: { x: number; y: number; i: number }[] | null = null, ta = -Infinity;
  tab.linhas.forEach((l, i) => { const v = l[k], t = g.t[i]; if (typeof v !== "number") { u = null; return; } if (!u || (g.quebra != null && t - ta > g.quebra)) pedacos.push((u = [])); u.push({ x: X(t), y: Y(Math.min(g.y[1], Math.max(g.y[0], v))), i }); ta = t; });
  doc.setLineJoin("round").setLineCap("butt");
  for (const p of pedacos) if (p.length > 1) doc.setDrawColor(...e.cor).setLineWidth(e.largura).setLineDashPattern(e.traco, 0).lines(p.slice(1).map((q, n) => [q.x - p[n].x, q.y - p[n].y]), p[0].x, p[0].y, [1, 1], "S");
  // com muitos pontos, uma marca de vez em quando basta para reconhecer a linha sem cor
  const todos = pedacos.flat(), dias = g.pontos && todos.length <= 45, passo = 26, fora = { cpu: 0, gpu: 9, ssd: 18, ar: 5, neutro: 0, antes: 13 }[c.traco]; let prox = (todos[0]?.x ?? 0) + (g.pontos ? 0 : 3 + fora);
  for (const p of pedacos) for (const q of p) if (dias || p.length === 1 || q.x >= prox) { marca(doc, e.marca, q.x, q.y, dias ? 0.95 : 0.8, e.cor, !!g.vazados?.[q.i]); if (q.x >= prox) prox = q.x + passo; }
}

export const alturaHalteres = (l: Haltere[]) => 13 + l.length * 5 + new Set(l.map(i => i.grupo)).size * 5;
/** Antes e depois de cada sensor numa escala unica, com o limite e o esperado so pelo ar de fora. */
export function halteres(p: Pena, l: Haltere[], x: number, y: number, w: number) {
  const { doc, texto } = p, v = l.flatMap(i => [i.antes, i.depois, ...(i.esperado == null ? [] : [i.esperado])]), de = Math.floor((Math.min(...v) - 2) / 10) * 10, ate = Math.max(95, Math.ceil(Math.max(...v) + 1)), x0 = x + 14, x1 = x + w - 4, X = (t: number) => x0 + ((t - de) / (ate - de)) * (x1 - x0), y1 = y + alturaHalteres(l);
  const L: [string, (cx: number, cy: number) => void][] = [["antes", (a, b) => marca(doc, "bola", a, b, 1.1, TINTA, true)], ["depois", (a, b) => marca(doc, "bola", a, b, 1.1, TINTA)], ...(l.some(i => i.esperado != null) ? [["esperado só pelo ar de fora", (a, b) => doc.setDrawColor(...FRACA).setLineWidth(0.3).setLineDashPattern([0.5, 0.4], 0).line(a, b - 1.6, a, b + 1.6)] as [string, (a: number, b: number) => void]] : []), ["limite", (a, b) => doc.setDrawColor(...TINTA).setLineWidth(0.6).setLineDashPattern([], 0).line(a, b - 1.6, a, b + 1.6)]];
  let lx = x0; for (const [nome, d] of L) { d(lx + 1, y + 2.4); texto(nome, lx + 3.4, y + 3.4, { tam: 8 }); lx += p.largura(nome, 8) + 9; }
  for (const t of ticks(de, ate, ate - de > 50 ? 20 : 10)) { doc.setDrawColor(...FIO).setLineWidth(0.12).setLineDashPattern([], 0).line(X(t), y + 9, X(t), y1 - 1); texto(`${t}${NB}°C`, X(t), y + 7.8, { tam: 7, cor: FRACA, lado: "center" }); }
  let cy = y + 10, g = ""; for (const i of l) {
    if (i.grupo !== g) { g = i.grupo; cy += 5; fundo(doc, x, cy - 1.2, p.largura(g, 8, true)); texto(g, x, cy - 1.2, { tam: 8, forte: true }); }
    const m = cy + 2.5, cor = ESTILO[i.traco].cor; cy += 5; texto(i.nome, x, m + 1, { tam: 8 }); doc.setDrawColor(...cor).setLineWidth(0.7).setLineDashPattern([], 0).line(X(i.antes), m, X(i.depois), m);
    if (i.esperado != null) L[2][1](X(i.esperado), m); L.at(-1)![1](X(i.limite), m); marca(doc, "bola", X(i.antes), m, 1.2, cor, true); marca(doc, "bola", X(i.depois), m, 1.2, cor);
  }
}
