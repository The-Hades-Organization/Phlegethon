// Estado do painel: tudo o que se escolhe mora na URL, e as leituras da API passam por um cache unico.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, DEMO } from "@/lib/api";

export type Vista = "dias" | "comparar" | "testes" | "agora";
export type Modo = "dia" | "uso" | "teste";
const PADRAO = { v: "dias", modo: "dia", p: "7", uso: "", s: "", fase: "", dia: "", com: "", para: "", r: "", tcom: "", tpara: "", rever: "" };
export type Estado = typeof PADRAO & { v: string };
const CHAVES = Object.keys(PADRAO) as (keyof Estado)[];
const VALIDOS: Partial<Record<keyof Estado, RegExp>> = { v: /^(dias|comparar|testes|agora)$/, modo: /^(dia|uso|teste)$/, p: /^(7|30|90|tudo|\d{4}-\d\d-\d\d\.\.\d{4}-\d\d-\d\d)$/, s: /^(cpu|gpu|ssd|ram)$/ };
const daUrl = (): Estado => { const q = new URLSearchParams(location.search), e = { ...PADRAO }; for (const k of CHAVES) { const x = q.get(k); if (x && (VALIDOS[k]?.test(x) ?? true)) e[k] = x; } return e; };
export function urlDe(e: Partial<Estado>, demo = DEMO) {
  const q = new URLSearchParams(); if (demo) q.set("demo", "1");
  for (const k of CHAVES) if (e[k] && e[k] !== PADRAO[k]) q.set(k, e[k]!);
  return location.pathname + (q.size ? `?${q}` : "");
}
/** `abrir` cria um passo no historico do navegador; `filtrar` so ajusta o atual. */
export function useEstado() {
  const [e, set] = useState(daUrl);
  useEffect(() => { const f = () => set(daUrl()); addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  const muda = useCallback((m: Partial<Estado>, novo: boolean) => { const x = { ...daUrl(), ...m }; history[novo ? "pushState" : "replaceState"](null, "", urlDe(x)); set(x); if (novo) scrollTo({ top: 0 }); }, []);
  return useMemo(() => ({ e, abrir: (m: Partial<Estado>) => muda(m, true), filtrar: (m: Partial<Estado>) => muda(m, false) }), [e, muda]);
}
export type Navega = ReturnType<typeof useEstado>;
export const Ctx = createContext<Navega>(null!);
export const useNav = () => useContext(Ctx);
/** Para onde a navegacao foi: 1 = a pagina nova vem da direita, -1 = da esquerda, 0 = primeira carga. */
export const Sentido = createContext(0);
const ORDEM: Vista[] = ["dias", "comparar", "testes", "agora"];
/** Abas na ordem da barra; em Testes, abrir um teste avanca e voltar recua. Dentro de Dias vale 0: dias.tsx anima a propria troca. */
export function useSentido(e: Estado) {
  const onde = `${e.v}|${e.dia}|${e.r}|${e.rever}`, pos = ORDEM.indexOf(e.v as Vista) * 10 + (e.r ? 1 : 0) + (e.r && e.rever ? 1 : 0);
  const [a, set] = useState({ onde, pos, r: e.r, s: 0 }); if (a.onde === onde) return a.s;
  const s = Math.sign(pos - a.pos) || (e.r === a.r ? 0 : e.r > a.r ? 1 : -1); set({ onde, pos, r: e.r, s }); return s;
}

const guardado = new Map<string, unknown>(), lido = new Map<string, number>();
/** Hoje ainda cresce: fora da simulacao, uma comparacao vale por 2 min. */
const vencido = (u: string) => !guardado.has(u) || (!DEMO && Date.now() - (lido.get(u) ?? 0) > 120e3);
async function pega<T>(url: string): Promise<T> { const r = await fetch(api(url)); if (!r.ok) throw Object.assign(new Error((await r.text()).slice(0, 200) || `erro ${r.status}`), { status: r.status }); const d = (await r.json()) as T; guardado.set(url, d); lido.set(url, Date.now()); return d; }
/** GET da url atual. Com `cada`, repete enquanto a aba do navegador esta visivel. Nunca devolve dado de outra url. */
export function usePedido<T>(url: string | null, cada?: number) {
  const [s, set] = useState<{ url: string | null; dados?: T; erro?: string }>({ url: null }), [vez, setVez] = useState(0);
  useEffect(() => {
    if (!url) return; let vivo = true, t: ReturnType<typeof setTimeout>;
    const ler = async () => {
      if (!document.hidden || !guardado.has(url)) try { const dados = await pega<T>(url); if (vivo) set({ url, dados }); } catch (x) { if (vivo) set(a => ({ url, dados: a.url === url ? a.dados : undefined, erro: x instanceof Error ? x.message : String(x) })); }
      if (vivo && cada) t = setTimeout(ler, cada);
    };
    ler(); return () => { vivo = false; clearTimeout(t); };
  }, [url, cada, vez]);
  const meu = url != null && s.url === url, dados = (meu ? s.dados : undefined) ?? (url ? (guardado.get(url) as T | undefined) : undefined), erro = meu ? s.erro : undefined;
  return { dados, erro, carregando: !!url && !dados && !erro, denovo: () => setVez(v => v + 1) };
}
/** Varias urls de uma vez, em fila de 3, para nao disputar CPU com o que esta rodando. */
export function usePedidos<T>(urls: string[]) {
  const [, refaz] = useState(0), chave = urls.join("|");
  useEffect(() => {
    let vivo = true; const fila = [...new Set(chave ? chave.split("|") : [])].filter(vencido);
    const anda = async () => { for (let u; vivo && (u = fila.shift()); ) { const x = u; await pega(x).catch(() => { if (!guardado.has(x)) { guardado.set(x, null); lido.set(x, Date.now()); } }); if (vivo) refaz(n => n + 1); } };
    for (let i = 0; i < 3; i++) anda();
    return () => { vivo = false; };
  }, [chave]);
  /** undefined = carregando; null = falhou. */
  return (u: string) => guardado.get(u) as T | null | undefined;
}
export function useMidia(q: string) {
  const [v, set] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q), f = () => set(m.matches); f(); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, [q]);
  return v;
}
const temFoco = () => !document.hidden && document.hasFocus();
/** Falso com a aba oculta ou a janela sem foco (um jogo na frente): nada decorativo se move. */
export function useAtento() {
  const [v, set] = useState(temFoco);
  useEffect(() => { const f = () => set(temFoco()); f(); addEventListener("focus", f); addEventListener("blur", f); document.addEventListener("visibilitychange", f); return () => { removeEventListener("focus", f); removeEventListener("blur", f); document.removeEventListener("visibilitychange", f); }; }, []);
  return v;
}
