// Everything a person chooses lives in the URL, and every answer of the API goes through one cache.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, DEMO } from "@/lib/api";

export type View = "days" | "compare" | "tests" | "now";
export type Mode = "day" | "usage" | "test";
const DEFAULTS = {
  view: "days",
  mode: "day",
  period: "7",
  usage: "",
  sensor: "",
  phase: "",
  day: "",
  with: "",
  to: "",
  run: "",
  withRun: "",
  toRun: "",
  replay: "",
};
export type State = typeof DEFAULTS;
const KEYS = Object.keys(DEFAULTS) as (keyof State)[];
const VALID: Partial<Record<keyof State, RegExp>> = {
  view: /^(days|compare|tests|now)$/,
  mode: /^(day|usage|test)$/,
  period: /^(7|30|90|all|\d{4}-\d\d-\d\d\.\.\d{4}-\d\d-\d\d)$/,
  sensor: /^(cpu|gpu|ssd|ram)$/,
};
const fromUrl = (): State => {
  const q = new URLSearchParams(location.search);
  const state = { ...DEFAULTS };
  for (const key of KEYS) {
    const value = q.get(key);
    if (value && (VALID[key]?.test(value) ?? true)) state[key] = value;
  }
  return state;
};
export function urlOf(state: Partial<State>, demo = DEMO) {
  const q = new URLSearchParams();
  if (demo) q.set("demo", "1");
  for (const key of KEYS) if (state[key] && state[key] !== DEFAULTS[key]) q.set(key, state[key]);
  return location.pathname + (q.size ? `?${q}` : "");
}
/** `open` adds a step to the browser history; `filter` only adjusts the current one. */
export function useNavState() {
  const [state, set] = useState(fromUrl);
  useEffect(() => {
    const f = () => set(fromUrl());
    addEventListener("popstate", f);
    return () => removeEventListener("popstate", f);
  }, []);
  const change = useCallback((m: Partial<State>, push: boolean) => {
    const x = { ...fromUrl(), ...m };
    history[push ? "pushState" : "replaceState"](null, "", urlOf(x));
    set(x);
    if (push) scrollTo({ top: 0 });
  }, []);
  return useMemo(
    () => ({
      state,
      open: (m: Partial<State>) => change(m, true),
      filter: (m: Partial<State>) => change(m, false),
    }),
    [state, change],
  );
}
type Nav = ReturnType<typeof useNavState>;
export const NavContext = createContext<Nav>(null!);
export const useNav = () => useContext(NavContext);
/** Where the navigation went: 1 = the new page comes from the right, -1 = from the left, 0 = first load. */
export const Direction = createContext(0);
const ORDER: View[] = ["days", "compare", "tests", "now"];
/** Tabs in the order of the bar; opening a run moves forward. Inside Days it is 0: days.tsx animates its own swap. */
export function useDirection(state: State) {
  const where = `${state.view}|${state.day}|${state.run}|${state.replay}`;
  const pos =
    ORDER.indexOf(state.view as View) * 10 + (state.run ? 1 : 0) + (state.run && state.replay ? 1 : 0);
  const [last, set] = useState({ where, pos, run: state.run, direction: 0 });
  if (last.where === where) return last.direction;
  const direction = Math.sign(pos - last.pos) || (state.run === last.run ? 0 : state.run > last.run ? 1 : -1);
  set({ where, pos, run: state.run, direction });
  return direction;
}

const cache = new Map<string, unknown>();
const readAt = new Map<string, number>();
/** Today still grows: outside the simulation, a comparison is good for 2 min. */
const stale = (u: string) => !cache.has(u) || (!DEMO && Date.now() - (readAt.get(u) ?? 0) > 120e3);
function keep<T>(url: string, answer: T) {
  cache.set(url, answer);
  readAt.set(url, Date.now());
  return answer;
}
async function load<T>(url: string): Promise<T> {
  const r = await fetch(api(url));
  if (!r.ok) throw new Error((await r.text()).slice(0, 200) || `erro ${r.status}`);
  return keep(url, (await r.json()) as T);
}
/** GET of the current url, repeated `every` ms while the browser tab is visible. Never returns data of another url. */
export function useRequest<T>(url: string | null, every?: number) {
  const [s, set] = useState<{ url: string | null; data?: T; error?: string }>({ url: null });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    let t: ReturnType<typeof setTimeout>;
    const read = async () => {
      if (!document.hidden || !cache.has(url))
        try {
          const data = await load<T>(url);
          if (alive) set({ url, data });
        } catch (x) {
          if (alive)
            set(a => ({
              url,
              data: a.url === url ? a.data : undefined,
              error: x instanceof Error ? x.message : String(x),
            }));
        }
      if (alive && every) t = setTimeout(read, every);
    };
    read();
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [url, every, turn]);
  const mine = url != null && s.url === url;
  const data = (mine ? s.data : undefined) ?? (url ? (cache.get(url) as T | undefined) : undefined);
  const error = mine ? s.error : undefined;
  return { data, error, loading: !!url && !data && !error, retry: () => setTurn(v => v + 1) };
}
/** Many urls, 3 at a time, not to compete for the CPU with what is running. */
export function useRequests<T>(urls: string[]) {
  const [, refresh] = useState(0);
  const key = urls.join("|");
  useEffect(() => {
    let alive = true;
    const queue = [...new Set(key ? key.split("|") : [])].filter(stale);
    const run = async () => {
      for (let u; alive && (u = queue.shift()); ) {
        const x = u;
        await load(x).catch(() => {
          if (!cache.has(x)) keep(x, null);
        });
        if (alive) refresh(n => n + 1);
      }
    };
    for (let i = 0; i < 3; i++) run();
    return () => {
      alive = false;
    };
  }, [key]);
  /** undefined = loading; null = failed. */
  return (u: string) => cache.get(u) as T | null | undefined;
}
export function useMedia(query: string) {
  const [matches, set] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const update = () => set(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}
export const useNarrow = () => useMedia("(max-width: 760px)");
const isFocused = () => !document.hidden && document.hasFocus();
/** False with the tab hidden or the window without focus (a game in front): nothing decorative moves. */
export function useAttention() {
  const [v, set] = useState(isFocused);
  useEffect(() => {
    const f = () => set(isFocused());
    f();
    addEventListener("focus", f);
    addEventListener("blur", f);
    document.addEventListener("visibilitychange", f);
    return () => {
      removeEventListener("focus", f);
      removeEventListener("blur", f);
      document.removeEventListener("visibilitychange", f);
    };
  }, []);
  return v;
}
