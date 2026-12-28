// Leituras contra o limite. O anel mostra a proporcao; o numero e a frase ao lado dizem o valor exato.
import { OctagonAlert, Zap } from "lucide-react";
import ContextMeter from "@/components/ContextMeter";
import Counter from "@/components/Counter";
import CountUp from "@/components/CountUp";
import { useMidia } from "./estado";
import { Falta, ICONE_SENSOR, Simulado } from "./pecas";
import { casasDe, curto, LIMITE, LIMITE_GPU_W, NB, NOME, num, type Sensor, SENSORES } from "./texto";

const SEM_MILHAR = { useGrouping: false };
export type Pico = { v: number | null; quando?: string };
/** Numero grande = maxima medida; a frase diz quanto faltou ou passou do limite. `rola`: leitura ao vivo, os digitos rolam para cima ou para baixo quando ela muda. */
export function Maximas({ titulo, picos, w, S, vivo, rola }: { titulo: string; picos: Record<Sensor, Pico>; w: Pico; S: Sensor[]; vivo?: boolean; rola?: boolean }) {
  const estreito = useMidia("(max-width: 760px)"), casas = casasDe(SENSORES.map(s => picos[s].v));
  const L = [...S.map(s => ({ k: s as string, s, nome: NOME[s], I: ICONE_SENSOR[s], ...picos[s], max: LIMITE[s] as number | null, u: "°C", casas })), ...(S.includes("gpu") ? [{ k: "w", s: "gpu" as const, nome: "Consumo da GPU", I: Zap, ...w, max: LIMITE_GPU_W, u: "W", casas: 0 }] : [])];
  return <section className="pn-maximas" aria-label={titulo}><h2>{titulo}<Simulado /></h2><ul>{L.map(l => { // a placa trabalha no proprio limite de consumo: so passar dele e aviso, e a comparacao usa o numero mostrado
    const watt = l.u === "W", sem = l.v == null || l.max == null, f = sem ? 0 : l.max! - (watt ? Math.round(l.v!) : l.v!), passou = !sem && (watt ? f < 0 : f <= 0), dif = `${num(Math.abs(f), l.casas)}${NB}${l.u}`, i = l.v == null ? 0 : Math.trunc(l.v), dec = l.v == null || !l.casas ? "" : num(l.v, 1).slice(-2), I = <l.I aria-hidden style={{ color: `var(--${l.s})` }} />;
    return <li key={l.k} data-passou={passou || undefined}>{l.max != null && <ContextMeter value={l.v} limit={l.max} color={passou ? "var(--ruim-f)" : `var(--${l.s})`} size={estreito ? 46 : 60}>{I}</ContextMeter>}<span className="n">{l.max == null && I}{l.nome}</span>
      <span className="v">{l.v == null ? <Falta /> : <>{rola ? <Counter value={l.v} decimals={l.casas} locale="pt-BR" format={SEM_MILHAR} intro={false} motionBlur={false} bounce={0} duration={0.32} stagger={0.02} fade={0.12} fontSize="inherit" /> : vivo ? num(l.v, l.casas) : <><span className="sr-only">{num(l.v, l.casas)}</span><span aria-hidden><CountUp to={l.casas ? i : Math.round(l.v)} from={Math.max(0, Math.round(l.v) - 12)} suffix={dec} duration={0.5} trigger="load" /></span></>}{NB}{l.u}</>}</span>
      <span className="de">{passou && <OctagonAlert aria-hidden />}{[sem ? "" : f > 0 ? `${vivo ? "faltam" : "faltaram"} ${dif} para o limite de${NB}${curto(l.max!)}` : f === 0 ? `chegou ao limite de${NB}${curto(l.max!)}${NB}${l.u}` : `passou ${dif} do limite de${NB}${curto(l.max!)}`, l.v != null && l.quando].filter(Boolean).join(" · ")}</span></li>; })}</ul></section>;
}
