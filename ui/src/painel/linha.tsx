// Linha do dia. Contorno = jogo aberto; cheio = jogando; hachura = em segundo plano. Uma cor neutra: azul, laranja e verde sao dos sensores.
import { useState } from "react";
import { FlaskConical, ZapOff } from "lucide-react";
import AnimatedList from "@/components/AnimatedList";
import { Button } from "@/components/ui/button";
import type { Contexto, Dia, Rodada } from "@/lib/api";
import { iconeUso } from "./pecas";
import { concluir, paradas } from "./regras";
import { deAte, duracao, hora, lista, minutoDe, nomeApp, plural } from "./texto";

type Iv = { inicio: string; fim: string };
const fimDe = (i: Iv) => (i.fim.slice(0, 10) > i.inicio.slice(0, 10) ? 1440 : minutoDe(i.fim));
const legivel = (l: Iv[]) => `${lista(l.slice(0, 4).map(i => deAte(hora(i.inicio), hora(i.fim))))}${l.length > 4 ? ` e mais ${l.length - 4}` : ""}`;
export const lerUso = (u: Contexto) => u.deteccao === "processo" ? `${nomeApp(u.app)}, aberto ${legivel(u.intervalos)}, ${duracao(u.minutosFoco)} jogando, ${duracao(Math.max(0, u.minutos - u.minutosFoco))} em segundo plano` : `${nomeApp(u.app)}, em uso ${legivel(u.intervalos)}, ${duracao(u.minutos)}`;
function escala([de, ate]: [number, number]) { const p = (m: number) => Math.min(100, Math.max(0, ((m - de) / (ate - de)) * 100)); return (a: number, b: number) => ({ left: `${p(a)}%`, width: `max(${(p(b) - p(a)).toFixed(3)}%, 2px)` }); }
/** Barras de um uso. Para jogos detectados pelo processo, os trechos jogando ficam dentro do contorno. */
function Barras({ u, x, nome }: { u: Contexto; x: [number, number]; nome?: boolean }) {
  const pos = escala(x), jogo = u.categoria === "jogo";
  return <>{u.intervalos.map((i, n) => { const a = minutoDe(i.inicio), b = fimDe(i); if (b < x[0] || a > x[1]) return null;
    return u.deteccao === "processo" ? <span key={n} className="pn-aberto" style={pos(a, b)} title={lerUso(u)}>{u.intervalosFoco.filter(f => minutoDe(f.inicio) < b && fimDe(f) > a).map((f, k) => <i key={k} style={escala([a, b])(Math.max(a, minutoDe(f.inicio)), Math.min(b, fimDe(f)))} />)}{nome && <em>{nomeApp(u.app)}</em>}</span>
      : <span key={n} className="pn-uso" data-jogo={jogo || undefined} style={pos(a, b)} title={lerUso(u)} />; })}</>;
}
function Eventos({ d, testes, x }: { d: Dia; testes: Rodada[]; x: [number, number] }) {
  const pos = escala(x);
  return <>{testes.map(t => <span key={t.id} className="pn-ev" style={{ left: pos(minutoDe(t.inicio), 0).left }} title={`Teste às ${hora(t.inicio)}: ${concluir(t).selo.toLowerCase()}`}><FlaskConical aria-hidden /></span>)}
    {paradas(d, testes).map(p => <span key={p.hora} className="pn-ev" data-parada="" style={{ left: pos(minutoDe(p.hora), 0).left }} title={`Parada inesperada às ${hora(p.hora)}`}><ZapOff aria-hidden /></span>)}</>;
}
/** Jogos abertos ao mesmo tempo dividem a altura, para nenhum esconder o outro. */
function raias(us: Contexto[]) {
  const fins: number[] = []; const r = us.flatMap(u => u.intervalos.map(i => ({ u, a: minutoDe(i.inicio), b: fimDe(i) }))).sort((p, q) => p.a - q.a), m = new Map<Contexto, number>();
  for (const { u, a, b } of r) { const n = m.get(u) ?? (() => { const k = fins.findIndex(f => f <= a); return k < 0 ? fins.length : k; })(); m.set(u, n); fins[n] = Math.max(fins[n] ?? 0, b); }
  return { de: (u: Contexto) => m.get(u) ?? 0, total: Math.max(1, fins.length) };
}
export function LinhaCurta({ d, testes, uso }: { d: Dia; testes: Rodada[]; uso: string }) {
  const X: [number, number] = [0, 1440], jogos = d.usos.filter(u => u.categoria === "jogo"), apps = d.usos.filter(u => u.categoria !== "jogo"), r = raias(jogos), some = (u: Contexto) => (uso && uso !== u.app ? "" : undefined);
  return <span className="pn-linha" role="img" aria-label={[...jogos, ...apps.slice(0, 3)].map(lerUso).join(". ") || "Nenhum app registrado"}>
    <span className="pn-trilha">{jogos.map(u => <span key={u.app} data-some={some(u)} className="pn-raia" style={{ top: `${(r.de(u) / r.total) * 100}%`, height: `${100 / r.total}%` }}><Barras u={u} x={X} nome={r.total === 1} /></span>)}<Eventos d={d} testes={testes} x={X} /></span>
    <span className="pn-trilha-apps">{apps.map(u => <span key={u.app} data-some={some(u)} className="pn-raia"><Barras u={u} x={X} /></span>)}</span>
  </span>;
}
export const Horas = () => <span className="pn-horas" aria-hidden>{[0, 6, 12, 18, 24].map(h => <i key={h} style={{ left: `${(h / 24) * 100}%` }}>{h}{h === 24 ? " h" : ""}</i>)}</span>;
export const LegendaLinha = ({ detalhe }: { detalhe?: boolean }) => <ul className="pn-legenda"><li><i className="pn-l-cheio" aria-hidden />jogando</li><li><i className="pn-l-hach" aria-hidden />jogo aberto em segundo plano</li><li><i className="pn-l-app" aria-hidden />outro app na tela</li>{detalhe && <li><i className="pn-l-med" aria-hidden />ligada e medida</li>}<li><FlaskConical aria-hidden />teste</li><li><ZapOff aria-hidden />parada inesperada</li></ul>;

/** Uma faixa por uso, no mesmo eixo do grafico de temperatura logo acima. */
export function LinhaDetalhe({ d, testes, x, medidos, cursor, uso, escolher }: { d: Dia; testes: Rodada[]; x: [number, number]; medidos: [number, number][]; cursor: number | null; uso: string; escolher: (u: string) => void }) {
  const [tudo, set] = useState(false), us = [...d.usos].sort((a, b) => Number(b.categoria === "jogo") - Number(a.categoria === "jogo") || b.minutos - a.minutos), v = tudo ? us : us.slice(0, 5), pos = escala(x);
  return <div className="pn-detalhe"><AnimatedList entrance={false} className="pn-detalhe-eixo">
    {cursor != null && <span className="pn-cursor" style={{ left: pos(cursor, 0).left }} aria-hidden />}
    <div className="pn-faixa"><span className="n">Ligada e medida</span><span className="pn-medida">{medidos.map(([a, b]) => <span key={a} style={pos(a, b)} />)}<Eventos d={d} testes={testes} x={x} /></span></div>
    {v.map(u => { const I = iconeUso(u.app, u.categoria ?? undefined); return <button type="button" key={u.app} data-item={u.app} className="pn-faixa" aria-pressed={uso === u.app} aria-label={`${lerUso(u)}. Destacar no gráfico`} data-some={uso && uso !== u.app ? "" : undefined} onClick={() => escolher(uso === u.app ? "" : u.app)}>
      <span className="n"><I aria-hidden />{nomeApp(u.app)}<small>{u.deteccao === "processo" ? "aberto " : ""}{duracao(u.minutos)}</small></span><span className="pn-trilha"><Barras u={u} x={x} /></span></button>; })}
  </AnimatedList>{us.length > 5 && <Button variant="ghost" size="sm" onClick={() => set(!tudo)}>{tudo ? "Mostrar menos" : `Mais ${plural(us.length - 5, "app", "apps")}`}</Button>}</div>;
}
