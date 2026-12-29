// Vocabulary of the panel: names, limits, numbers and dates in pt-BR. No rule about verdicts lives here.
import { DEMO, type Limits, type Power, type Run, type Sensor, type Verdict } from "@/lib/api";

export type { Sensor };
export const SENSORS: Sensor[] = ["cpu", "gpu", "ssd"];
export const NAME: Record<Sensor, string> = { cpu: "CPU", gpu: "GPU", ssd: "SSD" };
export const ARTICLE: Record<Sensor, string> = { cpu: "a CPU", gpu: "a GPU", ssd: "o SSD" };
/** Limits of this machine, from the API; nothing that uses them shows up before `setLimits`. */
export let LIMIT: Record<Sensor, number> = { cpu: 90, gpu: 90, ssd: 80 };
export const setLimits = (limits: Limits) => {
  LIMIT = limits;
};
/** Sensors that show up under the filter. Memory has no temperature and no verdict. */
export const sensorsOf = (s: string): Sensor[] => (SENSORS.includes(s as Sensor) ? [s as Sensor] : SENSORS);

/** In a sentence, after "rodou" or a time. */
export const ON_POWER: Record<Power, string> = {
  ac: "na tomada",
  battery: "na bateria",
  none: "sem bateria instalada",
  changed: "com troca de fonte",
  unknown: "sem registro da fonte",
};
/** On its own. */
export const POWER_NAME: Record<Power, string> = {
  ac: "Na tomada",
  battery: "Na bateria",
  none: "Sem bateria instalada",
  changed: "A fonte de energia mudou",
  unknown: "Fonte de energia sem registro",
};

export const PERIODS: Record<string, string> = {
  7: "Últimos 7 dias",
  30: "Últimos 30 dias",
  90: "Últimos 90 dias",
  all: "Todo o período",
};
/** Memory is a choice only where it is shown. */
export const sensorChoice = (sensor: string, memory = false) => (sensor === "ram" && !memory ? "" : sensor);
export const sensorText = (sensor: string) =>
  sensor === "ram" ? "Memória" : sensor ? NAME[sensor as Sensor] : "Todos";
export const usageText = (usage: string) => (usage ? usageName(usage) : "Todos");
export const phaseText = (phase: string) => (phase ? phaseOf(phase).name : "Todas");

const PHASES: Record<string, { name: string; during: string; brief: string; focus: Sensor[] }> = {
  idle: { name: "Repouso", during: "Em repouso", brief: "Repouso", focus: SENSORS },
  cpu: { name: "CPU no máximo", during: "Com a CPU no máximo", brief: "CPU", focus: ["cpu"] },
  pause: { name: "Pausa", during: "Na pausa", brief: "Pausa", focus: ["cpu"] },
  "gpu-50%": { name: "GPU a 50%", during: "Com a GPU a 50%", brief: "GPU 50%", focus: ["gpu"] },
  "gpu-100%": { name: "GPU no máximo", during: "Com a GPU no máximo", brief: "GPU", focus: ["gpu"] },
  "cpu+gpu": {
    name: "CPU e GPU no máximo",
    during: "Com CPU e GPU no máximo",
    brief: "CPU e GPU",
    focus: SENSORS,
  },
  bursts: {
    name: "Carga alternada",
    during: "Com a carga alternada",
    brief: "Alternada",
    focus: ["cpu", "gpu"],
  },
  ram: { name: "Carga de RAM", during: "Com a RAM em carga", brief: "RAM", focus: ["cpu"] },
  ssd: { name: "Carga de SSD", during: "Com o SSD em carga", brief: "SSD", focus: ["ssd"] },
  cooldown: { name: "Resfriamento", during: "No resfriamento", brief: "Resfr.", focus: SENSORS },
  validation: { name: "Validação", during: "Na validação", brief: "Validação", focus: SENSORS },
};
export const phaseOf = (id: string) =>
  PHASES[id] ?? { name: id, during: `Na fase ${id}`, brief: id, focus: SENSORS };

export const NB = "\u00a0";
export const num = (x: number, decimals = 1) =>
  x.toLocaleString("pt-BR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
export const signed = (x: number) => {
  const r = Math.round(x * 10) / 10;
  return (r > 0 ? "+" : r < 0 ? "−" : "") + num(Math.abs(r));
};
export const decimalsOf = (v: (number | null | undefined)[]) =>
  v.some(x => x != null && !Number.isInteger(x)) ? 1 : 0;
export const brief = (x: number) => num(x, Number.isInteger(x) ? 0 : 1);
export const degrees = (x: number, decimals = 1) => `${num(x, decimals)}${NB}°C`;
export const plural = (n: number, one: string, many: string) => `${n}${NB}${n === 1 ? one : many}`;
export const list = (v: string[]) =>
  v.length < 2 ? v.join("") : `${v.slice(0, -1).join(", ")} e ${v.at(-1)}`;
export const capitalize = (s: string) => s && s[0].toUpperCase() + s.slice(1);

const WEEK = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
export const ddmm = (h: string) => `${h.slice(8, 10)}/${h.slice(5, 7)}`;
export const ddmmaaaa = (h: string) => `${ddmm(h)}/${h.slice(0, 4)}`;
const weekday = (d: string) => WEEK[new Date(d.slice(0, 10) + "T12:00:00Z").getUTCDay()];
/** "seg 28/12"; the year only shows when it is not the current one. */
export const shortDay = (d: string) =>
  `${weekday(d)}${NB}${d.slice(0, 4) === String(new Date().getFullYear()) ? ddmm(d) : ddmmaaaa(d)}`;
export const clock = (h: string) => h.slice(11, 16);
export const atHour = (h: string) => `${h.startsWith("01:") ? "à" : "às"} ${h}`;
export const when = (r: { start: string }) =>
  `${r.start.slice(0, 4) === String(new Date().getFullYear()) ? ddmm(r.start) : ddmmaaaa(r.start)} ${atHour(clock(r.start))}`;
export const fromTo = (i: string, f: string) => `${i.startsWith("01:") ? "da" : "das"} ${i} ${atHour(f)}`;
export const addDays = (d: string, n: number) =>
  new Date(Date.parse(d + "T12:00:00Z") + n * 86400e3).toISOString().slice(0, 10);
/** Unix seconds as "YYYY-MM-DD HH:MM:SS", in the time zone of the viewer, which is the machine's. */
export const dateTime = (ts: number) => {
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
export const today = () => dateTime(Date.now() / 1000).slice(0, 10);

/* outdoor air: the city comes from the settings and may not exist */
let city: string | null | undefined;
export const setPlace = (l: { city: string } | null | undefined) => {
  city = l?.city ?? null;
};
export const AIR_SOURCE = DEMO ? "simulado" : "estimado (Open-Meteo)";
export const airOrigin = () =>
  DEMO
    ? "É um valor simulado, não a temperatura do quarto."
    : `É uma estimativa do Open-Meteo${city ? ` para ${city.split(",")[0]}` : ""}, não a temperatura do quarto.`;
export const noAir = (missing: string) =>
  city === null ? "Não há um local configurado, então falta o ar de fora." : missing;
export const minuteOf = (h: string) =>
  +h.slice(11, 13) * 60 + +h.slice(14, 16) + +(h.slice(17, 19) || 0) / 60;
export const hhmm = (t: number) =>
  `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
/** Seconds in words. */
export const secondsText = (s: number) => {
  s = Math.max(0, Math.round(s));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m ? (r ? `${m}${NB}min ${r}${NB}s` : `${m}${NB}min`) : `${r}${NB}s`;
};
/** Minutes in words. */
export const minutesText = (m: number) => {
  m = Math.round(m);
  return m >= 60 ? `${Math.floor(m / 60)}${NB}h${m % 60 ? ` ${m % 60}${NB}min` : ""}` : `${m}${NB}min`;
};

export const VERDICT_NAME: Record<Verdict, string> = {
  better: "Melhorou",
  "probably-better": "Melhora provável",
  same: "Sem mudança clara",
  "probably-worse": "Piora provável",
  worse: "Piorou",
};
export const EXPLANATION: Record<Verdict, string> = {
  better: "Ficou pelo menos 2 °C mais frio, no medido e no descontado.",
  "probably-better": "Só aparece ao descontar o ar de fora.",
  same: "Diferença menor que 2 °C depois de descontar o ar de fora.",
  "probably-worse": "Só aparece ao descontar o ar de fora. A leitura pode até ter caído.",
  worse: "Ficou pelo menos 2 °C mais quente, no medido e no descontado.",
};

const APPS: Record<string, string> = {
  "dev.zed.Zed": "Zed",
  firefox: "Firefox",
  kitty: "Kitty",
  steam: "Steam",
  "org.kde.dolphin": "Dolphin",
  "screensaver.term": "Protetor de tela",
};
/** Only for display; comparisons keep the original key. */
export const appName = (a: string) => {
  if (APPS[a]) return APPS[a];
  const s = /^steam_app_(\d+)$/.exec(a);
  if (s) return `Jogo da Steam ${s[1]}`;
  return capitalize(a.replace(/(\.exe|-app)$/i, "").replace(/^(org|com|dev|io|net)\..*\.(?=[^.]+$)/, ""));
};
export const usageName = (u: string) => (u === "idle" ? "Em repouso" : appName(u));

/** The reason the test wrote in the log when it stopped, in words. */
export function stopReason(run: Run): string {
  const d = run.detail;
  const t = /(\d+)C/.exec(d)?.[1];
  if (/^CPU chegou|ABORTED: CPU/.test(d)) return `a CPU chegou a ${t}${NB}°C`;
  if (/ABORTED: SSD/.test(d)) return `o SSD chegou a ${t}${NB}°C`;
  if (/ABORTED: GPU passou/.test(d)) return `a GPU chegou a ${t}${NB}°C`;
  if (/power brake/i.test(d)) return "a GPU sinalizou um problema de energia";
  const datum = /(a RAM|o SSD) devolveu/.exec(d)?.[1];
  if (datum) return `${datum} devolveu um dado diferente do gravado`;
  if (/SSD falhou/.test(d)) return "o SSD falhou ao ler ou gravar";
  if (/espaço livre/.test(d)) return "o espaço livre no disco ficou baixo";
  if (/nvidia-smi/.test(d)) return "a leitura da GPU falhou";
  if (/sem leitura de/.test(d)) return "faltou a leitura de um sensor";
  if (/leitura ou gravação parada/.test(d)) return "a medição travou e a carga foi solta";
  if (/gerador de carga/.test(d)) return "um dos programas que geram a carga fechou sozinho";
  if (/^INTERRUPTED/.test(d)) return "ele foi interrompido";
  return "ocorreu um erro no próprio teste";
}
