import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, GitCompareArrows, History, Minus, Pause, Play, RotateCcw } from "lucide-react";
import BorderGlow from "@/components/BorderGlow";
import ChapterRail from "@/components/ChapterRail";
import RubberSegment from "@/components/RubberSegment";
import StatusMark from "@/components/StatusMark";
import SwipeToast from "@/components/SwipeToast";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { DEMO, type Comparacao, type Detalhe, type Dia, type Leitura, type Rodada } from "@/lib/api";
import { Abertura, Aberto, Brilho, Chega, Frases, Maximas, Pagina } from "./comuns";
import { ConfrontoTestes } from "./comparar";
import { useNav, usePedido, usePedidos } from "./estado";
import { Exportar, relatorioTeste, relatorioTestes } from "./exportar";
import { Barra, type Contra } from "./filtro";
import { Alternar, diaNum, dominio, Espera, eixoW, Falta, Grafico, Legenda, LegendaFases, limitesDe, limiteW, type Linha, Marca, Maxima, type Serie, Selo, Simulado, Tabela, TERMICAS, Titulo, valor } from "./pecas";
import { concluir, contar, frasesTeste, janela, linhaDaFase, medidasDe, resumirTeste, resumirTestes } from "./regras";
import { fase, FONTE_AR, graus, hoje, minutoDe, NB, NOME, num, plural, quando, type Sensor, sensoresDe, tempo } from "./texto";

type Base = { dias: Dia[]; rs: Rodada[]; plano: [string, number][] };
const parDe = (a: Rodada, b: Rodada) => `/api/comparar?de=${a.id}&para=${b.id}`;
export const faixasDe = (L: Leitura[]) => [...new Set(L.map(l => l.fase))].map(f => { const q = L.filter(l => l.fase === f); return { fase: f, de: q[0].t, ate: q.at(-1)!.t }; });

/* ---------- lista ---------- */
export function TestesLista({ rs, dias, plano, acao }: Base & { acao: ReactNode }) {
  const { e, abrir, filtrar } = useNav(), ids = plano.map(p => p[0]), T = rs.filter(r => r.status !== "rodando"), ref = DEMO ? (T.at(-1)?.inicio.slice(0, 10) ?? "") : hoje(), [de, ate] = janela(e.p, ref, T[0]?.inicio.slice(0, 10) ?? ref), V = T.filter(r => r.inicio.slice(0, 10) >= de && r.inicio.slice(0, 10) <= ate), S = sensoresDe(e.s);
  const ant = (r: Rodada) => T[T.indexOf(r) - 1] ?? null, ler = usePedidos<Comparacao>(V.slice(-40).flatMap(r => { const a = ant(r); return a ? [parDe(a, r)] : []; }));
  const f = e.fase || "cpu+gpu", dados: Linha[] = V.map(r => { const x = r.fases.find(y => y.fase === f); return { t: diaNum(r.inicio) + minutoDe(r.inicio) / 1440, cpu: x?.cpu ?? null, gpu: x?.gpu ?? null, ssd: x?.ssd ?? null, ar: x ? r.clima?.temp ?? null : null, vazado: x ? !x.completa : false, nota: x ? (x.completa ? quando(r).slice(6) : "fase incompleta") : "fase não feita" }; }), com = dados.filter(d => S.some(s => d[s] != null));
  const series: Serie[] = [{ chave: "ar", nome: "Ar de fora (estimado)", cor: "var(--base)", tracejada: true }, ...TERMICAS(S)], x0 = V.length ? diaNum(V[0].inicio) : 0, x1 = V.length ? diaNum(V.at(-1)!.inicio) + 1 : 1;
  if (!T.length) return <><Barra campos={[]} dias={dias} plano={ids}>{acao}</Barra><Abertura titulo="Ainda não há nenhum teste." resumo={<p>O teste força CPU, GPU, RAM e SSD por cerca de 24 minutos e mostra se a máquina aguenta.</p>} /></>;
  const u = V.at(-1), titulo = V.length ? resumirTestes(V) : "Nenhum teste neste período.", ua = u && ant(u), uc = u && ua && ler(parDe(ua, u));
  const apoio = u ? [`O último foi em ${quando(u)}: ${concluir(u).selo.toLowerCase()}. ${ua ? (uc ? resumirTeste(ua, uc, i => S.includes(i.sensor) && (!e.fase || i.fase === e.fase)) : "") : "É o primeiro teste, então ainda não há com o que comparar."}`.trim()] : [];
  const exportar = <Exportar motivo={!V.length ? "Nenhum teste neste período." : V.slice(-40).some(r => { const a = ant(r); return a && ler(parDe(a, r)) === undefined; }) ? "Ainda comparando os testes. Tente de novo em instantes." : null}
    relatorio={() => relatorioTestes({ e, V, S, f, de, ate, ant, comparacao: (a, r) => ler(parDe(a, r)), titulo, apoio })} />;
  return <><Barra campos={["p", "fase", "s"]} dias={dias} plano={ids} efeito={V.length < T.length ? `${V.length} de ${plural(T.length, "teste", "testes")}` : plural(T.length, "teste", "testes")}>{exportar}{acao}</Barra>
    <Abertura titulo={titulo} resumo={V.length ? <p>{apoio[0]}</p> : <p><Button onClick={() => filtrar({ p: "tudo" })}>Ver todo o período</Button></p>} />
    {V.length > 0 && <Pagina><section className="pn-secao"><div className="pn-cab"><Titulo>Todos os testes</Titulo><Simulado /></div><p className="pn-apoio">{e.fase ? `Temperaturas no fim da fase ${fase(f).nome}.` : "Máximas de cada teste."} Cada teste é comparado com o anterior, mesmo que o filtro esconda esse anterior.</p>
      <table className="pn-dias pn-tab-testes"><thead><tr><th scope="col">Teste</th><th scope="col">Duração</th>{S.map(s => <th key={s} scope="col" data-num="">{e.fase ? "" : "Máxima "}{NOME[s]}, °C</th>)}<th scope="col" data-num="">Ar de fora, °C</th><th scope="col">Em relação ao anterior</th><th aria-hidden /></tr></thead>
        <tbody>{[...V].reverse().map(r => { const c = concluir(r), a = ant(r), k = a ? ler(parDe(a, r)) : null, x = r.fases.find(y => y.fase === e.fase), m = k ? medidasDe(k).filter(i => S.includes(i.sensor) && (!e.fase || i.fase === e.fase)) : [];
          return <tr key={r.id}><th scope="row"><button type="button" className="pn-abre-dia" onClick={() => abrir({ r: r.id })}>{quando(r)}</button><Selo tom={c.tom}>{c.selo}</Selo></th><td data-l="Duração">{tempo(r.duracao)}</td>{S.map(s => <td key={s} data-num="" data-l={`${e.fase ? "" : "Máxima "}${NOME[s]}, °C`}>{e.fase ? (x ? valor(x[s]) : <span className="pn-falta">fase não feita</span>) : <Maxima s={s} v={r.picos[s]} casas={0} />}</td>)}<td data-num="" data-l="Ar de fora, °C">{r.clima ? num(r.clima.temp) : <Falta de="dado" />}</td>
            <td data-l="Mudou?" className="mud">{!a ? <span className="pn-falta">primeiro teste</span> : k === undefined ? <span className="pn-falta">comparando…</span> : m.length ? <span>{contar(m)}<small>em relação a {quando(a)}</small></span> : <span className="pn-falta">nada para comparar</span>}</td><td className="seta" aria-hidden><ChevronRight /></td></tr>; })}</tbody></table></section>
      <section className="pn-secao"><div className="pn-cab"><Titulo>{`${fase(f).nome}: temperatura em cada teste`}</Titulo></div>{!e.fase && <p className="pn-apoio">É a fase mais longa e mais exigente. Escolha outra em Fase do teste.</p>}
        {!com.length ? <p className="pn-vazio">Nenhum teste do período fez esta fase.</p> : <Alternar grafico={<><Legenda series={series} /><Grafico dados={dados} series={series} y={dominio(com.flatMap(d => [d.ar as number, ...S.map(s => d[s] as number)]))} unidade="°C" x={[x0, x1]} eixo="data" altura={280} limites={limitesDe(S)} rotulo={`Temperatura no fim da fase ${fase(f).nome} e ar de fora, em cada teste`} /></>}
          tabela={<Tabela rotulo="Temperaturas da fase em cada teste" colunas={["Teste", ...S.map(s => `${NOME[s]}, °C`), "Ar de fora, °C"]} numericas={[1, 2, 3, 4]} linhas={[...V].reverse().map(r => { const x = r.fases.find(y => y.fase === f); return [quando(r), ...S.map(s => (x ? valor(x[s]) : "fase não feita")), r.clima ? num(r.clima.temp) : <Falta de="dado" />]; })} />} />}
        <p className="pn-nota">Cada ponto é a média das últimas 20 leituras da fase. Ponto vazado: a fase não terminou. O ar de fora é {FONTE_AR}, não é a temperatura do quarto.</p></section></Pagina>}</>;
}

/* ---------- resultado de um teste ---------- */
function Curva({ L, S, sel, so, realce }: { L: Leitura[]; S: Sensor[]; sel: string; so: string; realce?: { pico?: Sensor; fase?: string; consumo?: boolean } }) {
  const F = faixasDe(L), z = F.find(f => f.fase === so), D = z ? L.filter(l => l.t >= z.de && l.t <= z.ate) : L, x: [number, number] = z ? [z.de, z.ate] : [0, L.at(-1)?.t ?? 1], hf = F.find(f => f.fase === realce?.fase), ps = realce?.pico, p = ps && D.filter(l => l[ps] != null).reduce<Leitura | null>((a, l) => (!a || l[ps]! > a[ps]! ? l : a), null), w = S.includes("gpu");
  return <Alternar key={sel ? "g" : "n"} grafico={<><figure className="pn-quadro"><figcaption><Legenda series={TERMICAS(S)} /></figcaption><Grafico dados={D as unknown as Linha[]} series={TERMICAS(S)} y={[20, 100]} unidade="°C" x={x} eixo="teste" limites={limitesDe(S)} fases={z ? [] : F} altura={320} sincronia="teste" realces={hf && !z ? [hf] : []} pico={p && ps ? { t: p.t, v: p[ps]!, nome: graus(p[ps]!, 0), cor: `var(--${ps})` } : null} rotulo="Temperaturas ao longo do teste, com os limites" /></figure>
    {w && <figure className="pn-quadro" data-foco={realce?.consumo || undefined}><figcaption><h3>Consumo da GPU</h3></figcaption><Grafico dados={D as unknown as Linha[]} series={[{ chave: "gpuW", nome: "Consumo da GPU", cor: "var(--gpu)" }]} y={eixoW(L.map(l => l.gpuW))} unidade="W" x={x} eixo="teste" limites={limiteW()} altura={180} sincronia="teste" rotulo="Consumo da GPU em watts ao longo do teste" /></figure>}{!z && <LegendaFases fases={F} />}</>}
    tabela={<><Tabela alta rotulo="Tabela de leituras" colunas={["Hora", "Fase", ...S.map(s => `${NOME[s]}, °C`), "GPU, W", "CPU, W"]} numericas={[...S.map((_, i) => i + 2), S.length + 2, S.length + 3]} linhas={D.filter((_, i) => i % 10 === 0).map(l => [l.hora.slice(11), fase(l.fase).nome, ...S.map(s => valor(l[s], 0)), valor(l.gpuW), valor(l.apuW)])} /><p className="pn-nota">Mostra uma leitura a cada dez.</p></>} />;
}
function Situacao({ r, id }: { r: Rodada; id: string }) {
  const f = r.fases.find(x => x.fase === id); const p = r.puladas.find(x => x.fase === id);
  if (!f) return <span className="pn-ic pn-falta"><Minus aria-hidden />{p ? "Pulada" : "Não feita"}{p && <small>{p.motivo}</small>}</span>;
  return <span className="pn-ic"><StatusMark status={f.completa ? "done" : "failed"} size={20} draw />{f.completa ? "Completa" : "Parou aqui"} <small>{plural(f.n, "leitura", "leituras")}</small></span>;
}
export function Resultado({ rs, dias, plano, r }: Base & { r: Rodada }) {
  const { e, abrir } = useNav(), T = rs.filter(x => x.status !== "rodando"), S = sensoresDe(e.s), antes = T.filter(x => x.id < r.id), base = antes.find(x => x.id === e.tcom) ?? antes.at(-1) ?? null, c = concluir(r), [sel, setSel] = useState("");
  const q = usePedido<Detalhe>(`/api/rodada?id=${r.id}`), cq = usePedido<Comparacao>(base ? parDe(base, r) : null), comp = cq.dados ?? null, L = q.dados?.leituras ?? null, fr = frasesTeste(r, base, comp, L, T), f = [...fr.resultado, ...fr.aberto].find(x => x.id === sel);
  const contra: Contra | undefined = antes.length ? { padrao: "Teste anterior", itens: [...antes].reverse().map(x => ({ v: x.id, nome: quando(x), extra: concluir(x).selo })) } : undefined, F = plano.filter(p => !e.fase || p[0] === e.fase);
  const apoio = [cq.erro ? "Não deu para comparar agora." : resumirTeste(base, comp, i => S.includes(i.sensor) && (!e.fase || i.fase === e.fase))], picos = { cpu: { v: r.picos.cpu }, gpu: { v: r.picos.gpu }, ssd: { v: r.picos.ssd } }, w = { v: r.picos.gpuW };
  return <><Barra campos={["fase", "s", "tcom"]} dias={dias} plano={plano.map(p => p[0])} contra={contra}><Exportar motivo={!L ? (q.erro ? "Não deu para carregar as leituras deste teste." : "Ainda carregando as leituras deste teste.") : base && !comp && !cq.erro ? "Ainda comparando os testes." : null}
    relatorio={() => relatorioTeste({ e, r, base, comp, L: L!, F, S, resultado: fr.resultado, emAberto: fr.aberto, titulo: c.titulo, apoio, picos, w })} /></Barra>
    <Abertura titulo={c.titulo} resumo={<p>{apoio[0]}</p>} topo={<><Button variant="ghost" onClick={() => abrir({ r: "" })}><ArrowLeft aria-hidden />Testes</Button><b>{quando(r)}</b><Selo tom={c.tom}>{c.selo}</Selo><Button variant="outline" onClick={() => abrir({ rever: "1" })}><History aria-hidden />Rever o teste</Button></>}
      lado={<Maximas titulo="Máximas do teste" S={S} picos={picos} w={w} />} />
    <Pagina><div className="pn-duas"><div className="pn-esq"><section><div className="pn-cab"><Titulo>Resultado do teste</Titulo></div><Frases entra itens={fr.resultado} sel={sel} escolher={setSel} /></section>
      <section className="pn-tab-fases"><div className="pn-cab"><Titulo>Fases do teste</Titulo></div><Tabela rotulo="Fases do teste" colunas={["Fase", "Previsto", "Situação", ...S.map(s => `${NOME[s]}, °C`)]} numericas={[1, 3, 4, 5]} linhas={F.map(([id, t]) => { const x = r.fases.find(y => y.fase === id); return [fase(id).nome, tempo(t), <Situacao r={r} id={id} />, ...S.map(s => (x ? valor(x[s]) : "–"))]; })} /><p className="pn-nota">Temperaturas no fim da fase: média das últimas 20 leituras.</p></section></div>
      <BorderGlow as="section" className="pn-cartao pn-dir" id="pn-curva" sweep={r.id}><div className="pn-cab"><Titulo>{e.fase ? `${fase(e.fase).nome}, a cada segundo` : "Do início ao fim"}</Titulo></div>{!L ? (q.erro ? <p className="pn-vazio">Não deu para carregar as leituras deste teste. <Button variant="outline" onClick={q.denovo}>Tentar de novo</Button></p> : <Espera texto="Carregando as leituras…" alto={22} />) : e.fase && !L.some(l => l.fase === e.fase) ? <p className="pn-vazio">Este teste não fez a fase {fase(e.fase).nome}.</p> : <Curva L={L} S={S} sel={sel} so={e.fase} realce={f?.realce} />}</BorderGlow></div>
      {base && <section className="pn-secao"><div className="pn-cab"><Titulo>O que mudou</Titulo><Button variant="outline" onClick={() => abrir({ v: "comparar", modo: "teste", tpara: r.id, tcom: base.id, r: "" })}><GitCompareArrows aria-hidden />Abrir comparação</Button></div>{comp ? <ConfrontoTestes a={base} b={r} c={comp} S={S} so={e.fase} /> : cq.erro ? <p className="pn-vazio">Não deu para comparar agora. <Button variant="outline" onClick={cq.denovo}>Tentar de novo</Button></p> : <Espera texto="Comparando os testes…" />}</section>}
      <Aberto itens={fr.aberto.map(x => ({ ...x, realce: undefined }))} /></Pagina></>;
}

/* ---------- teste em andamento e reproducao: a mesma tela ---------- */
export function Andamento({ L, r, plano, S, acabou, aoVivo }: { L: Leitura[]; r: Rodada; plano: [string, number][]; S: Sensor[]; acabou?: boolean; aoVivo?: boolean }) {
  const F = useMemo(() => faixasDe(L), [L]), a = L.at(-1), prontas = acabou ? F : F.slice(0, -1), at = acabou ? null : F.at(-1), previsto = plano.find(p => p[0] === at?.fase)?.[1] ?? 0, faltam = plano.map(p => p[0]).filter(f => !F.some(x => x.fase === f)), D = useMemo(() => L.filter((_, i) => i % 4 === 0 || i === L.length - 1), [L]), fim = Math.max(plano.reduce((s, p) => s + p[1], 0), a?.t ?? 0), [jaProntas] = useState(() => new Set(prontas.map(p => p.fase)));
  return <div className="pn-duas"><section><div className="pn-cab"><Titulo>Fases do teste</Titulo></div><ol className="pn-frases">
    {prontas.map(p => { const l = linhaDaFase(r, p.fase); return <li key={p.fase}><Chega className="pn-frase" parada={jaProntas.has(p.fase)}><Marca tom={l.tom} /><span><span className="pn-texto">{l.texto}</span><span className="pn-apoio">{l.apoio}</span></span></Chega></li>; })}
    {at && a && <BorderGlow as="li" key={at.fase} className="pn-fase-agora" running={aoVivo}><div className="pn-frase"><StatusMark status="running" progress={(a.t - at.de) / Math.max(1, previsto)} /><span><span className="pn-texto">{aoVivo ? <Brilho>{fase(at.fase).nome}</Brilho> : fase(at.fase).nome}</span><Progress value={Math.min(100, ((a.t - at.de) / Math.max(1, previsto)) * 100)} aria-label="Andamento da fase" /><span className="pn-apoio">{tempo(a.t - at.de)} de {tempo(previsto)}. O resumo aparece quando a fase terminar.</span></span></div></BorderGlow>}
    {faltam.map(f => <li key={f} className="pn-fase-falta"><div className="pn-frase"><StatusMark status="pending" /><span>{fase(f).nome}{NB}<small>{tempo(plano.find(p => p[0] === f)![1])}</small></span></div></li>)}</ol></section>
    <section className="pn-cartao pn-dir"><div className="pn-cab"><h2>Temperaturas até {tempo(a?.t ?? 0)}</h2><Simulado /></div><Legenda series={TERMICAS(S)} /><Grafico dados={D as unknown as Linha[]} series={TERMICAS(S)} y={[20, 100]} unidade="°C" x={[0, fim]} eixo="teste" limites={limitesDe(S)} fases={F} altura={310} rotulo="Temperaturas lidas até agora, com os limites" />
      {S.includes("gpu") && <figure className="pn-quadro"><figcaption><h3>Consumo da GPU</h3></figcaption><Grafico dados={D as unknown as Linha[]} series={[{ chave: "gpuW", nome: "Consumo da GPU", cor: "var(--gpu)" }]} y={eixoW(D.map(l => l.gpuW))} unidade="W" x={[0, fim]} eixo="teste" limites={limiteW()} altura={180} rotulo="Consumo da GPU até agora, em watts" /></figure>}
      <LegendaFases fases={F} /><dl className="pn-valores"><div><dt>Uso da GPU</dt><dd>{a?.gpuUso == null ? <Falta /> : `${num(a.gpuUso, 0)}%`}</dd></div><div><dt>Consumo da GPU</dt><dd>{a?.gpuW == null ? <Falta /> : `${num(a.gpuW, 0)}${NB}W`}</dd></div><div><dt>Consumo da CPU</dt><dd>{a?.apuW == null ? <Falta /> : `${num(a.apuW, 0)}${NB}W`}</dd></div><div><dt>Consumo total (na fonte)</dt><dd><Falta /></dd></div></dl></section></div>;
}
export const picosAgora = (a?: Leitura) => ({ cpu: { v: a?.cpu ?? null }, gpu: { v: a?.gpu ?? null }, ssd: { v: a?.ssd ?? null } });
export function Rever({ r, plano, dias }: Base & { r: Rodada }) {
  const { e, abrir } = useNav(), q = usePedido<Detalhe>(`/api/rodada?id=${r.id}`), S = sensoresDe(e.s), fim = q.dados?.leituras.at(-1)?.t ?? 0, [t, setT] = useState(0), [toca, tocar] = useState(true), [vel, setVel] = useState(30), ult = useRef(0), acabou = fim > 0 && t >= fim;
  useEffect(() => { if (!toca || !fim) return; ult.current = performance.now(); const i = setInterval(() => { const n = performance.now(), d = Math.min(1.5, (n - ult.current) / 1000); ult.current = n; if (!document.hidden) setT(x => Math.min(fim, x + d * vel)); }, 500); return () => clearInterval(i); }, [toca, vel, fim]);
  const capitulos = useMemo(() => faixasDe(q.dados?.leituras ?? []).map(f => ({ title: fase(f.fase).nome, start: f.de })), [q.dados]);
  const L = useMemo(() => q.dados?.leituras.filter(l => l.t <= t) ?? [], [q.dados, t]), a = L.at(-1), n = a ? plano.length - new Set(L.map(l => l.fase)).size : 0;
  return <><Barra campos={["s"]} dias={dias} plano={[]} />
    <Abertura semFundo topo={<><Button variant="ghost" onClick={() => abrir({ rever: "" })}><ArrowLeft aria-hidden />Resultado</Button><span className="pn-selo-rep"><History aria-hidden />Reprodução</span></>} titulo={q.erro ? "Não deu para carregar este teste." : acabou ? "A reprodução terminou." : a ? `Reprodução: ${fase(a.fase).nome}. ${n <= 0 ? "É a última fase." : n === 1 ? "Depois desta, falta 1 fase." : `Depois desta, faltam ${n} fases.`}` : "Esperando a primeira leitura."}
      resumo={<><p>Teste de {quando(r)}, {vel === 1 ? "em velocidade real" : `${vel} vezes mais rápido`}. Não está acontecendo agora.</p><div className="pn-controles"><Button onClick={() => { if (acabou) { setT(0); tocar(true); } else tocar(!toca); }}>{acabou ? <><RotateCcw aria-hidden />Repetir</> : toca ? <><Pause aria-hidden />Pausar</> : <><Play aria-hidden />Continuar</>}</Button><RubberSegment aria-label="Velocidade da reprodução" value={String(vel)} onChange={v => setVel(Number(v))} items={[1, 10, 30, 60].map(v => ({ value: String(v), label: <><span aria-hidden>{v}×</span><span className="sr-only">{v === 1 ? "Velocidade real" : `${v} vezes mais rápido`}</span></> }))} />{!acabou && <Button variant="ghost" onClick={() => setT(0)}><RotateCcw aria-hidden />Recomeçar</Button>}</div></>}
      lado={<Maximas vivo titulo="Leitura neste ponto" S={S} picos={picosAgora(a)} w={{ v: a?.gpuW ?? null }} />} />
    <Pagina>{capitulos.length > 0 && <ChapterRail ariaLabel="Ponto da reprodução" chapters={capitulos} duration={fim} value={t} onChange={setT} format={tempo} glide={toca && !acabou ? 500 : 0} />}{!L.length ? <Espera texto="Carregando as leituras…" /> : <Andamento L={L} r={r} plano={plano} S={S} acabou={acabou} />}</Pagina></>;
}
/** Avisa o fim do teste em qualquer aba. Fica ate a pessoa abrir o resultado ou dispensar. */
export function AvisoFim({ r, ver }: { r: Rodada | null; ver: (id: string) => void }) {
  const [visto, set] = useState(""), c = r && concluir(r), mostra = r && c && visto !== r.id;
  return <><span className="sr-only" role="status">{mostra ? `O teste terminou: ${c.selo.toLowerCase()}.` : ""}</span>
    {mostra && <SwipeToast key={r.id} icon={<Marca tom={c.tom} />} title="O teste terminou" description={`${c.selo}. ${quando(r)}, ${tempo(r.duracao)}.`} actionLabel="Ver resultado" closeLabel="Dispensar aviso" onAction={() => { set(r.id); ver(r.id); }} onClose={() => set(r.id)} />}</>;
}
