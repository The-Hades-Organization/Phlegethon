// O unico formato de comparacao do painel: dia x dia, uso x uso e teste x teste. Antes a esquerda, depois a direita.
import { type ReactNode, useState } from "react";
import { ArrowRight, ChevronDown } from "lucide-react";
import AnimatedList from "@/components/AnimatedList";
import CountUp from "@/components/CountUp";
import SpotlightCard from "@/components/SpotlightCard";
import { Button } from "@/components/ui/button";
import type { Veredito } from "@/lib/api";
import { Ar, Dica, Julgamento, NomeSensor, Simulado } from "./pecas";
import { explicaOposto, type Medida, porMudanca } from "./regras";
import { graus, LIMITE, NOME, num, plural, type Sensor, SENSORES, sinal } from "./texto";

export type LinhaC = Medida & { chave: string; grupo?: string; aviso?: string };
export type Lado = { nome: ReactNode; sub?: ReactNode };
const textoAr = (x: number) => (x === 0 ? "Ar de fora igual nos dois lados (estimado)" : `Ar de fora ${graus(Math.abs(x))} mais ${x > 0 ? "quente" : "frio"} no Depois (estimado, não é o quarto)`);

/** Numero que conta do valor anterior ate o novo quando a comparacao muda. Ao abrir, ja mostra o valor. Conta os inteiros; o decimal e sempre o final. */
function Conta({ texto }: { texto: string }) {
  const [, sinal, i, resto] = texto.match(/^(\D*)(\d+)(.*)$/) ?? ["", "", "", texto], [de] = useState(Number(i));
  return !i ? texto : <CountUp from={de} to={Number(i)} prefix={sinal} suffix={resto} duration={0.4} trigger="load" />;
}
function Trilho({ i, amb, de, ate }: { i: Medida; amb: number | null; de: number; ate: number }) {
  const p = (v: number) => `${Math.min(100, Math.max(0, ((v - de) / (ate - de)) * 100))}%`, cor = `var(--${i.sensor})`, a = Math.min(i.antes, i.depois), b = Math.max(i.antes, i.depois);
  return <span className="pn-trilho" role="img" aria-label={`De ${graus(i.antes)} para ${graus(i.depois)}${amb == null ? "" : `. Só pelo ar de fora, seria ${graus(i.antes + amb)}`}. Limite ${graus(LIMITE[i.sensor], 0)}.`}>
    <i className="lim" style={{ left: p(LIMITE[i.sensor]) }} /><i className="liga" style={{ left: p(a), width: `calc(${p(b)} - ${p(a)})`, background: cor }} />
    {amb != null && <i className="esp" style={{ left: p(i.antes + amb) }} />}<i className="antes" style={{ left: p(i.antes), borderColor: cor }} /><i className="depois" style={{ left: p(i.depois), background: cor }} />
  </span>;
}
export function Confronto({ titulo, antes, depois, ambiente, itens, curto, frase, pe, recolher, chave = !curto, item }: { item?: string; titulo: ReactNode; antes: Lado; depois: Lado; ambiente: number | null; itens: LinhaC[]; curto?: boolean; frase?: ReactNode; pe?: ReactNode; recolher?: boolean; chave?: boolean }) {
  const [abertas, abre] = useState(false), ord = recolher ? porMudanca(itens) : itens, iguais = recolher ? ord.filter(i => i.veredito === "estavel") : [], mudou = recolher ? ord.filter(i => i.veredito !== "estavel") : ord, vis = abertas ? ord : mudou;
  const v = itens.flatMap(i => [i.antes, i.depois, ...(ambiente == null ? [] : [i.antes + ambiente])]), de = Math.floor((Math.min(...v) - 2) / 10) * 10, ate = Math.max(95, Math.ceil(Math.max(...v) + 1)), marcas: number[] = []; for (let t = de; t <= 90; t += ate - de > 50 ? 20 : 10) marcas.push(t);
  const grupos = itens.some(i => i.grupo), oposto = grupos ? null : explicaOposto(itens);
  return <SpotlightCard as="section" className="pn-confronto" data-item={item} spotlightColor="var(--realce)" intensity={0.12} borderGlow={0.7} spotlightSize={320} smoothing={0.15} flare={false} data-curto={curto || undefined}>
    <header><h3>{titulo}</h3><Simulado /></header>
    {frase && <p className="pn-texto">{frase}</p>}
    <div className="pn-lados"><span><small>Antes</small><b>{antes.nome}</b>{antes.sub && <span>{antes.sub}</span>}</span><ArrowRight aria-hidden /><span><small>Depois</small><b>{depois.nome}</b>{depois.sub && <span>{depois.sub}</span>}</span><Ar>{ambiente == null ? "Sem dado do ar de fora: vale só a diferença medida" : textoAr(ambiente)}</Ar></div>
    {itens.length > 0 && vis.length > 0 && <AnimatedList entrance={false} className="pn-confronto-t"><table><caption className="sr-only">Comparação em °C</caption><thead><tr><th scope="col">{grupos ? "Fase e sensor" : "Sensor"}</th><th scope="col" data-num="">Antes, °C</th>{!curto && <th scope="col" className="eixo"><span className="sr-only">Gráfico</span><span className="marcas" aria-hidden>{marcas.map(m => <i key={m} style={{ left: `${((m - de) / (ate - de)) * 100}%` }}>{m}</i>)}</span></th>}
      <th scope="col" data-num="">Depois, °C</th><th scope="col" data-num=""><Dica texto="Diferença entre as leituras, sem nenhuma correção.">Medido</Dica></th><th scope="col" data-num=""><Dica texto="Diferença medida menos a mudança do ar de fora. É uma estimativa: o quarto pode ter mudado menos que a rua.">Descontado</Dica></th><th scope="col">Conclusão</th></tr></thead>
      <tbody>{vis.map(i => <tr key={i.chave} data-item={i.chave}><th scope="row">{i.grupo && <span className="g">{i.grupo}</span>}<NomeSensor s={i.sensor} />{i.aviso && <small>{i.aviso}</small>}</th><td data-num="" data-l="Antes"><Conta texto={num(i.antes)} /></td>{!curto && <td className="graf"><Trilho i={i} amb={ambiente} de={de} ate={ate} /></td>}<td data-num="" data-l="Depois"><b><Conta texto={num(i.depois)} /></b></td><td data-num="" data-l="Medido"><Conta texto={sinal(i.bruto)} /></td><td data-num="" data-l="Descontado">{i.ajustado == null ? <span className="pn-falta">sem dado</span> : <Conta texto={sinal(i.ajustado)} />}</td><td className="fim"><Julgamento v={i.veredito} /></td></tr>)}</tbody></table></AnimatedList>}
    {iguais.length > 0 && <Button variant="outline" size="sm" className="pn-iguais" aria-expanded={abertas} onClick={() => abre(!abertas)}><ChevronDown aria-hidden data-vira={abertas || undefined} />{abertas ? "Esconder" : "Mostrar"} {plural(iguais.length, "medida", "medidas")} sem mudança clara</Button>}
    {oposto && <p className="pn-apoio">{oposto}</p>}
    {chave && <ul className="pn-legenda pn-chave"><li><i className="k antes" aria-hidden />antes</li><li><i className="k depois" aria-hidden />depois</li>{ambiente != null && <li><i className="k esp" aria-hidden />esperado só pelo ar de fora</li>}<li><i className="k lim" aria-hidden />limite</li><li>Só conta como mudança a partir de 2 °C.</li></ul>}
    {pe}
  </SpotlightCard>;
}
/** Linhas do Confronto a partir da resposta da API, com o filtro de sensor. */
export const linhas = <T extends Medida>(l: T[], S: Sensor[], extra?: (i: T) => Partial<LinhaC>): LinhaC[] => l.filter(i => S.includes(i.sensor)).map(i => ({ ...i, chave: i.sensor, ...extra?.(i) }));
export const ambienteDe = (l: Medida[]) => (l[0]?.ajustado == null ? null : Math.round((l[0].bruto - l[0].ajustado) * 10) / 10);
/** Uma linha de texto para lista: "CPU e GPU" + veredito, o que mudou primeiro. */
export function Resumido({ itens }: { itens: Medida[] }) {
  const o = porMudanca(itens), vs = [...new Set(o.map(i => i.veredito))].filter((v, _, a) => v !== "estavel" || a.length === 1) as Veredito[];
  return <span className="pn-resumido">{vs.map(v => <span key={v}>{v !== "estavel" && <b>{SENSORES.filter(s => o.some(i => i.veredito === v && i.sensor === s)).map(s => NOME[s]).join(", ")}</b>}<Julgamento v={v} /></span>)}</span>;
}
