// Pecas compartilhadas entre as abas: abertura com veredito, maximas ate o limite e serie de um uso ao longo dos dias.
import { type HTMLAttributes, memo, type ReactNode, useContext, useMemo, useState } from "react";
import { OctagonAlert, Zap } from "lucide-react";
import AnimatedContent from "@/components/AnimatedContent";
import BlurText from "@/components/BlurText";
import Counter from "@/components/Counter";
import CountUp from "@/components/CountUp";
import ShinyText from "@/components/ShinyText";
import SoftAurora from "@/components/SoftAurora";
import { Skeleton } from "@/components/ui/skeleton";
import type { Dia } from "@/lib/api";
import { Sentido, useAtento, useMidia } from "./estado";
import { Alternar, diaNum, dominio, Falta, Grafico, ICONE_SENSOR, Legenda, limitesDe, Marca, numDia, type Serie, Simulado, Tabela, TERMICAS, valor } from "./pecas";
import { type Frase, onde, valores } from "./regras";
import { casasDe, curto, diaCurto, FONTE_AR, graus, LIMITE, LIMITE_GPU_W, NB, NOME, num, type Sensor, SENSORES, somaDias } from "./texto";

/** Rio de lava do cabecalho e unico canvas da tela: 20 quadros/s em baixa resolucao, parado sem foco, fora da tela ou com movimento reduzido. */
const Rio = memo(() => { const atento = useAtento(); return <div className="pn-fundo" aria-hidden><SoftAurora color1="#f07a3a" color2="#b5301c" spectrum={0} speed={0.22} scale={0.9} noiseFrequency={2} brightness={0.85} bandHeight={0.42} bandSpread={0.8} tilt={-5} fps={20} resolution={0.5} paused={!atento} enableMouseInteraction={false} clickPulse={false} intro={false} /></div>; });
/** Entrada na direcao da navegacao. O texto ja nasce legivel e nada muda de lugar; a direcao fica a do momento em que surgiu. */
function Entra({ children, ...p }: HTMLAttributes<HTMLDivElement>) {
  const [s] = useState(useContext(Sentido));
  return <AnimatedContent direction="horizontal" reverse={s < 0} distance={s ? 28 : 0} initialOpacity={s ? 0.75 : 1} duration={0.32} ease="power2.out" {...p}>{children}</AnimatedContent>;
}
/** Corpo de uma aba, abaixo do cabecalho. */
export const Pagina = ({ className = "", ...p }: HTMLAttributes<HTMLDivElement>) => <Entra className={`pn-pagina ${className}`} {...p} />;
/** Linha que acabou de chegar. `ordem` escalona a leitura; so vale ao surgir, para nao repetir quando a lista cresce. */
export function Chega({ children, ordem = 0, parada, className }: { children: ReactNode; ordem?: number; parada?: boolean; className?: string }) {
  const [k] = useState({ ordem: Math.min(ordem, 4), parada });
  return <AnimatedContent className={className} distance={k.parada ? 0 : 10} initialOpacity={k.parada ? 1 : 0.75} duration={0.28} delay={k.parada ? 0 : k.ordem * 0.04} ease="power2.out">{children}</AnimatedContent>;
}
/** Brilho que passa pelo texto do que esta acontecendo agora. */
export function Brilho({ children }: { children: string }) {
  const escuro = useMidia("(prefers-color-scheme: dark)"), atento = useAtento();
  return <ShinyText text={children} color={escuro ? "#f8e9e5" : "#2d1712"} shineColor={escuro ? "#f48d79" : "#a83320"} speed={1.6} delay={3.5} shineWidth={60} direction="right" disabled={!atento} />;
}
const DE = { filter: "blur(1.5px)", opacity: 0.75, y: -4 }, PARA = [{ filter: "blur(0px)", opacity: 1, y: 0 }];
/** Com `vivo`, o titulo acompanha a leitura: anima ao surgir e depois so troca o texto. */
export function Abertura({ topo, titulo, resumo, lado, semFundo, espera, baixa, vivo }: { topo?: ReactNode; titulo?: string; resumo?: ReactNode; lado?: ReactNode; semFundo?: boolean; espera?: string; baixa?: boolean; vivo?: boolean }) {
  const quieto = useMidia("(prefers-reduced-motion: reduce)");
  return <header className="pn-campo-v" data-baixa={baixa || undefined}>{!semFundo && <Rio />}<Entra className="pn-abre" data-lado={lado ? "" : undefined}><div className="pn-tese">
    {topo && <div className="pn-topo">{topo}</div>}
    {titulo ? <div role="heading" aria-level={1} className="pn-veredito">{quieto || semFundo ? titulo : <BlurText key={vivo ? "vivo" : titulo} text={titulo} trigger="load" animationFrom={DE} animationTo={PARA} easing="easeOut" delay={7} stepDuration={0.28} />}</div> : <div role="status"><span className="sr-only">{espera ?? "Carregando os dados da máquina…"}</span><Skeleton className="h-20 w-full max-w-2xl" /></div>}
    {resumo && <div className="pn-resumo">{resumo}</div>}
  </div>{lado}</Entra></header>;
}
const SEM_MILHAR = { useGrouping: false };
export type Pico = { v: number | null; quando?: string };
/** Numero grande = maxima medida; a frase diz quanto faltou ou passou do limite. `rola`: leitura ao vivo, os digitos rolam para cima ou para baixo quando ela muda. */
export function Maximas({ titulo, picos, w, S, vivo, rola }: { titulo: string; picos: Record<Sensor, Pico>; w: Pico; S: Sensor[]; vivo?: boolean; rola?: boolean }) {
  const casas = casasDe(SENSORES.map(s => picos[s].v));
  const L = [...S.map(s => ({ k: s as string, s, nome: NOME[s], I: ICONE_SENSOR[s], ...picos[s], max: LIMITE[s] as number | null, u: "°C", casas })), ...(S.includes("gpu") ? [{ k: "w", s: "gpu" as const, nome: "Consumo da GPU", I: Zap, ...w, max: LIMITE_GPU_W, u: "W", casas: 0 }] : [])];
  return <section className="pn-maximas" aria-label={titulo}><h2>{titulo}<Simulado /></h2><ul>{L.map(l => { // a placa trabalha no proprio limite de consumo: so passar dele e aviso, e a comparacao usa o numero mostrado
    const watt = l.u === "W", sem = l.v == null || l.max == null, f = sem ? 0 : l.max! - (watt ? Math.round(l.v!) : l.v!), passou = !sem && (watt ? f < 0 : f <= 0), dif = `${num(Math.abs(f), l.casas)}${NB}${l.u}`, i = l.v == null ? 0 : Math.trunc(l.v), dec = l.v == null || !l.casas ? "" : num(l.v, 1).slice(-2);
    return <li key={l.k} data-passou={passou || undefined}><span className="n"><l.I aria-hidden style={{ color: `var(--${l.s})` }} />{l.nome}</span>
      <span className="v">{l.v == null ? <Falta /> : <>{rola ? <Counter value={l.v} decimals={l.casas} locale="pt-BR" format={SEM_MILHAR} intro={false} motionBlur={false} bounce={0} duration={0.32} stagger={0.02} fade={0.12} fontSize="inherit" /> : vivo ? num(l.v, l.casas) : <><span className="sr-only">{num(l.v, l.casas)}</span><span aria-hidden><CountUp to={l.casas ? i : Math.round(l.v)} from={Math.max(0, Math.round(l.v) - 12)} suffix={dec} duration={0.4} trigger="load" /></span></>}{NB}{l.u}</>}</span>
      {l.max != null && <span className="trilho" aria-hidden><i style={{ transform: `scaleX(${Math.min(1, (l.v ?? 0) / l.max)})`, background: passou ? "var(--ruim-f)" : `var(--${l.s})` }} /></span>}
      <span className="de">{passou && <OctagonAlert aria-hidden />}{[sem ? "" : f > 0 ? `${vivo ? "faltam" : "faltaram"} ${dif} para o limite de ${curto(l.max!)}` : f === 0 ? `chegou ao limite de ${curto(l.max!)}${NB}${l.u}` : `passou ${dif} do limite de ${curto(l.max!)}`, l.v != null && l.quando].filter(Boolean).join(" · ")}</span></li>; })}</ul></section>;
}
/** Frases que levam a evidencia; com `entra`, chegam na ordem de leitura. Com `escolher`, as que tem trecho no grafico viram botoes. */
export function Frases({ itens, sel, escolher, entra }: { itens: Frase[]; sel?: string; escolher?: (id: string) => void; entra?: boolean }) {
  return <ul className="pn-frases">{itens.map((f, n) => { const c = <><Marca tom={f.tom} /><span><span className="pn-texto">{f.texto}</span>{f.apoio && <span className="pn-apoio">{f.apoio}</span>}</span></>;
    const x = f.realce && escolher ? <button type="button" className="pn-frase" aria-pressed={sel === f.id} onClick={() => escolher(sel === f.id ? "" : f.id)}>{c}<span className="ver">{sel === f.id ? "No gráfico" : "Ver no gráfico"}</span></button> : <div className="pn-frase">{c}</div>;
    return <li key={f.id}>{entra ? <Chega ordem={n}>{x}</Chega> : x}</li>; })}</ul>;
}
export const Aberto = ({ itens }: { itens: Frase[] }) => <section className="pn-secao"><h2>O que ainda não dá para afirmar</h2><div className="pn-aberto-l"><Frases itens={itens} /></div></section>;

const AR: Serie = { chave: "ar", nome: "Ar de fora (estimado)", cor: "var(--base)", tracejada: true };
/** Media de um uso em cada dia do periodo. Dias sem o uso ficam vazios: a linha nao os atravessa. */
export function SerieUso({ dias, de, ate, uso, jogo, S, marcas = [], aoClicar }: { dias: Dia[]; de: string; ate: string; uso: string; jogo: boolean; S: Sensor[]; marcas?: { t: number; nome: string }[]; aoClicar?: (d: string) => void }) {
  const dados = useMemo(() => { const m = new Map(dias.map(d => [d.data, d])), out = []; for (let x = de, n = 0; x <= ate && n < 4000; x = somaDias(x, 1), n++) { const d = m.get(x), v = d ? valores(d, uso) : null; out.push({ t: diaNum(x), cpu: v?.cpu ?? null, gpu: v?.gpu ?? null, ssd: v?.ssd ?? null, ar: v?.ar ?? null, nota: v ? undefined : d ? "sem este uso" : "sem medição" }); } return out; }, [dias, de, ate, uso]);
  const com = dados.filter(d => S.some(s => d[s] != null)), nome = onde(uso, jogo), series = [AR, ...TERMICAS(S)];
  if (!com.length) return <p className="pn-vazio">Nenhum dia do período tem 5 minutos {uso === "ocioso" ? "em repouso" : `${jogo ? "jogando" : "usando"} este ${jogo ? "jogo" : "app"}`}.</p>;
  const nota = <p className="pn-nota">Média de cada dia neste uso{jogo ? ", só nos minutos jogando" : ""}. O ar de fora é {FONTE_AR} para as horas do uso, não é a temperatura do quarto.</p>;
  if (com.length === 1) return <><p className="pn-vazio">Só {diaCurto(numDia(com[0].t))} tem este uso: {S.filter(s => com[0][s] != null).map(s => `${NOME[s]} ${graus(com[0][s]!)}`).join(", ")}{com[0].ar == null ? "" : `, ar de fora ${graus(com[0].ar)}`}. O gráfico aparece com dois dias ou mais.</p>{nota}</>;
  return <><Alternar grafico={<><Legenda series={series} /><Grafico dados={dados} series={series} y={dominio(com.flatMap(d => [d.ar, ...S.map(s => d[s])]))} unidade="°C" x={[diaNum(de) - 0.35, diaNum(ate) + 0.35]} eixo="data" altura={280} limites={limitesDe(S)} marcas={marcas} aoClicar={aoClicar && (t => aoClicar(numDia(Math.round(t))))} rotulo={`${nome}: temperatura média por dia e ar de fora`} /></>}
    tabela={<Tabela rotulo={`${nome}, por dia`} colunas={["Dia", ...S.map(s => `${NOME[s]}, °C`), "Ar de fora, °C"]} numericas={[1, 2, 3, 4]} linhas={[...com].reverse().map(d => [diaCurto(numDia(d.t)), ...S.map(s => valor(d[s])), d.ar == null ? <Falta de="dado" /> : num(d.ar)])} />} />{nota}</>;
}
