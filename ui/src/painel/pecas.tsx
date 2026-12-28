import { type ReactNode, useState } from "react";
import { AppWindow, ChartLine, Check, CircleQuestionMark, CloudSun, CodeXml, Cpu, Dices, Equal, Flame, Gamepad2, Globe, Gpu, HardDrive, LoaderCircle, type LucideIcon, MemoryStick, Moon, OctagonAlert, Table2, TrendingDown, TrendingUp, X, ZapOff } from "lucide-react";
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceDot, ReferenceLine, XAxis, YAxis } from "recharts";
import LatticeLoader from "@/components/LatticeLoader";
import RubberSegment from "@/components/RubberSegment";
import ScrollReveal from "@/components/ScrollReveal";
import StatusMark from "@/components/StatusMark";
import WarmTooltip from "@/components/WarmTooltip";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DEMO, type Veredito } from "@/lib/api";
import { useMidia } from "./estado";
import type { Tom } from "./regras";
import { casasDe, curto, EXPLICA, fase, hhmm, LIMITE, LIMITE_GPU_W, lista, NB, NOME, num, ROTULO, type Sensor, SENSORES, tempo } from "./texto";
import "./componentes.css";

/* ---------- icones: um conceito, um icone ---------- */
export const ICONE_SENSOR: Record<Sensor | "ram", LucideIcon> = { cpu: Cpu, gpu: Gpu, ssd: HardDrive, ram: MemoryStick };
const TONS: Record<Tom, LucideIcon> = { ok: Check, alta: Flame, limite: OctagonAlert, falha: X, parada: ZapOff, duvida: CircleQuestionMark, andamento: LoaderCircle };
export const iconeUso = (uso: string, categoria?: string | null): LucideIcon => (uso === "ocioso" ? Moon : categoria === "jogo" ? Gamepad2 : categoria === "navegador" ? Globe : categoria === "dev" ? CodeXml : AppWindow);
export function NomeSensor({ s, children }: { s: Sensor | "ram"; children?: ReactNode }) {
  const I = ICONE_SENSOR[s]; return <span className="pn-ic"><I aria-hidden style={{ color: s === "ram" ? undefined : `var(--${s})` }} />{children ?? (s === "ram" ? "Memória" : NOME[s])}</span>;
}
export function NomeUso({ uso, categoria, children }: { uso: string; categoria?: string | null; children: ReactNode }) { const I = iconeUso(uso, categoria); return <span className="pn-ic"><I aria-hidden />{children}</span>; }
export function Selo({ tom, children }: { tom: Tom; children: ReactNode }) { const I = TONS[tom]; return <Badge className="pn-selo" data-tom={tom}><I aria-hidden strokeWidth={2.5} />{children}</Badge>; }
/** Certo e errado se desenham ao surgir; os outros tons nao tem traco proprio e ficam com o icone. */
export function Marca({ tom }: { tom: Tom }) { const I = TONS[tom]; if (tom === "ok" || tom === "falha") return <StatusMark status={tom === "ok" ? "done" : "failed"} draw />; return <span className="pn-marca" data-tom={tom} aria-hidden><I strokeWidth={2.25} /></span>; }
/** Firme = selo preenchido; provavel = contorno tracejado, mais a palavra. */
export function Julgamento({ v }: { v: Veredito }) {
  const I = v.startsWith("melhora") ? TrendingDown : v.startsWith("piora") ? TrendingUp : Equal;
  return <Dica texto={EXPLICA[v]}><span className="pn-julg" data-v={v}><I aria-hidden />{ROTULO[v]}</span></Dica>;
}
export function Dica({ texto, children }: { texto: string; children: ReactNode }) { return <WarmTooltip content={texto}><span className="pn-termo" tabIndex={0}>{children}</span></WarmTooltip>; }
/** Titulo de secao: as palavras sobem quando ele entra na tela. Para textos que nao mudam a cada leitura. */
export const Titulo = ({ children }: { children: string }) => <ScrollReveal>{children}</ScrollReveal>;
/** Abas do painel. Tocar na aba aberta volta ao inicio dela. */
export function BarraAbas({ abas, valor, trocar, rotulo }: { abas: { v: string; nome: string; icone: LucideIcon; ponto?: string }[]; valor: string; trocar: (v: string) => void; rotulo: string }) {
  return <RubberSegment kind="tablist" size="lg" className="pn-abas" aria-label={rotulo} value={valor} onChange={trocar} onReselect={trocar} equalSlots={false}
    items={abas.map(a => ({ value: a.v, icon: <a.icone aria-hidden />, label: <>{a.nome}{a.ponto && <i className="pn-ponto" role="img" aria-label={a.ponto} />}</> }))} />;
}
export const Ar = ({ children }: { children: ReactNode }) => <span className="pn-ic pn-ar"><CloudSun aria-hidden />{children}</span>;
export const Simulado = () => (DEMO ? <span className="pn-simulado"><Dices aria-hidden />Simulado</span> : null);
export const Espera = ({ texto, alto = 14 }: { texto: string; alto?: number }) => <div className="pn-espera pn-quieto" style={{ minHeight: `${alto}rem` }}><LatticeLoader label={texto} /></div>;

/** `num` = indices das colunas numericas: alinhadas a direita, com a unidade no cabecalho. */
export function Tabela({ colunas, linhas, numericas = [], rotulo, alta }: { colunas: ReactNode[]; linhas: ReactNode[][]; numericas?: number[]; rotulo: string; alta?: boolean }) {
  const n = (i: number) => (numericas.includes(i) ? "" : undefined);
  return <div className="pn-rolagem" data-alta={alta || undefined} tabIndex={0} role="region" aria-label={rotulo}><Table><TableHeader><TableRow>{colunas.map((c, i) => <TableHead key={i} data-num={n(i)}>{c}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{linhas.map((l, i) => <TableRow key={i}>{l.map((c, j) => <TableCell key={j} data-num={n(j)}>{c}</TableCell>)}</TableRow>)}</TableBody></Table></div>;
}
export const Falta = ({ de = "leitura" }: { de?: "leitura" | "dado" }) => <span className="pn-falta">sem {de}</span>;
export const valor = (x: number | null | undefined, casas = 1): ReactNode => (x == null ? <Falta /> : num(x, casas));
/** Maxima do dia: no limite ou acima dele ganha peso, cor e icone. */
export function Maxima({ s, v, casas = 1 }: { s: Sensor; v: number | null; casas?: number }) {
  if (v == null) return <Falta />;
  return v >= LIMITE[s] ? <b className="pn-passou"><OctagonAlert aria-hidden />{num(v, casas)}<span className="sr-only"> no limite ou acima dele</span></b> : <>{num(v, casas)}</>;
}
export function Alternar({ grafico, tabela }: { grafico: ReactNode; tabela: ReactNode }) {
  const [v, set] = useState("grafico");
  return <div className="pn-alternar"><div className="pn-alternar-topo"><Simulado /><RubberSegment aria-label="Ver como" value={v} onChange={set} items={[{ value: "grafico", label: "Gráfico", icon: <ChartLine aria-hidden /> }, { value: "tabela", label: "Tabela", icon: <Table2 aria-hidden /> }]} /></div>
    {v === "grafico" ? <div>{grafico}</div> : <div>{tabela}</div>}</div>;
}

/* ---------- graficos ---------- */
export type Serie = { chave: string; nome: string; cor: string; tracejada?: boolean };
export type Linha = Record<string, number | string | boolean | null | undefined>;
export const TERMICAS = (S: Sensor[] = SENSORES): Serie[] => S.map(s => ({ chave: s, nome: NOME[s], cor: `var(--${s})` }));
/** Linhas de limite das temperaturas; sensores com o mesmo valor dividem uma linha. */
export const limitesDe = (S: Sensor[]) => [...new Set(S.map(s => LIMITE[s]))].map(y => ({ y, nome: `Limite ${lista(S.filter(s => LIMITE[s] === y).map(s => (s === "ssd" ? "do SSD" : `da ${NOME[s]}`)))}` }));
export const limiteW = () => (LIMITE_GPU_W == null ? [] : [{ y: LIMITE_GPU_W, nome: "Limite de consumo da GPU" }]);
/** Eixo do consumo da GPU: cabe a leitura mais alta e o limite da placa. */
export const eixoW = (v: (number | null | undefined)[]): [number, number] => [0, Math.max(200, Math.ceil(Math.max(LIMITE_GPU_W ?? 0, ...v.map(x => x ?? 0)) / 100) * 100)];
const PY = [0.2, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000, 10000, 50000];
/** Faixa do eixo Y que cobre os valores, em passos redondos. */
export function dominio(v: (number | null | undefined)[], zero = false): [number, number] {
  const n = v.filter((x): x is number => x != null); if (!n.length) return [0, 100];
  const p = zero ? (PY.find(q => Math.max(...n) / q <= 5) ?? 500000) : 10;
  return [zero ? 0 : Math.floor((Math.min(...n) - 1) / p) * p, Math.max(p, Math.ceil((Math.max(...n) + (zero ? 0 : 1)) / p) * p)];
}
export const Legenda = ({ series }: { series: Serie[] }) => <ul className="pn-legenda">{series.map(s => <li key={s.chave}><i style={{ borderTop: `3px ${s.tracejada ? "dashed" : "solid"} ${s.cor}` }} aria-hidden />{s.nome}</li>)}</ul>;
export const LegendaFases = ({ fases }: { fases: { fase: string }[] }) => <ol className="pn-legenda pn-fases-l">{fases.map((f, i) => <li key={f.fase}><b>{i + 1}</b>{fase(f.fase).nome}</li>)}</ol>;

export const diaNum = (d: string) => Date.parse(d.slice(0, 10) + "T00:00:00Z") / 864e5;
export const numDia = (n: number) => new Date(Math.floor(n + 1e-6) * 864e5).toISOString().slice(0, 10);
const ddmmN = (n: number) => { const d = numDia(n); return `${d.slice(8, 10)}/${d.slice(5, 7)}`; };
type Eixo = "teste" | "relogio" | "data";
const PASSOS: Record<Eixo, number[]> = { teste: [15, 30, 60, 120, 240, 300, 600, 1200], relogio: [1, 2, 5, 10, 15, 30, 60, 120, 180, 240], data: [1, 2, 5, 7, 14, 30, 60, 90, 180] };
const FORMATO: Record<Eixo, (t: number) => string> = { teste: t => (!t ? "0" : t < 60 ? `${t}${NB}s` : `${num(t / 60, t % 60 ? 1 : 0)}${NB}min`), relogio: hhmm, data: ddmmN };
/** Linhas ao longo do tempo: um eixo Y, limites tracejados, buraco onde nao houve medicao. */
export function Grafico({ dados, series, y, unidade, x, eixo, rotulo, limites = [], fases = [], realces = [], pico, marcas = [], altura = 260, sincronia, aoMover, aoClicar }: {
  dados: Linha[]; series: Serie[]; y: [number, number]; unidade: string; x: [number, number]; eixo: Eixo; rotulo: string; altura?: number; sincronia?: string;
  limites?: { y: number; nome: string }[]; fases?: { fase: string; de: number; ate: number }[]; realces?: { de: number; ate: number }[]; pico?: { t: number; v: number; nome: string; cor: string } | null; marcas?: { t: number; nome: string }[];
  aoMover?: (t: number | null) => void; aoClicar?: (t: number) => void;
}) {
  const estreito = useMidia("(max-width: 760px)");
  const passo = PASSOS[eixo].find(p => (x[1] - x[0]) / p <= 7) ?? PASSOS[eixo].at(-1)!, tx: number[] = []; for (let t = Math.ceil(x[0] / passo) * passo; t <= x[1]; t += passo) tx.push(t);
  const alt = y[1] - y[0], py = PY.find(p => alt / p <= 5) ?? alt, ty: number[] = []; for (let v = Math.ceil(y[0] / py) * py; v <= y[1]; v += py) ty.push(v);
  const casas = casasDe(dados.flatMap(d => series.map(s => d[s.chave] as number | null))), esq = eixo === "data", muitos = dados.length > 45, lim = limites.filter(l => l.y >= y[0] && l.y <= y[1]);
  const dir = eixo === "data" ? 24 : 12;
  // o clique calcula a posicao em vez de usar o ponto ativo do recharts, que ainda nao existe no primeiro toque
  return <div role="img" aria-label={rotulo} data-clica={aoClicar ? "" : undefined} onClick={aoClicar && (ev => { const r = ev.currentTarget.getBoundingClientRect(); aoClicar(x[0] + ((ev.clientX - r.left - 64) / (r.width - 64 - dir)) * (x[1] - x[0])); })}><ChartContainer config={{}} className="pn-grafico" style={{ height: altura }}>
    <LineChart data={dados} margin={{ top: fases.length || marcas.length || lim.some(l => l.y > y[1] - alt * 0.08) ? (marcas.length && lim.some(l => l.y === y[1]) ? 40 : 24) : 12, right: dir, bottom: 0, left: 0 }} syncId={sincronia} syncMethod="value" accessibilityLayer={false}
      onMouseMove={s => aoMover?.(s.activeLabel == null ? null : Number(s.activeLabel))} onMouseLeave={() => aoMover?.(null)}>
      {fases.map((f, i) => <ReferenceArea key={f.fase} x1={f.de} x2={f.ate} fill="var(--faixa)" fillOpacity={i % 2} stroke="none" ifOverflow="hidden"
        label={({ viewBox: b }: any) => { const t = `${i + 1} ${fase(f.fase).curto}`; return b?.width > 9 ? <text x={b.x + b.width / 2} y={b.y - 8} textAnchor="middle" fill="var(--muted-foreground)" fontSize={13}>{b.width > t.length * 7.4 ? t : i + 1}</text> : <g />; }} />)}
      {realces.map((r, i) => <ReferenceArea key={`r${i}`} x1={Math.max(x[0], r.de)} x2={Math.min(x[1], r.ate)} fill="var(--realce)" fillOpacity={0.32} stroke="var(--realce)" strokeOpacity={0.7} ifOverflow="hidden" />)}
      <CartesianGrid vertical={false} syncWithTicks stroke="var(--grade)" />
      <XAxis dataKey="t" type="number" domain={x} ticks={tx} tickFormatter={FORMATO[eixo]} tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={{ stroke: "var(--eixo)" }} tickMargin={6} interval="preserveStartEnd" minTickGap={10} allowDataOverflow />
      <YAxis domain={y} ticks={ty} width={64} tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} tickFormatter={v => `${num(v, casasDe(ty))}${unidade === "%" ? "" : NB}${unidade}`} allowDataOverflow />
      {/* o nome fica acima da linha, ou abaixo quando outra linha passa logo acima */}
      {lim.map(l => <ReferenceLine key={l.nome} y={l.y} stroke="var(--muted-foreground)" strokeWidth={1.5} strokeDasharray="6 4" label={{ value: `${l.nome}: ${curto(l.y)}${NB}${unidade}`, position: "insideTopLeft", fill: "var(--foreground)", fontSize: 13, dy: lim.some(o => o.y > l.y && o.y - l.y < (alt * 24) / altura) ? 0 : -22 }} />)}
      {marcas.map(m => <ReferenceLine key={m.nome} x={m.t} stroke="var(--foreground)" strokeWidth={1.5} label={{ value: m.nome, position: "top", fill: "var(--foreground)", fontSize: 13 }} />)}
      <ChartTooltip isAnimationActive={false} cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }} content={({ active, payload, label }) => { const d = payload?.[0]?.payload as Linha | undefined; return active && d ? <div className="pn-dica">
        <p>{eixo === "teste" ? tempo(Number(label)) : FORMATO[eixo](Number(label))}{d.fase ? ` · ${fase(String(d.fase)).nome}` : ""}{d.nota ? ` · ${d.nota}` : ""}</p>
        {series.map(s => { const v = d[s.chave]; return <div key={s.chave}><i style={{ background: s.cor }} /><b>{v == null ? (s.chave === "ar" ? "sem dado" : "sem leitura") : `${num(Number(v), casas)}${unidade === "%" ? "" : NB}${unidade}`}</b><span>{s.nome}</span></div>; })}
      </div> : null; }} />
      {series.map(s => <Line key={s.chave} dataKey={s.chave} type="linear" stroke={s.cor} strokeWidth={2} strokeDasharray={s.tracejada ? "5 4" : undefined} strokeLinecap="round" strokeLinejoin="round" isAnimationActive={false} connectNulls={false} activeDot={{ r: 4.5, stroke: "var(--card)", strokeWidth: 2 }}
        dot={esq ? (p: any) => { const i = p.index, so = dados[i - 1]?.[s.chave] == null && dados[i + 1]?.[s.chave] == null; return p.cy == null || p.value == null || (muitos && !so) ? <g key={p.key} /> : <circle key={p.key} cx={p.cx} cy={p.cy} r={4} fill={p.payload.vazado ? "var(--card)" : s.cor} stroke={p.payload.vazado ? s.cor : "var(--card)"} strokeWidth={p.payload.vazado ? 2 : 1.5} />; } : false} />)}
      {pico && pico.v <= y[1] && <ReferenceDot x={pico.t} y={pico.v} r={5} fill={pico.cor} stroke="var(--foreground)" strokeWidth={2} label={{ value: estreito ? pico.nome.split(" às")[0] : pico.nome, position: pico.t > (x[0] + x[1]) / 2 ? "left" : "right", fill: "var(--foreground)", fontSize: 13, fontWeight: 600, stroke: "var(--card)", strokeWidth: 4, paintOrder: "stroke" }} />}
    </LineChart></ChartContainer></div>;
}
