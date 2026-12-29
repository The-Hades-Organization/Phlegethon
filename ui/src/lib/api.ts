export type * from "./types";

/** `?demo=1` in the URL shows the simulated week everywhere, and the panel says so all the time. */
export const DEMO = new URLSearchParams(location.search).get("demo") === "1";
export const api = (url: string) => (DEMO ? `${url}${url.includes("?") ? "&" : "?"}demo=1` : url);
