import { limpo, type Relatorio, type Tabela, VERSAO } from "./modelo";

const tabela = (t: Tabela) => {
  const C = t.colunas.map((c, i) => ({ c, i })).filter(x => x.c.so !== "pdf");
  return { id: t.id, nome: t.nome, colunas: C.map(({ c }) => ({ chave: c.chave, nome: c.nome, tipo: c.tipo, unidade: c.unidade ?? null })), linhas: t.linhas.map(l => Object.fromEntries(C.map(({ c, i }) => [c.chave, l[i] ?? null]))) };
};
/** O relatorio inteiro: valores crus, null sem leitura, veredito pelo codigo da API. */
export function objeto(r: Relatorio) {
  return {
    esquema: "phlegethon.relatorio", versao: VERSAO, relatorio: r.aba, nome: r.nome, origem: r.simulado ? "simulado" : "medido", gerado_em: r.gerado, fuso: r.fuso, periodo: r.periodo,
    filtros: r.filtros, conclusao: { texto: r.conclusao.texto, selo: r.conclusao.selo ?? null, apoio: r.conclusao.apoio }, limites: r.limites,
    maximas: r.maximas?.itens.map(m => ({ chave: m.chave, nome: m.nome, valor: m.valor, unidade: m.unidade, limite: m.limite, situacao: m.texto || null, quando: m.quando ?? null })) ?? [],
    tabela_principal: r.principal,
    secoes: r.secoes.map(s => ({ titulo: s.titulo, frases: s.frases ?? [], notas: s.notas ?? [], tabela: s.tabela ? tabela(s.tabela) : null, graficos: (s.graficos ?? []).map(g => ({ titulo: g.titulo, unidade: g.unidade, tabela: g.tabela, colunas: g.series.map(x => x.coluna) })) })),
    ressalvas: r.ressalvas,
  };
}
export const paraJson = (r: Relatorio) => `${JSON.stringify(objeto(r), (_, v) => (typeof v === "string" ? limpo(v) : v), 2)}\n`;
