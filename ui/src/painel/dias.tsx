import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowLeft, ChevronLeft, ChevronRight, GitCompareArrows } from "lucide-react";
import AnimatedList from "@/components/AnimatedList";
import FadeContent from "@/components/FadeContent";
import SplitFlapText from "@/components/SplitFlapText";
import BorderGlow from "@/components/BorderGlow";
import { Button } from "@/components/ui/button";
import { calm } from "@/lib/calm";
import { DEMO, type Contexto, type Dia, type ItemDia, type Recorte, type Rodada } from "@/lib/api";
import { Abertura, Aberto, Frases, Maximas, Pagina, SerieUso } from "./comuns";
import { ambienteDe, Confronto, linhas, Resumido } from "./confronto";
import { Sentido, urlDe, useNav, usePedido, usePedidos } from "./estado";
import { Exportar, relatorioDia, relatorioDias } from "./exportar";
import { type Contra, Barra } from "./filtro";
import { Horas, LegendaLinha, LinhaCurta, LinhaDetalhe } from "./linha";
import { Alternar, dominio, eixoW, Espera, Falta, Grafico, Legenda, limitesDe, limiteW, type Linha, Maxima, NomeUso, Selo, type Serie, Simulado, Tabela, TERMICAS, Titulo, valor } from "./pecas";
import { abertoDia, anteriorCom, concluir, concluirDia, ehJogo, fraseItens, frasesDia, janela, maximaDe, onde, porPeso, resumirDia, resumirPeriodo, tempoUso, temUso, testesDo, valores, verbo } from "./regras";
import { ddmm, ddmmaaaa, diaCurto, duracao, fase, hhmm, hoje, hora, LIMITE, minutoDe, NB, nomeApp, NOME, nomeUso, num, plural, type Sensor, SENSORES, sensoresDe, tempo } from "./texto";
import "./dias.css";

/* ---------- de onde veio: lista <-> dia e dia <-> dia ---------- */
let visto = "", passo: { de: string; para: string; lado: "antes" | "depois" } | null = null;
/** A data clicada na lista vira a data do cabecalho, e volta para a mesma linha. Sem suporte no navegador, troca direto. */
function levar(troca: () => void) {
  if (!document.startViewTransition || calm()) return troca();
  document.documentElement.dataset.levaDia = "";
  document.startViewTransition(() => flushSync(troca)).finished.finally(() => delete document.documentElement.dataset.levaDia);
}

type Base = { dias: Dia[]; rs: Rodada[]; plano: string[] };
const parDe = (de: string, para: string) => `/api/comparar-dias?de=${de}&para=${para}`;
const doUso = (l: ItemDia[], uso: string) => l.filter(i => (uso === "ocioso" ? i.tipo === "ocioso" : i.tipo === "app" && i.nome === uso));
/** O uso que serve para dizer se um dia melhorou: o filtrado ou o que mais pesou e ja apareceu antes. */
function alvo(dias: Dia[], d: Dia, filtro: string): { uso: string; ant: Dia } | null {
  for (const uso of filtro ? [filtro] : [...porPeso(d).map(u => u.app), "ocioso"]) { if (!valores(d, uso)) continue; const ant = anteriorCom(dias, d, uso); if (ant) return { uso, ant }; }
  return null;
}
type Col = { nome: string; v: (d: Dia) => React.ReactNode };
const gb = (x: number | null | undefined) => (x == null ? null : x / 1024);
function colunas(s: string): Col[] {
  if (s === "ram") return [{ nome: "Memória máxima, GB", v: d => valor(gb(d.metricas.ram?.max)) }, { nome: "Memória média, GB", v: d => valor(gb(d.metricas.ram?.media)) }];
  if (!s) return SENSORES.map(k => ({ nome: `Máxima ${NOME[k]},${NB}°C`, v: d => <Maxima s={k} v={maximaDe(d, k)} /> }));
  const k = s as Sensor, T: Col[] = [{ nome: `Máxima ${NOME[k]},${NB}°C`, v: d => <Maxima s={k} v={maximaDe(d, k)} /> }, { nome: "Média, °C", v: d => valor(d.metricas[k]?.media) }];
  return k === "ssd" ? T : [...T, { nome: "Uso médio, %", v: d => valor(d.metricas[k === "cpu" ? "cpuUso" : "gpuUso"]?.media, 0) }, { nome: "Consumo médio, W", v: d => valor(d.metricas[k === "cpu" ? "apuW" : "gpuW"]?.media, 0) }];
}

/* ---------- periodo ---------- */
export function DiasLista({ dias, rs, plano }: Base) {
  const lista = useRef<HTMLDivElement>(null), [volta] = useState(visto), [deOutraAba] = useState(useContext(Sentido) !== 0);
  // ao voltar de um dia, o foco retoma a linha dele
  useEffect(() => { visto = ""; if (volta && (!document.activeElement || document.activeElement === document.body)) lista.current?.querySelector<HTMLElement>(`[data-item="${volta}"] a`)?.focus({ preventScroll: true }); }, []);
  const { e, abrir, filtrar } = useNav(), ref = DEMO ? dias.at(-1)!.data : hoje(), [de, ate] = janela(e.p, ref, dias[0].data), D = dias.filter(d => d.data >= de && d.data <= ate), S = sensoresDe(e.s), jogo = ehJogo(dias, e.uso);
  const ordem = [...D].reverse(), alvos = ordem.slice(0, 31).map(d => ({ d, a: alvo(dias, d, e.uso) })), ler = usePedidos<ItemDia[]>(alvos.flatMap(x => (x.a ? [parDe(x.a.ant.data, x.d.data)] : [])));
  const muda = (d: Dia) => { const a = alvos.find(x => x.d === d)?.a; if (!a) return null; const l = ler(parDe(a.ant.data, d.data)); return { ...a, itens: l ? doUso(l, a.uso) : l }; };
  const com = e.uso ? D.filter(d => temUso(d, e.uso)) : D, r = D.length ? resumirPeriodo(D, rs) : null, C = colunas(e.s), ult = ordem[0], mu = ult && muda(ult);
  const lidos = mu?.itens?.filter(i => S.includes(i.sensor)) ?? [], fr = mu && lidos.length ? fraseItens(onde(mu.uso, ehJogo(dias, mu.uso)), lidos) : "", ultima = fr && mu ? `Último dia, ${ddmm(ult.data)}, em relação a ${ddmm(mu.ant.data)}: ${fr[0].toLowerCase()}${fr.slice(1)}` : null;
  const pico = (f: (d: Dia) => number | null) => { const o = D.map(d => ({ v: f(d), d })).filter(x => x.v != null).sort((a, b) => b.v! - a.v!)[0]; return { v: o?.v ?? null, quando: o && D.length > 1 ? `em ${ddmm(o.d.data)}` : undefined }; };
  const serie = e.uso || (D.filter(d => d.ocioso).length > 1 ? "ocioso" : porPeso(ult ?? dias.at(-1)!).find(u => valores(ult ?? dias.at(-1)!, u.app))?.app ?? "ocioso");
  const efeito = !D.length ? "Nenhum dia medido neste período" : e.uso ? (com.length ? `${com.length} de ${plural(D.length, "dia", "dias")} com ${nomeUso(e.uso)}` : "") : plural(D.length, "dia medido", "dias medidos");
  const titulo = r?.titulo ?? "Nenhum dia medido neste período.", apoio = r ? [r.pesou, ultima].filter(x => x != null && x !== "") as string[] : [], picos = { cpu: pico(d => maximaDe(d, "cpu")), gpu: pico(d => maximaDe(d, "gpu")), ssd: pico(d => maximaDe(d, "ssd")) }, w = pico(d => d.metricas.gpuW?.max ?? null);
  const meses = D.length > 31 ? [...new Set(ordem.map(d => d.data.slice(0, 7)))] : null;
  const tabela = (l: Dia[]) => <table className="pn-dias"><thead><tr><th scope="col">Dia</th><th scope="col" className="lin"><span className="sr-only">Linha do dia, de 0 a 24 horas</span><Horas /></th><th scope="col">O que mais pesou</th>{C.map(c => <th key={c.nome} scope="col" data-num="">{c.nome}</th>)}<th scope="col" data-num="">Ar de fora,{NB}°C</th><th scope="col">Melhorou ou piorou?</th><th aria-hidden /></tr></thead>
    <tbody>{l.map(d => { const c = concluirDia(d, testesDo(d.data, rs)), u = porPeso(d)[0], m = muda(d); return <tr key={d.data} data-item={d.data} data-some={e.uso && !temUso(d, e.uso) ? "" : undefined}>
      <th scope="row"><a className="pn-abre-dia" href={urlDe({ ...e, dia: d.data })} onClick={ev => { if (ev.ctrlKey || ev.metaKey) return; ev.preventDefault(); lista.current?.querySelectorAll<HTMLElement>(".pn-abre-dia > span").forEach(x => { x.style.viewTransitionName = x.parentElement === ev.currentTarget ? "dia" : ""; }); levar(() => abrir({ dia: d.data })); }}><span style={volta === d.data ? { viewTransitionName: "dia" } : undefined}>{diaCurto(d.data)}</span></a><Selo tom={c.tom}>{c.selo}</Selo></th>
      <td className="lin"><LinhaCurta d={d} testes={testesDo(d.data, rs)} uso={e.uso} /></td>
      <td data-l="Pesou">{u ? <NomeUso uso={u.app} categoria={u.categoria ?? undefined}><span>{nomeApp(u.app)}<small>{u.deteccao === "processo" ? "aberto " : ""}{duracao(u.minutos)}</small></span></NomeUso> : <Falta />}</td>
      {C.map(x => <td key={x.nome} data-num="" data-l={x.nome}>{x.v(d)}</td>)}
      <td data-num="" data-l="Ar de fora, °C">{d.clima ? num(d.clima.media) : <Falta de="dado" />}</td>
      <td data-l="Mudou?" className="mud">{!m ? <span className="pn-falta">{e.uso && !temUso(d, e.uso) ? "sem este uso" : alvos.some(x => x.d === d) ? "primeiro dia para comparar" : "abra o dia para ver"}</span> : m.itens === undefined ? <span className="pn-falta">comparando…</span> : !m.itens?.length ? <span className="pn-falta">não deu para comparar</span> : !m.itens.some(i => S.includes(i.sensor)) ? <span className="pn-falta">sem leitura para comparar</span> : <><Resumido itens={m.itens.filter(i => S.includes(i.sensor))} /><small>{onde(m.uso, ehJogo(dias, m.uso))}, em relação a {ddmm(m.ant.data)}</small></>}</td>
      <td className="seta" aria-hidden><ChevronRight /></td></tr>; })}</tbody></table>;
  return <><Barra campos={["p", "uso", "s"]} dias={dias} plano={plano} efeito={efeito} memoria><Exportar motivo={!D.length ? "Nenhum dia medido neste período." : alvos.some(x => x.a && muda(x.d)?.itens === undefined) ? "Ainda comparando os dias. Tente de novo em instantes." : null} relatorio={() => relatorioDias({ e, dias, rs, de, ate, D, S, serie, muda, comparados: alvos.map(x => x.d), titulo, apoio, picos, w })} /></Barra>
    <Abertura titulo={titulo} resumo={r ? <>{apoio.map(x => <p key={x}>{x}</p>)}</> : <p><Button onClick={() => filtrar({ p: "tudo" })}>Ver todo o período</Button></p>}
      lado={D.length ? <Maximas titulo={D.length > 1 ? "Máximas do período" : `Máximas de ${ddmm(D[0].data)}`} S={S} picos={picos} w={w} /> : undefined} />
    {D.length > 0 && <Pagina>
      <section className="pn-secao"><div className="pn-cab"><Titulo>Dia a dia</Titulo><Simulado /><LegendaLinha /></div>
        {dias.length < 2 && <p className="pn-apoio">Medição desde {ddmmaaaa(dias[0].data)}. Ainda não há outro dia para comparar. {!DEMO && <a href="?demo=1">Ver exemplo com dados simulados</a>}</p>}
        {e.uso && !com.length ? <div className="pn-vazio"><p>Nenhum dos {plural(D.length, "dia", "dias")} teve {nomeUso(e.uso)}.</p><Button variant="outline" onClick={() => filtrar({ p: "tudo" })}>Ver todo o período</Button><Button variant="ghost" onClick={() => filtrar({ uso: "" })}>Mostrar todos os usos</Button></div>
          : <div ref={lista}><AnimatedList className="pn-lista-dias" entrance={!volta && !deOutraAba} ring enableArrowNavigation>{meses ? meses.map((m, i) => { const l = ordem.filter(d => d.data.startsWith(m)), x = l.map(d => concluirDia(d, testesDo(d.data, rs)).tom); return <details key={m} open={i === 0} className="pn-mes"><summary><b>{new Date(m + "-15T12:00:00Z").toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</b><span>{plural(l.length, "dia", "dias")}</span><span>{plural(x.filter(t => t === "parada").length, "dia com parada inesperada", "dias com parada inesperada")}</span><span>{plural(x.filter(t => t === "alta" || t === "limite").length, "dia com temperatura alta", "dias com temperatura alta")}</span></summary>{tabela(l)}</details>; }) : tabela(ordem)}</AnimatedList></div>}
        <p className="pn-nota">Esquentou: CPU ou GPU a partir de 80 °C, ou SSD a partir de 70 °C. Espaço vazio na linha: nenhum jogo ou app na tela, ou máquina sem medição.</p></section>
      <section className="pn-secao"><div className="pn-cab"><Titulo>{`${onde(serie, ehJogo(dias, serie))}, ao longo dos dias`}</Titulo>{D.filter(d => valores(d, serie)).length > 1 && <Button variant="outline" onClick={() => abrir({ v: "comparar", modo: "uso", uso: serie, dia: "", com: "", para: "" })}><GitCompareArrows aria-hidden />Comparar dois dias</Button>}</div>
        <p className="pn-apoio">{e.uso ? (jogo ? "A comparação entre dias usa só os minutos jogando." : "O mesmo uso em cada dia.") : `${serie === "ocioso" ? "Em repouso quase nada está rodando, então é a comparação mais justa entre dias." : "É o uso que mais pesou no último dia."} Escolha outro no filtro Uso.`}</p>
        <SerieUso dias={dias} de={de < dias[0].data ? dias[0].data : de} ate={ate} uso={serie} jogo={ehJogo(dias, serie)} S={S} /></section>
    </Pagina>}</>;
}

/* ---------- um dia ---------- */
type Minuto = { ts: number } & Record<string, number | null>;
const CHAVE: Record<string, string> = { cpu: "cpu_c", gpu: "gpu_c", ssd: "ssd_c", cpuUso: "cpu_uso", gpuUso: "gpu_uso", w: "gpu_w", apu: "apu_w", lido: "ssd_lido_kbs", escrito: "ssd_escrito_kbs", ram: "ram_mb", swap: "swap_mb" };
const DIVIDE: Record<string, number> = { lido: 1024, escrito: 1024, ram: 1024, swap: 1024 };
type Quadro = { titulo: string; unidade: string; series: Serie[]; y?: [number, number]; eixo?: (v: number[]) => [number, number]; limites?: { y: number; nome: string }[] };
const consumoGpu = (): Quadro => ({ titulo: "Consumo da GPU", unidade: "W", series: [{ chave: "w", nome: "Consumo da GPU", cor: "var(--gpu)" }], eixo: eixoW, limites: limiteW() });
export function quadros(s: string): Quadro[] {
  const S = sensoresDe(s), t: Quadro = { titulo: s && s !== "ram" ? `Temperatura ${s === "ssd" ? "do SSD" : `da ${NOME[s as Sensor]}`}` : "Temperatura", unidade: "°C", series: TERMICAS(S), y: [20, 100], limites: limitesDe(S) };
  const uso = (k: "cpu" | "gpu"): Quadro => ({ titulo: `Uso da ${NOME[k]}`, unidade: "%", series: [{ chave: k + "Uso", nome: `Uso da ${NOME[k]}`, cor: `var(--${k})` }], y: [0, 100] });
  if (s === "ram") return [{ titulo: "Memória em uso", unidade: "GB", series: [{ chave: "ram", nome: "Memória", cor: "var(--foreground)" }, { chave: "swap", nome: "Swap", cor: "var(--base)", tracejada: true }] }];
  return s === "cpu" ? [t, uso("cpu"), { titulo: "Consumo da CPU", unidade: "W", series: [{ chave: "apu", nome: "Consumo da CPU", cor: "var(--cpu)" }] }] : s === "gpu" ? [t, uso("gpu"), consumoGpu()]
    : s === "ssd" ? [t, { titulo: "Leitura e escrita", unidade: "MB/s", series: [{ chave: "lido", nome: "Leitura", cor: "var(--ssd)" }, { chave: "escrito", nome: "Escrita", cor: "var(--base)", tracejada: true }] }] : [t];
}
export const eixoDe = (z: Quadro, L: Linha[]) => { if (z.y) return z.y; const v = L.flatMap(l => z.series.map(s => l[s.chave] as number)); return z.eixo ? z.eixo(v) : dominio(v, true); };
export const linhaDe = (m: Minuto, t: number): Linha => ({ t, ...Object.fromEntries(Object.entries(CHAVE).map(([k, c]) => [k, m[c] == null ? null : m[c]! / (DIVIDE[k] ?? 1)])) });
/** Minutos em linhas do grafico, com um vazio onde a medicao parou, e o uso de cada minuto para a dica. */
function curva(M: Minuto[], d: Dia, i0: number) {
  const out: Linha[] = [], med: [number, number][] = [], iv = (l: Contexto["intervalos"], t: number) => l.some(x => minutoDe(x.inicio) <= t + 0.5 && (x.fim.slice(0, 10) > d.data ? 1440 : minutoDe(x.fim)) > t + 0.5);
  for (const m of M) {
    const t = Math.round(m.ts / 60 - i0), u = out.at(-1); if (u && t - Number(u.t) > 2) out.push({ t: Number(u.t) + 1 });
    const j = d.usos.find(x => x.deteccao === "processo" && iv(x.intervalos, t)), a = d.usos.find(x => iv(x.intervalosFoco, t));
    out.push({ ...linhaDe(m, t), nota: j ? `${nomeApp(j.app)}, ${iv(j.intervalosFoco, t) ? "jogando" : "em segundo plano"}` : a ? nomeApp(a.app) : undefined });
    const w = med.at(-1); if (w && t - w[1] <= 2) w[1] = t + 1; else med.push([t, t + 1]);
  }
  return { out, med };
}
const juntar = (ts: number[]) => ts.reduce<{ de: number; ate: number }[]>((l, t) => { const u = l.at(-1); if (u && t - u.ate <= 1.5) u.ate = t + 0.5; else l.push({ de: t - 0.5, ate: t + 0.5 }); return l; }, []);

function Pesou({ d, sel, escolher }: { d: Dia; sel: string; escolher: (u: string) => void }) {
  const us = [...porPeso(d), ...d.usos.filter(u => !u.medidos)], [tudo, set] = useState(false), v = tudo ? us : us.slice(0, 4);
  const cel = (r: Recorte | Contexto | null) => (!r || !r.medidos ? <td colSpan={4} className="pn-falta">sem medição</td> : r.medidos < 5 ? <td colSpan={4} className="pn-falta">só {plural(r.medidos, "minuto medido", "minutos medidos")}: pouco para uma média</td> : <>{SENSORES.map(s => <td key={s} data-num="">{valor(r[s]?.media)}</td>)}<td data-num="">{valor(r.gpuW?.media, 0)}</td></>);
  return <section><div className="pn-cab"><Titulo>O que pesou</Titulo></div>
    <AnimatedList entrance={false} className="pn-rolagem pn-pesou" tabIndex={0} role="region" aria-label="Jogos e apps do dia"><table><thead><tr><th scope="col">Uso</th>{SENSORES.map(s => <th key={s} scope="col" data-num="">{NOME[s]}, °C</th>)}<th scope="col" data-num="">GPU, W</th></tr></thead>
      {v.map(u => { const j = Math.min(u.minutosFoco, u.minutos); return <tbody key={u.app} data-item={u.app} data-sel={sel === u.app || undefined}><tr><th scope="row" colSpan={u.deteccao === "processo" ? 5 : 1}><button type="button" className="pn-uso-b" aria-pressed={sel === u.app} onClick={() => escolher(sel === u.app ? "" : u.app)}><NomeUso uso={u.app} categoria={u.categoria ?? undefined}><b>{nomeApp(u.app)}</b></NomeUso><small>{u.deteccao === "processo" ? `aberto ${duracao(u.minutos)}` : duracao(u.minutos)}</small></button>
        {u.deteccao === "processo" && <span className="pn-prop" title={tempoUso(u)}><i style={{ width: `${(j / Math.max(1, u.minutos)) * 100}%` }} /></span>}</th>{u.deteccao === "foco" && cel(u)}</tr>
        {u.deteccao === "processo" && <><tr className="sub"><th scope="row">jogando <small>{duracao(j)}</small></th>{cel(u.emFoco)}</tr><tr className="sub"><th scope="row">em segundo plano <small>{duracao(u.minutos - j)}</small></th>{u.segundoPlano || u.minutos - j > 0 ? cel(u.segundoPlano) : <td colSpan={4} className="pn-falta">sempre jogando</td>}</tr></>}</tbody>; })}</table></AnimatedList>
    {us.length > 4 && <Button variant="ghost" size="sm" onClick={() => set(!tudo)}>{tudo ? "Mostrar menos" : `Mais ${plural(us.length - 4, "app", "apps")}`}</Button>}
    <p className="pn-nota">Temperaturas médias. Com um jogo aberto, o minuto conta para o jogo, mesmo em segundo plano. Sem jogo aberto, conta para o app que ficou mais tempo na tela. Nomes e tempos na tela são medidos pelo próprio Phlegethon.</p></section>;
}
/** Um Confronto curto por uso, cada um com o dia anterior que teve o mesmo uso, ou com o dia escolhido. */
function useComparado(d: Dia, dias: Dia[]) {
  const { e } = useNav(), usos = (e.uso ? [e.uso] : ["ocioso", ...porPeso(d).map(u => u.app)]).filter(u => valores(d, u)).slice(0, 4), fixo = dias.find(x => x.data === e.com && x.data < d.data);
  const pares = usos.flatMap(uso => { const ant = fixo ? (valores(fixo, uso) ? fixo : null) : anteriorCom(dias, d, uso); return ant ? [{ uso, ant }] : []; }), ler = usePedidos<ItemDia[]>(pares.map(p => parDe(p.ant.data, d.data)));
  return { fixo, usos, pares: pares.map(p => { const l = ler(parDe(p.ant.data, d.data)); return { ...p, itens: l && doUso(l, p.uso) }; }) };
}
function Comparado({ d, dias, S, usos, pares, fixo }: { d: Dia; dias: Dia[]; S: Sensor[] } & ReturnType<typeof useComparado>) {
  const { e, abrir } = useNav();
  return <section className="pn-secao"><div className="pn-cab"><Titulo>{fixo ? `Comparado com ${ddmm(fixo.data)}` : "Comparado com dias de mesmo uso"}</Titulo>{pares.length > 0 && <Button variant="outline" onClick={() => abrir({ v: "comparar", modo: "dia", para: d.data, com: fixo?.data ?? (pares[1] ?? pares[0]).ant.data, dia: "" })}><GitCompareArrows aria-hidden />Abrir comparação</Button>}</div>
    {!pares.length ? <p className="pn-vazio">{!usos.length ? `${e.uso ? nomeUso(e.uso) : "Nenhum uso"} ${e.uso ? "não tem" : "tem"} 5 minutos medidos em ${ddmm(d.data)}.` : fixo ? `${ddmm(fixo.data)} e ${ddmm(d.data)} não têm uso em comum com pelo menos 5 minutos medidos.` : "Nenhum dia anterior tem pelo menos 5 minutos do mesmo uso."}</p>
      : <div className="pn-confrontos">{pares.map(({ uso, ant, itens: l }) => { if (l === undefined) return <Espera key={uso} texto="Comparando os dois dias…" alto={10} />; if (!l) return <p key={uso} className="pn-vazio">Não deu para comparar {nomeUso(uso)} agora.</p>; return <BlocoUso key={uso} curto={pares.length > 1} uso={uso} itens={l} a={ant} b={d} S={S} jogo={ehJogo(dias, uso)} />; })}</div>}</section>;
}
export function BlocoUso({ uso, itens, a, b, S, jogo, curto, chave }: { uso: string; itens: ItemDia[]; a: Dia; b: Dia; S: Sensor[]; jogo: boolean; curto?: boolean; chave?: boolean }) {
  if (!itens.length) return null;
  const lidos = itens.filter(i => S.includes(i.sensor)), [ma, mb] = itens[0].minutos, u = [a, b].map(d => d.usos.find(x => x.app === uso)), fora = u.map(x => (x?.deteccao === "processo" ? Math.max(0, x.minutos - x.minutosFoco) : 0));
  return <Confronto item={uso} curto={curto} chave={chave} titulo={<NomeUso uso={uso} categoria={u[1]?.categoria ?? undefined}>{nomeUso(uso)}{jogo ? ", só jogando" : ""} · média</NomeUso>} frase={lidos.length ? fraseItens(onde(uso, jogo), lidos) : "Falta a leitura deste sensor em um dos dois dias."} antes={{ nome: diaCurto(a.data), sub: `${duracao(ma)} ${verbo(uso, jogo)}` }} depois={{ nome: diaCurto(b.data), sub: `${duracao(mb)} ${verbo(uso, jogo)}` }} ambiente={ambienteDe(itens)} itens={linhas(itens, S)}
    pe={fora[0] + fora[1] > 0 ? <p className="pn-nota">Ficaram fora {duracao(fora[0])} e {duracao(fora[1])} em segundo plano.</p> : undefined} />;
}
export function UmDia({ dias, rs, plano, d }: Base & { d: Dia }) {
  const { e, abrir, filtrar } = useNav(), i = dias.indexOf(d), testes = testesDo(d.data, rs), c = concluirDia(d, testes), S = sensoresDe(e.s), q = usePedido<{ inicio: number; dia: Dia; minutos: Minuto[] }>(`/api/dia?data=${d.data}`, !DEMO && d.data === hoje() ? 60000 : undefined);
  const [sel, setSel] = useState(""), [cursor, mover] = useState<number | null>(null), M = q.dados?.minutos, i0 = (q.dados?.inicio ?? 0) / 60, cv = useMemo(() => (M ? curva(M, d, i0) : null), [M, d, i0]), fr = frasesDia(d, testes);
  const X = useMemo((): [number, number] => { const v = [...(cv?.med.flat() ?? []), ...d.usos.flatMap(u => u.intervalos.flatMap(x => [minutoDe(x.inicio), x.fim.slice(0, 10) > d.data ? 1440 : minutoDe(x.fim)])), ...testes.flatMap(t => [minutoDe(t.inicio), minutoDe(t.fim)])].filter(x => x >= 0); return v.length ? [Math.floor(Math.min(...v) / 60) * 60, Math.min(1440, Math.ceil(Math.max(...v) / 60) * 60)] : [0, 1440]; }, [cv, d, testes.length]);
  const altas = (M ?? []).filter(m => SENSORES.some(s => S.includes(s) && (m[`max_${s}_c`] ?? 0) >= (s === "ssd" ? 70 : 80))).map(m => Math.round(m.ts / 60 - i0)), usoSel = d.usos.find(u => u.app === e.uso), f = fr.find(x => x.id === sel);
  const realces = f ? (f.id === "alta" ? juntar(altas) : f.realce?.faixas ?? []) : (usoSel?.intervalos ?? []).map(x => ({ de: minutoDe(x.inicio), ate: x.fim.slice(0, 10) > d.data ? 1440 : minutoDe(x.fim) }));
  const sp = [...S].filter(s => maximaDe(d, s) != null).sort((a, b) => LIMITE[a] - maximaDe(d, a)! - (LIMITE[b] - maximaDe(d, b)!))[0], mp = sp && (M ?? []).reduce<Minuto | null>((a, m) => ((m[`max_${sp}_c`] ?? -1) > (a?.[`max_${sp}_c`] ?? -1) ? m : a), null);
  const pico = mp && e.s !== "ram" ? (() => { const t = Math.round(mp.ts / 60 - i0), v = mp[`max_${sp}_c`]!; return { t, v, nome: `${num(v)}${NB}°C às ${hhmm(t)}`, cor: `var(--${sp})` }; })() : null;
  const Q = quadros(e.s), med = cv?.out.filter(x => x.cpu !== undefined) ?? [], cada = Math.max(1, Math.ceil(med.length / 150)), cols = Q.flatMap(z => z.series.map(s => ({ ...s, un: z.unidade })));
  const fora = testes.filter(t => !cv?.med.some(([a, b]) => a <= minutoDe(t.fim) && b >= minutoDe(t.inicio)));
  const contra: Contra = { padrao: "Último dia com o mesmo uso", itens: dias.filter(x => x.data < d.data).reverse().slice(0, 60).map(x => ({ v: x.data, nome: diaCurto(x.data), extra: concluirDia(x, testesDo(x.data, rs)).selo })) }, comparou = [...d.usos.map(u => u.app), "ocioso"].some(u => valores(d, u) && anteriorCom(dias, d, u));
  const topo = useRef<HTMLSpanElement>(null), [veio] = useState(() => (passo?.para === d.data ? passo : null)), [rotulo, setRotulo] = useState(diaCurto(veio?.de ?? d.data));
  useEffect(() => { setRotulo(diaCurto(d.data)); return () => { visto = d.data; passo = null; }; }, [d.data]);
  // cada dia e uma tela nova: sem isto, quem usa teclado perde o botao a cada passo
  useLayoutEffect(() => { if (veio && document.activeElement === document.body) (topo.current?.querySelector<HTMLElement>(`[data-passo=${veio.lado}]:not(:disabled)`) ?? topo.current?.querySelector<HTMLElement>("[data-passo]:not(:disabled)"))?.focus({ preventScroll: true }); }, []);
  const comparado = useComparado(d, dias), apoio = [resumirDia(d)], picos = { cpu: { v: maximaDe(d, "cpu") }, gpu: { v: maximaDe(d, "gpu") }, ssd: { v: maximaDe(d, "ssd") } }, w = { v: d.metricas.gpuW?.max ?? null };
  const Corpo = veio ? FadeContent : Pagina;
  const vai = (n: number) => { setSel(""); passo = { de: d.data, para: dias[n].data, lado: n < i ? "antes" : "depois" }; abrir({ dia: dias[n].data }); }, escolheUso = (u: string) => { setSel(""); filtrar({ uso: u }); };
  return <><Barra campos={["uso", "s", "com"]} dias={dias} plano={plano} contra={contra} memoria efeito={e.uso ? (usoSel ? tempoUso(usoSel) : e.uso === "ocioso" ? (d.ocioso ? `${duracao(d.ocioso.minutos)} em repouso` : "Menos de 5 minutos em repouso neste dia") : `${nomeUso(e.uso)} não apareceu neste dia`) : undefined}><Exportar motivo={!cv ? (q.erro ? "Não deu para carregar as leituras deste dia." : "Ainda carregando as leituras deste dia.") : comparado.pares.some(p => p.itens === undefined) ? "Ainda comparando os dias. Tente de novo em instantes." : null}
    relatorio={() => relatorioDia({ e, d, dias, testes, S, quadros: Q.map(z => ({ ...z, y: eixoDe(z, cv!.out) })), linhas: cv!.out, X, pico, pares: comparado.pares, fixo: comparado.fixo, resultado: fr, emAberto: abertoDia(d, comparou, dias[0]), selo: c.selo, titulo: c.titulo, apoio, picos, w })} /></Barra>
    <Abertura titulo={c.titulo} resumo={<p>{apoio[0]}</p>} topo={<><Button variant="ghost" onClick={() => { visto = d.data; levar(() => abrir({ dia: "" })); }}><ArrowLeft aria-hidden />Dias</Button><span className="pn-passos" ref={topo}><Button variant="ghost" size="icon" aria-label="Dia anterior" data-passo="antes" disabled={i <= 0} onClick={() => vai(i - 1)}><ChevronLeft aria-hidden /></Button><b className="pn-dia-nome"><SplitFlapText text={rotulo} intro={false} padTo={0} flipsPerChar={0} flipDuration={0.26} stagger={0.02} order={veio?.lado === "antes" ? "right" : "left"} tileStyle="minimal" depth={0} gap={0} fontSize="1em" textColor="currentColor" /></b><Button variant="ghost" size="icon" aria-label="Dia seguinte" data-passo="depois" disabled={i >= dias.length - 1} onClick={() => vai(i + 1)}><ChevronRight aria-hidden /></Button></span><Selo tom={c.tom}>{c.selo}</Selo></>}
      lado={<Maximas titulo="Máximas do dia" S={S} picos={picos} w={w} />} />
    <Corpo className="pn-pagina" {...(veio && { duration: 0.28, initialOpacity: 0.35 })}><div className="pn-duas">
      <div className="pn-esq"><section><div className="pn-cab"><Titulo>Como foi o dia</Titulo></div><Frases itens={fr} sel={sel} escolher={x => { setSel(x); if (x && matchMedia("(max-width: 1079px)").matches) document.getElementById("pn-curva")?.scrollIntoView({ block: "start" }); }} />
        {testes.length > 0 && <ul className="pn-testes-dia">{testes.map(t => { const k = concluir(t); return <li key={t.id}><b>Teste às {hora(t.inicio)}</b><Selo tom={k.tom}>{k.selo}</Selo><small>{tempo(t.duracao)}, última fase: {fase(t.ultimaFase).nome}</small><Button variant="outline" size="sm" onClick={() => abrir({ v: "testes", r: t.id, dia: "" })}>Ver resultado</Button></li>; })}</ul>}</section>
        <Pesou d={d} sel={e.uso} escolher={escolheUso} /></div>
      <BorderGlow as="section" className="pn-cartao pn-dir" id="pn-curva" aria-label="Medições do dia" sweep={d.data}><div className="pn-cab"><Titulo>Minuto a minuto</Titulo></div>
        {!cv ? (q.erro ? <p className="pn-vazio">Não deu para carregar as temperaturas deste dia. <Button variant="outline" onClick={q.denovo}>Tentar de novo</Button></p> : <Espera texto={`Carregando o dia ${ddmm(d.data)}…`} alto={20} />)
          : <Alternar grafico={Q.map((z, n) => <figure key={z.titulo} className="pn-quadro"><figcaption>{(Q.length > 1 || !!e.s) && <h3>{z.titulo}</h3>}{(z.series.length > 1 || Q.length === 1) && <Legenda series={z.series} />}</figcaption><Grafico dados={cv.out} series={z.series} y={eixoDe(z, cv.out)} unidade={z.unidade} x={X} eixo="relogio" limites={z.limites} altura={n ? 170 : 300} realces={realces} pico={n ? null : pico} sincronia="dia" aoMover={mover} rotulo={`${z.titulo} por minuto em ${ddmm(d.data)}`} /></figure>)}
            tabela={<><Tabela alta rotulo={`Tabela de leituras de ${ddmm(d.data)}`} colunas={["Hora", ...cols.map(s => `${s.nome}, ${s.un}`)]} numericas={cols.map((_, n) => n + 1)} linhas={med.filter((_, n) => n % cada === 0).map(l => [hhmm(Number(l.t)), ...cols.map(s => valor(l[s.chave] as number | null, s.un === "W" || s.un === "%" ? 0 : 1))])} />{cada > 1 && <p className="pn-nota">Mostra um minuto a cada {cada}.</p>}</>} />}
        <LinhaDetalhe d={d} testes={testes} x={X} medidos={cv?.med ?? []} cursor={cursor} uso={e.uso} escolher={escolheUso} /><LegendaLinha detalhe />
        {cv && fora.length > 0 && <p className="pn-nota">Sem medição contínua durante {fora.length === 1 ? "o teste" : "os testes"} das {fora.map(t => hora(t.inicio)).join(" e ")}. As leituras estão em Ver resultado.</p>}<p className="pn-nota">A linha é a média de cada minuto, então a máxima do dia pode ficar acima dela. Onde não há linha, não houve medição.</p></BorderGlow>
    </div><Comparado d={d} dias={dias} S={S} {...comparado} /><Aberto itens={abertoDia(d, comparou, dias[0])} /></Corpo></>;
}
