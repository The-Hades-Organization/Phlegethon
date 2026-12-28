// PDF A4 com texto selecionavel e graficos em vetor. Este arquivo, o jsPDF e a fonte so sao baixados quando alguem pede um PDF.
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import { curto, num } from "../texto";
import { alturaGrafico, alturaHalteres, corDe, FAIXA, FIO, FRACA, grafico, halteres, icone, type Pena, TINTA } from "./desenho";
import { escrita, instante, type Maximo, type Relatorio, type Tabela, tabelas } from "./modelo";

export type Fontes = { regular: string; negrito: string };
const M = 14, L = 210, A = 297, W = L - 2 * M, PE = A - 15, TOPO = 23;

const respiro = () => new Promise(r => setTimeout(r));
/** `fontes` sao os TTF em base64. Entre uma secao e outra devolve a vez ao navegador, para um periodo longo nao travar a tela. */
export async function gerarPdf(r: Relatorio, fontes: Fontes): Promise<Blob> {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true, putOnlyUsedFonts: true });
  doc.addFileToVFS("r.ttf", fontes.regular); doc.addFont("r.ttf", "Geist", "normal"); doc.addFileToVFS("b.ttf", fontes.negrito); doc.addFont("b.ttf", "Geist", "bold"); doc.setFont("Geist", "normal");
  const mapa = (doc.getFont() as unknown as { metadata: { cmap: { unicode: { codeMap: Record<number, number> } } } }).metadata.cmap.unicode.codeMap;
  /** A fonte cobre latim e cirilico; o que faltar vira "?" em vez de sumir. */
  const ok = (s: string) => [...s.normalize("NFC")].map(c => (c === "\n" || mapa[c.codePointAt(0)!] ? c : "?")).join("");
  const poe = (tam: number, forte?: boolean) => doc.setFont("Geist", forte ? "bold" : "normal").setFontSize(tam);
  const largura = (s: string, tam: number, forte?: boolean) => { poe(tam, forte); return doc.getTextWidth(ok(s)); };
  const texto: Pena["texto"] = (s, x, y, o = {}) => { poe(o.tam ?? 9, o.forte); doc.setTextColor(...(o.cor ?? TINTA)).text(ok(s), x, y, { align: o.lado ?? "left" }); };
  const pena: Pena = { doc, texto, largura }; let y = TOPO;
  const nova = () => { doc.addPage(); y = TOPO; }, cabe = (h: number) => { if (y + h > PE) nova(); };
  const linhasDe = (s: string, tam: number, w: number, forte?: boolean): string[] => { poe(tam, forte); return doc.splitTextToSize(ok(s), w); };
  const paragrafo = (s: string, o: { tam?: number; cor?: typeof TINTA; forte?: boolean; x?: number; depois?: number } = {}) => { const tam = o.tam ?? 9, x = o.x ?? M, h = tam * 0.49; for (const l of linhasDe(s, tam, L - M - x, o.forte)) { cabe(h); y += h; texto(l, x, y - h * 0.22, { ...o, tam }); } y += o.depois ?? 1; };

  if (r.simulado) { doc.setFillColor(...FAIXA).setDrawColor(...TINTA).setLineWidth(0.4).setLineDashPattern([], 0).rect(M, y, W, 9, "FD"); texto("DADOS SIMULADOS. Nada foi medido na sua máquina: as leituras, os usos e os testes foram inventados.", M + 3, y + 5.7, { tam: 9, forte: true }); y += 13; }
  if (r.conclusao.selo) { const w = largura(r.conclusao.selo, 9, true); doc.setDrawColor(...TINTA).setLineWidth(0.3).setLineDashPattern([], 0).roundedRect(M, y, w + 5, 5.6, 1.4, 1.4, "S"); texto(r.conclusao.selo, M + 2.5, y + 3.9, { tam: 9, forte: true }); y += 8; }
  paragrafo(r.conclusao.texto, { tam: 15, forte: true, depois: 2 }); for (const s of r.conclusao.apoio) paragrafo(s, { tam: 10, depois: 0.8 });
  y += 2; blocoFiltros(); if (r.maximas?.itens.length) blocoMaximas(r.maximas);
  const T = tabelas(r);
  for (const s of r.secoes) {
    if (s.soDados) continue; await respiro();
    const gs = s.graficos ?? [], primeiro = gs.length ? alturaGrafico(gs[0]) : s.halteres?.length ? Math.min(90, alturaHalteres(s.halteres)) : s.tabela ? 24 : 12;
    y += 4; cabe(9 + primeiro); y += 5; texto(s.titulo, M, y, { tam: 12, forte: true }); y += 2.5;
    for (const f of s.frases ?? []) { cabe(10); y += 0.6; doc.setFillColor(...TINTA).rect(M + 0.4, y + 1.6, 1.3, 1.3, "F"); paragrafo(f.texto, { tam: 9.5, x: M + 4.5, depois: 0.2 }); if (f.apoio) paragrafo(f.apoio, { tam: 8.5, cor: FRACA, x: M + 4.5, depois: 0.8 }); }
    if (s.halteres?.length) emPartes(s.halteres);
    for (const g of gs) { const t = T.find(t => t.id === g.tabela); if (!t) continue; cabe(alturaGrafico(g)); y += 1; grafico(pena, g.titulo === s.titulo ? { ...g, titulo: "" } : g, t, M, y, W); y += alturaGrafico(g) + 1; }
    if (s.tabela) quadro(s.tabela);
    const am = s.tabela?.amostra; for (const n of [...(s.notas ?? []), ...(am && am > 1 ? [`Mostra uma linha a cada ${am}. Todas estão no CSV e no JSON.`] : [])]) paragrafo(n, { tam: 8, cor: FRACA, depois: 0.4 });
  }
  y += 4; cabe(20); y += 5; texto("Como ler este relatório", M, y, { tam: 12, forte: true }); y += 2.5; for (const s of r.ressalvas) paragrafo(s, { tam: 8.5, depois: 0.8 });
  await respiro(); molduras(); doc.setProperties({ title: ok(`Phlegethon: ${r.nome}${r.simulado ? " (simulado)" : ""}`), subject: ok(r.conclusao.texto), creator: "Phlegethon" }); doc.setLanguage("pt-BR");
  return doc.output("blob");

  /** Uma comparacao longa segue na pagina seguinte, sem partir um grupo. */
  function emPartes(l: NonNullable<Relatorio["secoes"][number]["halteres"]>) {
    const grupos = [...new Set(l.map(i => i.grupo))].map(g => l.filter(i => i.grupo === g)); let vez: typeof l = [];
    const sai = () => { if (!vez.length) return; y += 1; halteres(pena, vez, M, y, W); y += alturaHalteres(vez) + 2; vez = []; };
    for (const g of grupos) { if (y + alturaHalteres([...vez, ...g]) > PE) { sai(); nova(); } vez.push(...g); } sai();
  }
  function blocoFiltros() {
    const linhas = [["Filtros", r.filtros.map(f => `${f.nome}: ${f.texto}`).join("  ·  ") || "Nenhum"], ["Origem", r.simulado ? "SIMULADO" : "Medido nesta máquina"], ["Gerado em", `${instante(r.gerado.slice(0, 19).replace("T", " "))} (${r.fuso}, UTC${r.gerado.slice(19)})`]];
    for (const [a, b] of linhas) { texto(a, M, y + 3.4, { tam: 8.5, cor: FRACA }); for (const l of linhasDe(b, 8.5, W - 22)) { texto(l, M + 22, y + 3.4, { tam: 8.5 }); y += 4.4; } } y += 2;
  }
  function blocoMaximas(m: NonNullable<Relatorio["maximas"]>) {
    cabe(36); y += 7; texto(m.titulo, M, y, { tam: 12, forte: true }); y += 3; const n = Math.max(3, m.itens.length), vao = 5, w = (W - vao * (n - 1)) / n;
    const alt = Math.max(...m.itens.map(i => linhasDe(sub(i), 7.5, w).length)); m.itens.forEach((i, k) => {
      const x = M + k * (w + vao), passou = i.valor != null && i.limite != null && /^(passou|chegou)/.test(i.texto);
      texto(i.nome, x, y + 3.5, { tam: 9 }); texto(i.valor == null ? "sem leitura" : `${num(i.valor, i.casas)} ${i.unidade}`, x, y + 10.5, { tam: i.valor == null ? 10 : 15, forte: true });
      if (i.limite != null) { doc.setLineDashPattern([], 0).setDrawColor(...FRACA).setLineWidth(0.2).setFillColor(255, 255, 255).rect(x, y + 12.5, w, 2.2, "FD"); if (i.valor != null) doc.setFillColor(...(passou ? TINTA : corDe(i.traco))).rect(x, y + 12.5, w * Math.min(1, i.valor / i.limite), 2.2, "F"); }
      linhasDe(sub(i), 7.5, w).forEach((l, j) => texto(l, x, y + 18 + j * 3.5, { tam: 7.5, forte: passou }));
    }); y += 18 + alt * 3.5;
  }
  function sub(i: Maximo) { return [i.texto || (i.limite != null ? `limite de ${curto(i.limite)} ${i.unidade}` : ""), i.quando].filter(Boolean).join(" · ") || " "; }
  function quadro(t: Tabela) {
    const C = t.colunas.map((c, i) => ({ c, i })).filter(x => x.c.so !== "dados"), n = t.amostra ?? 1, numero = (k: string) => k === "numero" || k === "minutos" || k === "segundos";
    cabe(24); y += 1.5; autoTable(doc, {
      startY: y, margin: { left: M, right: M, top: TOPO, bottom: A - PE }, theme: "plain", showHead: "everyPage", rowPageBreak: "avoid",
      head: [C.map(({ c }) => ok(c.unidade && c.tipo === "numero" ? `${c.nome}, ${c.unidade}` : c.nome))], body: t.linhas.filter((_, i) => i % n === 0).map(l => C.map(({ c, i }) => ok(escrita(c, l[i])))),
      styles: { font: "Geist", fontSize: C.length > 8 ? 7.5 : 8.5, textColor: TINTA, cellPadding: { vertical: 1.1, horizontal: 1.2 }, lineColor: FIO, lineWidth: { bottom: 0.12 }, overflow: "linebreak", valign: "middle" },
      headStyles: { fontStyle: "bold", fillColor: FAIXA, lineColor: TINTA, lineWidth: { bottom: 0.3 }, valign: "bottom" }, columnStyles: Object.fromEntries(C.map(({ c }, k) => [k, { halign: numero(c.tipo) ? "right" : "left" }])),
      didParseCell: d => { if (d.section === "head" && numero(C[d.column.index].c.tipo)) d.cell.styles.halign = "right"; },
    }); y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 2;
  }
  function molduras() {
    const n = doc.getNumberOfPages(), quando = instante(r.gerado.slice(0, 16).replace("T", " "));
    for (let i = 1; i <= n; i++) {
      doc.setPage(i); icone(doc, M, 8, 8); texto("Phlegethon", M + 10.5, 13.6, { tam: 12, forte: true }); texto(r.nome, L - M, 13.4, { tam: 9, lado: "right" });
      if (r.simulado) texto("SIMULADO", L / 2, 13.5, { tam: 10, forte: true, lado: "center" });
      doc.setDrawColor(...FIO).setLineWidth(0.2).setLineDashPattern([], 0).line(M, 18.5, L - M, 18.5).line(M, A - 12, L - M, A - 12);
      texto(`Gerado em ${quando}${r.simulado ? " · dados simulados" : ""}`, M, A - 7.5, { tam: 8, cor: FRACA }); texto(`Página ${i} de ${n}`, L - M, A - 7.5, { tam: 8, cor: FRACA, lado: "right" });
    }
  }
}
