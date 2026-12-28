import type { Clima, Leitura, Limites, Rodada } from "./tipos";
export type * from "./tipos";
export type Lista = { /** null = nenhum local configurado: sem ar de fora. */ local: { cidade: string } | null; limites: Limites; fases: [string, number][]; climaAgora: Clima | null; rodadas: Rodada[] };
export type Detalhe = { resumo: Rodada; leituras: Leitura[]; eventos: { hora: string; texto: string }[]; final: string; idade: number };
/** ?demo=1 na URL troca TODA a tela para a semana simulada; o painel precisa avisar isso de forma permanente. */
export const DEMO = new URLSearchParams(location.search).get("demo") === "1";
export const api = (url: string) => DEMO ? url + (url.includes("?") ? "&" : "?") + "demo=1" : url;
