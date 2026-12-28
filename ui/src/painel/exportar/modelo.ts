// O relatorio que os tres formatos leem. PDF, JSON e CSV saem deste objeto, entao os numeros batem entre si.
import { DEMO, type Veredito } from "@/lib/api";
import { ddmmaaaa, diaCurto, duracao, NB, num, ROTULO, sinal, tempo } from "../texto";

export const VERSAO = 1;
/** data: AAAA-MM-DD. instante: AAAA-MM-DD HH:MM:SS, no fuso da maquina. hora: HH:MM. */
export type Tipo = "texto" | "numero" | "minutos" | "segundos" | "data" | "instante" | "hora" | "veredito";
/** null = sem leitura. Nunca vira 0. */
export type Celula = string | number | null;
export type Coluna = {
  chave: string; nome: string; tipo: Tipo; unidade?: string;
  /** Casas decimais no PDF; JSON e CSV levam o valor cru. */
  casas?: number; sinal?: boolean;
  /** O que o PDF escreve quando nao ha valor. */
  vazio?: string;
  /** Sem isto a coluna vai aos tres formatos. */
  so?: "pdf" | "dados";
};
export type Tabela = { id: string; nome: string; colunas: Coluna[]; linhas: Celula[][]; /** O PDF mostra uma linha a cada N, como a tela; JSON e CSV levam todas. */ amostra?: number };
export type Traco = "cpu" | "gpu" | "ssd" | "ar" | "neutro" | "antes";
export type Curva = { coluna: string; nome: string; traco: Traco };
/** Le os valores da tabela `tabela`: `t` tem a posicao no eixo de cada linha dela. */
export type Grafico = {
  titulo: string; unidade: string; eixo: "relogio" | "teste" | "data"; tabela: string; t: number[]; x: [number, number]; y: [number, number]; series: Curva[];
  limites?: { y: number; nome: string }[]; fases?: { nome: string; de: number; ate: number }[]; marcas?: { t: number; nome: string }[]; pico?: { t: number; v: number; nome: string } | null;
  /** Distancia no eixo a partir da qual a linha se interrompe: nao houve medicao ali. */
  quebra?: number; pontos?: boolean; vazados?: boolean[]; baixo?: boolean;
};
export type Haltere = { grupo: string; nome: string; traco: Traco; antes: number; depois: number; esperado: number | null; limite: number };
export type Frase = { texto: string; apoio?: string };
export type Secao = { titulo: string; frases?: Frase[]; notas?: string[]; tabela?: Tabela; graficos?: Grafico[]; halteres?: Haltere[]; /** Vai ao JSON e fica fora do PDF. */ soDados?: boolean };
export type Filtro = { chave: string; nome: string; /** Como esta na tela; null = no padrao. */ valor: string | null; texto: string };
export type Maximo = { chave: string; nome: string; valor: number | null; unidade: string; limite: number | null; texto: string; quando?: string; casas: number; traco: Traco };
export type Aba = "dias" | "dia" | "comparar-dias" | "comparar-usos" | "comparar-testes" | "testes" | "teste" | "agora";
export type Relatorio = {
  aba: Aba; /** Parte do nome do arquivo: periodo ou id. */ alvo: string; nome: string; simulado: boolean;
  /** ISO 8601 com a diferenca para UTC. */ gerado: string; fuso: string;
  periodo: { de: string; ate: string } | null; conclusao: { texto: string; selo?: string; apoio: string[] };
  filtros: Filtro[]; limites: { sensor: string; valor: number; unidade: string }[]; maximas: { titulo: string; itens: Maximo[] } | null;
  secoes: Secao[]; /** id da tabela que o CSV leva. */ principal: string; ressalvas: string[];
};

const p2 = (n: number) => String(Math.trunc(n)).padStart(2, "0");
export function agoraIso(d = new Date()): { gerado: string; fuso: string } {
  const o = -d.getTimezoneOffset(), a = Math.abs(o);
  return { gerado: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}${o < 0 ? "-" : "+"}${p2(a / 60)}:${p2(a % 60)}`, fuso: Intl.DateTimeFormat().resolvedOptions().timeZone };
}
export const relatorio = (r: Omit<Relatorio, "simulado" | "gerado" | "fuso">): Relatorio => ({ ...r, simulado: DEMO, ...agoraIso() });

/** Troca o espaco que nao quebra pelo comum: planilhas e programas nao o esperam. */
export const limpo = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
/** Contas de unidade (kB para MB) deixam dizimas; seis casas nao mudam o que a tela arredonda. */
export const cru = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 1e6) / 1e6);
export const tabelas = (r: Relatorio) => r.secoes.flatMap(s => (s.tabela ? [s.tabela] : []));
export const principal = (r: Relatorio) => tabelas(r).find(t => t.id === r.principal) ?? tabelas(r)[0];
export const instante = (s: string) => `${ddmmaaaa(s)}${s.length > 10 ? ` ${s.slice(11)}` : ""}`;
/** Texto de uma celula no PDF, com o arredondamento da tela. */
export function escrita(c: Coluna, v: Celula | undefined): string {
  if (v == null || v === "") return c.vazio ?? "sem leitura";
  if (typeof v === "string") return c.tipo === "data" ? diaCurto(v) : c.tipo === "instante" ? instante(v) : c.tipo === "veredito" ? ROTULO[v as Veredito] : v;
  return c.tipo === "minutos" || c.tipo === "segundos" ? (c.tipo === "minutos" ? duracao(v) : tempo(v)).replaceAll(" ", NB) : c.sinal ? sinal(v) : num(v, c.casas ?? 1);
}
/** `phlegethon-<aba>-<periodo ou id>[-simulado].<ext>`, so com caracteres que todo sistema aceita. */
export function nomeArquivo(r: Relatorio, ext: string): string {
  const seguro = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "").slice(0, 80);
  return `${["phlegethon", r.aba, seguro(r.alvo), r.simulado && "simulado"].filter(Boolean).join("-")}.${ext}`;
}
