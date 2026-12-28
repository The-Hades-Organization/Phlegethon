import { useEffect, useState } from "react";
import type { Clima, Leitura, Rodada } from "./tipos";
export type * from "./tipos";
export type Lista = { /** null = nenhum local configurado: sem ar de fora. */ local: { cidade: string } | null; fases: [string, number][]; climaAgora: Clima | null; rodadas: Rodada[] };
export type Detalhe = { resumo: Rodada; leituras: Leitura[]; eventos: { hora: string; texto: string }[]; final: string; idade: number };
/** ?demo=1 na URL troca TODA a tela para a semana simulada; o painel precisa avisar isso de forma permanente. */
export const DEMO = new URLSearchParams(location.search).get("demo") === "1";
export const api = (url: string) => DEMO ? url + (url.includes("?") ? "&" : "?") + "demo=1" : url;
/** GET com estado de carregando/erro. `cada` em ms repete a leitura. url null = nao busca. */
export function useApi<T>(url: string | null, cada?: number) {
  const [s, set] = useState<{ dados?: T; erro?: string }>({});
  useEffect(() => { if (!url) return; let vivo = true, timer: ReturnType<typeof setTimeout>;
    const ler = async () => { try { const r = await fetch(api(url)); if (!r.ok) throw new Error(await r.text()); const dados = (await r.json()) as T; if (vivo) set({ dados }); } catch (e) { if (vivo) set(a => ({ ...a, erro: String(e) })); } if (vivo && cada) timer = setTimeout(ler, cada); };
    ler(); return () => { vivo = false; clearTimeout(timer); }; }, [url, cada]);
  return { ...s, carregando: !s.dados && !s.erro };
}
