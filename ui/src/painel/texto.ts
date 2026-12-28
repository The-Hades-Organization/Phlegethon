// Vocabulario do painel: nomes, limites, numeros e datas em pt-BR. Nenhuma regra de veredito mora aqui.
import { DEMO, type Limites, type Rodada, type Veredito } from "@/lib/api";

export type Sensor = "cpu" | "gpu" | "ssd";
export const SENSORES: Sensor[] = ["cpu", "gpu", "ssd"];
export const NOME: Record<Sensor, string> = { cpu: "CPU", gpu: "GPU", ssd: "SSD" };
export const ARTIGO: Record<Sensor, string> = { cpu: "a CPU", gpu: "a GPU", ssd: "o SSD" };
/** Limites desta maquina, vindos da API; nada que os use aparece antes de `definirLimites`. */
export let LIMITE: Record<Sensor, number> = { cpu: 90, gpu: 90, ssd: 80 };
/** null = sem placa que informe o limite de consumo: nenhum texto ou linha de limite para ela. */
export let LIMITE_GPU_W: number | null = null;
export const definirLimites = ({ gpuW, ...temperatura }: Limites) => { LIMITE = temperatura; LIMITE_GPU_W = gpuW; };
/** Sensor cuja linha merece aparecer, dado o filtro. Memoria nao tem temperatura nem veredito. */
export const sensoresDe = (s: string): Sensor[] => (SENSORES.includes(s as Sensor) ? [s as Sensor] : SENSORES);

const FASES: Record<string, { nome: string; em: string; curto: string; foco: Sensor[] }> = {
  repouso: { nome: "Repouso", em: "Em repouso", curto: "Repouso", foco: SENSORES },
  cpu: { nome: "CPU no máximo", em: "Com a CPU no máximo", curto: "CPU", foco: ["cpu"] },
  pausa: { nome: "Pausa", em: "Na pausa", curto: "Pausa", foco: ["cpu"] },
  "gpu-50%": { nome: "GPU a 50%", em: "Com a GPU a 50%", curto: "GPU 50%", foco: ["gpu"] },
  "gpu-100%": { nome: "GPU no máximo", em: "Com a GPU no máximo", curto: "GPU", foco: ["gpu"] },
  "cpu+gpu": { nome: "CPU e GPU no máximo", em: "Com CPU e GPU no máximo", curto: "CPU e GPU", foco: SENSORES },
  picos: { nome: "Carga alternada", em: "Com a carga alternada", curto: "Alternada", foco: ["cpu", "gpu"] },
  ram: { nome: "Carga de RAM", em: "Com a RAM em carga", curto: "RAM", foco: ["cpu"] },
  ssd: { nome: "Carga de SSD", em: "Com o SSD em carga", curto: "SSD", foco: ["ssd"] },
  resfriamento: { nome: "Resfriamento", em: "No resfriamento", curto: "Resfr.", foco: SENSORES },
};
export const fase = (id: string) => FASES[id] ?? { nome: id, em: `Na fase ${id}`, curto: id, foco: SENSORES };

export const NB = "\u00a0";
export const num = (x: number, casas = 1) => x.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
export const sinal = (x: number) => { const r = Math.round(x * 10) / 10; return (r > 0 ? "+" : r < 0 ? "−" : "") + num(Math.abs(r)); };
export const casasDe = (v: (number | null | undefined)[]) => (v.some(x => x != null && !Number.isInteger(x)) ? 1 : 0);
export const curto = (x: number) => num(x, Number.isInteger(x) ? 0 : 1);
export const graus = (x: number, casas = 1) => `${num(x, casas)}${NB}°C`;
export const plural = (n: number, um: string, varios: string) => `${n}${NB}${n === 1 ? um : varios}`;
export const lista = (v: string[]) => (v.length < 2 ? v.join("") : `${v.slice(0, -1).join(", ")} e ${v.at(-1)}`);
export const maiuscula = (s: string) => s && s[0].toUpperCase() + s.slice(1);

const SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
export const ddmm = (h: string) => `${h.slice(8, 10)}/${h.slice(5, 7)}`;
export const ddmmaaaa = (h: string) => `${ddmm(h)}/${h.slice(0, 4)}`;
export const semana = (d: string) => SEMANA[new Date(d.slice(0, 10) + "T12:00:00Z").getUTCDay()];
/** "seg 28/12"; o ano so aparece quando nao e o atual. */
export const diaCurto = (d: string) => `${semana(d)}${NB}${d.slice(0, 4) === String(new Date().getFullYear()) ? ddmm(d) : ddmmaaaa(d)}`;
export const hora = (h: string) => h.slice(11, 16);
const as = (h: string) => `${h.startsWith("01:") ? "à" : "às"} ${h}`;
export const quando = (r: { inicio: string }) => `${r.inicio.slice(0, 4) === String(new Date().getFullYear()) ? ddmm(r.inicio) : ddmmaaaa(r.inicio)} ${as(hora(r.inicio))}`;
export const deAte = (i: string, f: string) => `${i.startsWith("01:") ? "da" : "das"} ${i} ${as(f)}`;
export const somaDias = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400e3).toISOString().slice(0, 10);
/** Instante em segundos como "AAAA-MM-DD HH:MM:SS", no fuso de quem ve, que e o da maquina. */
export const dataHora = (ts: number) => { const d = new Date(ts * 1000), p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
export const hoje = () => dataHora(Date.now() / 1000).slice(0, 10);

/* ar de fora: a cidade vem da configuracao e pode nao existir */
let cidade: string | null | undefined;
export const definirLocal = (l: { cidade: string } | null | undefined) => { cidade = l?.cidade ?? null; };
export const FONTE_AR = DEMO ? "simulado" : "estimado (Open-Meteo)";
export const origemAr = () => (DEMO ? "É um valor simulado, não a temperatura do quarto." : `É uma estimativa do Open-Meteo${cidade ? ` para ${cidade.split(",")[0]}` : ""}, não a temperatura do quarto.`);
export const semAr = (falta: string) => (cidade === null ? "Não há um local configurado, então falta o ar de fora." : falta);
export const minutoDe = (h: string) => +h.slice(11, 13) * 60 + +h.slice(14, 16) + +(h.slice(17, 19) || 0) / 60;
export const hhmm = (t: number) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
/** Segundos em texto. */
export const tempo = (s: number) => { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60), r = s % 60; return m ? (r ? `${m}${NB}min ${r}${NB}s` : `${m}${NB}min`) : `${r}${NB}s`; };
/** Minutos em texto. */
export const duracao = (m: number) => { m = Math.round(m); return m >= 60 ? `${Math.floor(m / 60)}${NB}h${m % 60 ? ` ${m % 60}${NB}min` : ""}` : `${m}${NB}min`; };

export const ROTULO: Record<Veredito, string> = { melhora: "Melhorou", "melhora-provavel": "Melhora provável", estavel: "Sem mudança clara", "piora-provavel": "Piora provável", piora: "Piorou" };
export const EXPLICA: Record<Veredito, string> = {
  melhora: "Ficou pelo menos 2 °C mais frio, no medido e no descontado.", "melhora-provavel": "Só aparece ao descontar o ar de fora.",
  estavel: "Diferença menor que 2 °C depois de descontar o ar de fora.", "piora-provavel": "Só aparece ao descontar o ar de fora. A leitura pode até ter caído.",
  piora: "Ficou pelo menos 2 °C mais quente, no medido e no descontado.",
};

const APPS: Record<string, string> = { "dev.zed.Zed": "Zed", firefox: "Firefox", kitty: "Kitty", steam: "Steam", "org.kde.dolphin": "Dolphin", "screensaver.term": "Protetor de tela" };
/** So para exibir; a chave de comparacao continua a original. */
export const nomeApp = (a: string) => {
  if (APPS[a]) return APPS[a];
  const s = /^steam_app_(\d+)$/.exec(a); if (s) return `Jogo da Steam ${s[1]}`;
  return maiuscula(a.replace(/(\.exe|-app)$/i, "").replace(/^(org|com|dev|io|net)\..*\.(?=[^.]+$)/, ""));
};
export const nomeUso = (u: string) => (u === "ocioso" ? "Em repouso" : nomeApp(u));

/** Motivo de parada que o teste escreveu no log, em palavras. */
export function motivo(r: Rodada): string {
  const d = r.detalhe, t = /(\d+)C/.exec(d)?.[1];
  if (/^CPU chegou|ABORTADO: CPU/.test(d)) return `a CPU chegou a ${t}${NB}°C`;
  if (/ABORTADO: SSD/.test(d)) return `o SSD chegou a ${t}${NB}°C`;
  if (/ABORTADO: GPU passou/.test(d)) return `a GPU chegou a ${t}${NB}°C`;
  if (/power brake/i.test(d)) return "a GPU sinalizou um problema de energia";
  const dado = /(a RAM|o SSD) devolveu/.exec(d)?.[1]; if (dado) return `${dado} devolveu um dado diferente do gravado`;
  if (/SSD falhou/.test(d)) return "o SSD falhou ao ler ou gravar";
  if (/espaço livre/.test(d)) return "o espaço livre no disco ficou baixo";
  if (/nvidia-smi/.test(d)) return "a leitura da GPU falhou";
  if (/sem leitura de/.test(d)) return "faltou a leitura de um sensor";
  if (/leitura ou gravação parada/.test(d)) return "a medição travou e a carga foi solta";
  if (/gerador de carga/.test(d)) return "um dos programas que geram a carga fechou sozinho";
  if (/^INTERROMPIDO/.test(d)) return "ele foi interrompido";
  return "ocorreu um erro no próprio teste";
}
