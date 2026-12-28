// Pecas que os relatorios de todas as abas dividem. Conclusoes, limites e eixos vem de regras, texto e pecas: aqui nada e julgado de novo.
import type { Dia, Veredito } from "@/lib/api";
import type { Estado } from "../estado";
import { diaNum, dominio, eixoW, limitesDe, limiteW } from "../pecas";
import { type Frase as FraseTela, type Medida, valores } from "../regras";
import { curto, ddmmaaaa, fase, FONTE_AR, graus, LIMITE, LIMITE_GPU_W, NB, NOME, nomeUso, num, type Sensor, SENSORES } from "../texto";
import type { Celula, Coluna, Curva, Filtro, Frase, Grafico, Haltere, Maximo, Relatorio, Secao, Tabela, Tipo } from "./modelo";

export type PicoTela = { v: number | null; quando?: string };
export type Picos = Record<Sensor, PicoTela>;

/* ---------- colunas ---------- */
type Mais = Partial<Omit<Coluna, "chave" | "nome" | "tipo">>;
export const col = (chave: string, nome: string, tipo: Tipo = "texto", mais: Mais = {}): Coluna => ({ chave, nome, tipo, vazio: tipo === "texto" ? "" : undefined, ...mais });
export const temp = (s: Sensor, nome = NOME[s], chave: string = s, mais: Mais = {}) => col(chave, nome, "numero", { unidade: "°C", casas: 1, ...mais });
export const arFora = (chave = "ar_fora", mais: Mais = {}) => col(chave, "Ar de fora", "numero", { unidade: "°C", casas: 1, vazio: "sem dado", ...mais });

/* ---------- filtros ---------- */
const PERIODOS: Record<string, string> = { 7: "Últimos 7 dias", 30: "Últimos 30 dias", 90: "Últimos 90 dias", tudo: "Todo o período" };
const SENSOR: Record<string, string> = { cpu: "CPU", gpu: "GPU", ssd: "SSD", ram: "Memória" };
export const entre = (de: string, ate: string) => (de === ate ? ddmmaaaa(de) : `${ddmmaaaa(de)} a ${ddmmaaaa(ate)}`);
/** Os campos da barra desta tela, os do padrao inclusive: o arquivo diz o que mostra e o que nao foi filtrado. */
export const filtro = {
  periodo: (e: Estado, de: string, ate: string): Filtro => ({ chave: "periodo", nome: "Período", valor: `${de}..${ate}`, texto: PERIODOS[e.p] ? `${PERIODOS[e.p]} (${entre(de, ate)})` : entre(de, ate) }),
  uso: (e: Estado, auto?: string): Filtro => ({ chave: "uso", nome: "Uso", valor: e.uso || auto || null, texto: e.uso || auto ? nomeUso(e.uso || auto!) : "Todos" }),
  sensor: (e: Estado, memoria = false): Filtro => { const s = e.s === "ram" && !memoria ? "" : e.s; return { chave: "sensor", nome: "Sensor", valor: s || null, texto: s ? SENSOR[s] : "Todos" }; },
  fase: (e: Estado): Filtro => ({ chave: "fase", nome: "Fase do teste", valor: e.fase || null, texto: e.fase ? fase(e.fase).nome : "Todas" }),
  outro: (chave: string, nome: string, valor: string | null, texto: string): Filtro => ({ chave, nome, valor, texto }),
};

/* ---------- maximas contra os limites, com a mesma conta da tela ---------- */
export function maximos(titulo: string, picos: Picos, w: PicoTela, S: Sensor[], vivo = false): NonNullable<Relatorio["maximas"]> {
  const casas = SENSORES.some(s => picos[s].v != null && !Number.isInteger(picos[s].v)) ? 1 : 0;
  const um = (chave: string, nome: string, traco: Sensor, p: PicoTela, limite: number | null, unidade: string, c: number): Maximo => {
    const watt = unidade === "W", f = p.v == null || limite == null ? null : limite - (watt ? Math.round(p.v) : p.v), dif = f == null ? "" : `${num(Math.abs(f), c)}${NB}${unidade}`, l = limite == null ? "" : curto(limite);
    return { chave, nome, valor: p.v, unidade, limite, quando: p.quando, casas: c, traco, texto: f == null ? "" : f > 0 ? `${vivo ? "faltam" : "faltaram"} ${dif} para o limite de ${l}` : f === 0 ? `chegou ao limite de ${l}${NB}${unidade}` : `passou ${dif} do limite de ${l}` };
  };
  return { titulo, itens: [...S.map(s => um(`maxima_${s}`, NOME[s], s, picos[s], LIMITE[s], "°C", casas)), ...(S.includes("gpu") ? [um("maxima_gpu_w", "Consumo da GPU", "gpu", w, LIMITE_GPU_W, "W", 0)] : [])] };
}
export const limites = (S: Sensor[]) => [...S.map(s => ({ sensor: s as string, valor: LIMITE[s], unidade: "°C" })), ...(S.includes("gpu") && LIMITE_GPU_W != null ? [{ sensor: "gpu", valor: LIMITE_GPU_W, unidade: "W" }] : [])];

/* ---------- frases e ressalvas ---------- */
export const frases = (l: FraseTela[]): Frase[] => l.map(f => ({ texto: f.texto, apoio: f.apoio }));
export const aberto = (l: FraseTela[]): Secao[] => (l.length ? [{ titulo: "O que ainda não dá para afirmar", frases: frases(l) }] : []);
export const RESSALVA = {
  ar: `O ar de fora é ${FONTE_AR}, não é a temperatura do quarto.`,
  comparar: "Medido é a diferença entre as leituras. Descontado é essa diferença menos a mudança do ar de fora, e é uma estimativa. Provável: a mudança só aparece no descontado. Só conta como mudança a partir de 2 °C.",
  semFim: "Quando as leituras acabam de repente, a máquina travou ou perdeu energia. O registro não mostra a causa.",
  vazio: "“Sem leitura” quer dizer que o sensor não respondeu. Não é zero.",
};

/* ---------- comparacao ---------- */
export const COLUNAS_COMPARA: Coluna[] = [col("sensor", "Sensor"), col("antes", "Antes", "numero", { unidade: "°C" }), col("depois", "Depois", "numero", { unidade: "°C" }), col("medido", "Medido", "numero", { unidade: "°C", sinal: true }),
  col("descontado", "Descontado", "numero", { unidade: "°C", sinal: true, vazio: "sem dado" }), col("ar_mudou", "Ar de fora mudou", "numero", { unidade: "°C", sinal: true, vazio: "sem dado", so: "dados" }), col("veredito", "Conclusão", "veredito")];
/** Quanto o ar de fora mudou do antes para o depois: a parte que o descontado tira. */
export const arMudou = (i: Medida) => (i.ajustado == null ? null : Math.round((i.bruto - i.ajustado) * 10) / 10);
/** A mesma informacao em frase, para o papel. */
export const fraseAr = (x: number | null) => (x == null ? "Sem dado do ar de fora: vale só a diferença medida." : x === 0 ? "Ar de fora igual nos dois lados (estimado)." : `Ar de fora ${graus(Math.abs(x))} mais ${x > 0 ? "quente" : "frio"} no Depois (estimado, não é o quarto).`);
export const linhaCompara = (i: Medida): Celula[] => [NOME[i.sensor], i.antes, i.depois, i.bruto, i.ajustado, arMudou(i), i.veredito satisfies Veredito];
export const haltere = (i: Medida, grupo: string): Haltere => ({ grupo, nome: NOME[i.sensor], traco: i.sensor, antes: i.antes, depois: i.depois, esperado: i.ajustado == null ? null : i.antes + (i.bruto - i.ajustado), limite: LIMITE[i.sensor] });

/* ---------- graficos ---------- */
export const termicas = (S: Sensor[]): Curva[] => S.map(s => ({ coluna: s, nome: NOME[s], traco: s }));
export const AR: Curva = { coluna: "ar_fora", nome: "Ar de fora", traco: "ar" };
export const lerColuna = (t: Tabela, chave: string) => { const i = t.colunas.findIndex(c => c.chave === chave); return t.linhas.map(l => l[i] as number | null); };
export { dominio, eixoW, limitesDe, limiteW };
/** Media de um uso em cada dia do periodo: a mesma serie do grafico "ao longo dos dias". */
export function serieUso({ dias, de, ate, uso, S, titulo, jogo, marcas }: { dias: Dia[]; de: string; ate: string; uso: string; S: Sensor[]; titulo: string; jogo: boolean; marcas?: Grafico["marcas"] }): Secao {
  const L = dias.filter(d => d.data >= de && d.data <= ate).flatMap(d => { const v = valores(d, uso); return v && S.some(s => v[s] != null) ? [{ d, v }] : []; });
  const tabela: Tabela = { id: "uso_por_dia", nome: titulo, colunas: [col("dia", "Dia", "data"), ...S.map(s => temp(s)), arFora(), col("minutos", "Tempo medido", "minutos", { unidade: "min" })], linhas: L.map(({ d, v }) => [d.data, ...S.map(s => v[s]), v.ar, v.minutos]) };
  const notas = [`Média de cada dia neste uso${jogo ? ", só nos minutos jogando" : ""}.`]; if (!L.length) return { titulo, frases: [{ texto: "Nenhum dia do período tem 5 minutos medidos deste uso." }] };
  const g: Grafico = { titulo, unidade: "°C", eixo: "data", tabela: tabela.id, t: L.map(x => diaNum(x.d.data)), x: [diaNum(de) - 0.35, diaNum(ate) + 0.35], y: dominio(L.flatMap(({ v }) => [v.ar, ...S.map(s => v[s])])), series: [AR, ...termicas(S)], limites: limitesDe(S), quebra: 1.5, pontos: true, marcas };
  return { titulo, tabela, notas, graficos: L.length > 1 ? [g] : [] };
}
