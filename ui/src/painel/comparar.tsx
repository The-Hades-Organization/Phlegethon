import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { ArrowRight, CalendarDays, FlaskConical, Layers } from "lucide-react";
import AnimatedList from "@/components/AnimatedList";
import RubberSegment from "@/components/RubberSegment";
import { Button } from "@/components/ui/button";
import { DEMO, type Comparacao, type Detalhe, type Dia, type ItemDia, type Rodada } from "@/lib/api";
import { Abertura, Pagina, SerieUso } from "./comuns";
import { Confronto, linhas } from "./confronto";
import { BlocoUso } from "./dias";
import { type Modo, useNav, usePedido } from "./estado";
import { Exportar, relatorioCompararDias, relatorioCompararTestes } from "./exportar";
import { Barra, Campo } from "./filtro";
import { Alternar, diaNum, dominio, Espera, Grafico, Legenda, limitesDe, Selo, Tabela, Titulo, valor } from "./pecas";
import { anteriorCom, blocosDias, concluir, contar, ehJogo, fraseItens, janela, medidasDe, onde, resumirTeste, usosDe, valores } from "./regras";
import { ddmm, diaCurto, duracao, fase, hoje, lista, NOME, nomeApp, nomeUso, plural, quando, type Sensor, SENSORES, sensoresDe, tempo } from "./texto";

type Base = { dias: Dia[]; rs: Rodada[]; plano: string[] };
/** Enquanto a nova comparacao carrega, a ultima completa segue na tela, com as datas dela. Assim os mesmos cartoes mudam de valor no lugar. */
function useUltima<T>(v: T | null) { const u = useRef<T | null>(null); useEffect(() => { if (v) u.current = v; }); return v ?? u.current; }
type Op = { v: string; nome: string; extra?: string };
function Lados({ a, b, antes, depois, mudaA, mudaB }: { a: string; b: string; antes: Op[]; depois: Op[]; mudaA: (v: string) => void; mudaB: (v: string) => void }) {
  const t = (l: Op[], v: string) => l.find(o => o.v === v)?.nome ?? "";
  return <div className="pn-escolhe-lados"><Campo rotulo="Antes" valor={a} texto={t(antes, a)} grupos={[{ itens: antes }]} mudar={mudaA} /><ArrowRight aria-hidden /><Campo rotulo="Depois" valor={b} texto={t(depois, b)} grupos={[{ itens: depois }]} mudar={mudaB} /></div>;
}
const Modos = ({ modo }: { modo: Modo }) => { const { abrir } = useNav(); return <RubberSegment aria-label="O que comparar" className="pn-modos" value={modo} onChange={v => abrir({ modo: v })} items={[{ value: "dia", label: "Dia com dia", icon: <CalendarDays aria-hidden /> }, { value: "uso", label: "Mesmo uso", icon: <Layers aria-hidden /> }, { value: "teste", label: "Teste com teste", icon: <FlaskConical aria-hidden /> }]} />; };
const Ressalva = () => <p className="pn-nota">O ar de fora é uma estimativa para as horas de cada uso, não a temperatura do quarto. O mesmo jogo ou app pode exigir mais em um dia que no outro.</p>;
const Vazio = ({ modo, titulo, texto }: { modo: Modo; titulo: string; texto: string }) => <Abertura titulo={titulo} baixa topo={<Modos modo={modo} />} resumo={<><p>{texto}</p>{!DEMO && <p><a href={`?demo=1&v=comparar${modo === "dia" ? "" : `&modo=${modo}`}`}>Ver exemplo com dados simulados</a></p>}</>} />;

export function Comparar(p: Base) { const { e } = useNav(); return e.modo === "teste" ? <Testes {...p} /> : <Dias {...p} modo={e.modo as "dia" | "uso"} />; }

function Dias({ dias, plano, modo }: Base & { modo: "dia" | "uso" }) {
  const { e, filtrar } = useNav(), [de, ate] = janela(e.p, DEMO ? dias.at(-1)!.data : hoje(), dias[0].data), S = sensoresDe(e.s), porUso = modo === "uso";
  const noPeriodo = dias.filter(d => d.data >= de && d.data <= ate), mede = (u: string) => noPeriodo.filter(d => valores(d, u)).length;
  const uso = porUso ? e.uso || [...usosDe(noPeriodo).map(u => u.app), "ocioso"].sort((a, b) => Number(ehJogo(dias, b)) - Number(ehJogo(dias, a)) || mede(b) - mede(a)).find(u => mede(u) > 1) || "ocioso" : e.uso;
  // dias escolhidos por outra tela continuam valendo mesmo fora do periodo
  const D = dias.filter(d => ((d.data >= de && d.data <= ate) || d.data === e.para || d.data === e.com) && (!porUso || valores(d, uso)));
  const b = D.find((d, i) => i > 0 && d.data === e.para) ?? (D.length > 1 ? D.at(-1)! : null), a = b && (D.find(d => d.data === e.com && d.data < b.data) ?? (uso && valores(b, uso) ? D.includes(anteriorCom(dias, b, uso)!) && anteriorCom(dias, b, uso) : null) ?? D.findLast(d => d.data < b.data)!) || null;
  const q = usePedido<ItemDia[]>(a && b ? `/api/comparar-dias?de=${a.data}&para=${b.data}` : null);
  const ultima = useUltima(q.dados && a && b ? { a, b, uso, porUso, dados: q.dados } : null), V = q.erro ? null : ultima, blocos = V ? blocosDias(V.dados).filter(x => !V.uso || x.uso === V.uso) : null, itens = blocos?.flatMap(x => x.itens.filter(i => S.includes(i.sensor))) ?? [];
  const barra = (exportar: ReactNode) => <Barra campos={["p", "uso", "s"]} dias={dias} plano={plano} usoAuto={porUso ? uso : undefined} efeito={porUso ? plural(D.length, "dia com este uso", "dias com este uso") : plural(D.length, "dia para escolher", "dias para escolher")}>{exportar}</Barra>;
  if (!a || !b) return <>{barra(<Exportar motivo="Ainda não há dois dias para comparar." relatorio={() => { throw new Error("sem dois dias"); }} />)}<Vazio modo={modo} titulo={porUso && uso !== "" ? `Ainda não há dois dias ${uso === "ocioso" ? "em repouso" : `com ${nomeUso(uso)}`} para comparar.` : "Ainda não há dois dias para comparar."} texto={porUso ? "Cada dia precisa de pelo menos 5 minutos medidos do mesmo uso." : `A comparação aparece quando houver outro dia medido${noPeriodo.length < dias.length ? " no período. Tente um período maior" : ""}.`} /></>;
  const op = (l: Dia[]): Op[] => [...l].reverse().map(d => ({ v: d.data, nome: diaCurto(d.data), extra: porUso ? duracao(valores(d, uso)!.minutos) : duracao(d.ligadoMin) }));
  const lados = <Lados a={a.data} b={b.data} antes={op(D.filter(d => d.data < b.data))} depois={op(D.slice(1))} mudaA={v => filtrar({ com: v, para: b.data })} mudaB={v => filtrar({ para: v, com: a.data < v ? a.data : "" })} />;
  const A = V?.a ?? a, B = V?.b ?? b, porU = V?.porUso ?? porUso, u = V?.uso ?? uso, espera = !q.dados && !q.erro && !!V;
  const mudou = blocos?.filter(x => x.itens.some(i => S.includes(i.sensor) && i.veredito !== "estavel")) ?? [], f = (x: NonNullable<typeof blocos>[number]) => fraseItens(onde(x.uso, ehJogo(dias, x.uso)), x.itens.filter(i => S.includes(i.sensor)));
  const titulo = q.erro ? "Não deu para comparar estes dias." : !blocos ? undefined : !blocos.length ? "Estes dois dias não têm uso em comum com pelo menos 5 minutos medidos." : !itens.length ? "Falta a leitura deste sensor em um dos dois dias." : mudou.length ? f(mudou[0]) : porU ? f(blocos.find(x => x.itens.some(i => S.includes(i.sensor)))!) : `De ${ddmm(A.data)} para ${ddmm(B.data)}, nenhum uso repetido teve mudança clara.`;
  const pares = new Set(V?.dados.map(i => (i.tipo === "ocioso" ? "ocioso" : i.nome)) ?? []), sem = [A, B].map((d, k) => { const o = k ? A : B; return { d, so: d.usos.filter(x => !pares.has(x.app) && !o.usos.some(y => y.app === x.app)) }; }), ambos = B.usos.filter(u => !pares.has(u.app) && A.usos.some(x => x.app === u.app));
  // os mesmos textos vao para a tela e para o relatorio
  const apoio = itens.length ? [`${mudou.length > 1 && !porU ? `${mudou.slice(1, 3).map(f).join(" ")} ` : ""}De ${ddmm(A.data)} para ${ddmm(B.data)}, em ${plural(itens.length, "comparação", "comparações")}: ${contar(itens)}.`] : [];
  const semPar: [string, string][] = !porU && !u && V ? [...sem.filter(x => x.so.length).map((x): [string, string] => [`Só em ${ddmm(x.d.data)}`, `${lista(x.so.slice(0, 6).map(k => nomeApp(k.app)))}${x.so.length > 6 ? ` e mais ${x.so.length - 6}` : ""}`]), ...(ambos.length ? [["Menos de 5 minutos medidos em um dos dias", lista(ambos.slice(0, 6).map(k => nomeApp(k.app)))] as [string, string]] : [])] : [];
  const exportar = <Exportar motivo={q.erro ? "Não deu para comparar estes dias." : !blocos || espera ? "Ainda comparando os dois dias." : !itens.length ? titulo ?? null : null}
    relatorio={() => relatorioCompararDias({ e, porUso: porU, a: A, b: B, uso: u, blocos: blocos!, dias, S, de, ate, semPar: semPar.map(x => x.join(": ")), titulo: titulo ?? "", apoio })} />;
  return <>{barra(exportar)}<Abertura baixa topo={<Modos modo={modo} />} espera="Comparando os dois dias…" titulo={titulo} resumo={<>{apoio.map(x => <p key={x}>{x}</p>)}{espera && <span className="sr-only" role="status">Comparando os dois dias…</span>}{lados}</>} />
    <Pagina aria-busy={espera}>{q.erro && <p className="pn-vazio"><Button variant="outline" onClick={q.denovo}>Tentar de novo</Button></p>}
      <section className="pn-secao"><div className="pn-cab"><Titulo>{porU ? "Antes e depois" : `${ddmm(A.data)} e ${ddmm(B.data)}, uso por uso`}</Titulo></div><p className="pn-apoio">Compara só o que se repetiu nos dois dias, com pelo menos 5 minutos em cada um.</p>
        {!blocos ? !q.erro && <Espera texto="Comparando os dois dias…" /> : <AnimatedList className="pn-blocos-uso" entrance={false}>{blocos.map((x, n) => <BlocoUso key={x.uso} chave={!n} uso={x.uso} itens={x.itens} a={A} b={B} S={S} jogo={ehJogo(dias, x.uso)} />)}</AnimatedList>}<Ressalva /></section>
      {porU && <section className="pn-secao"><div className="pn-cab"><Titulo>{`${onde(u, ehJogo(dias, u))}, em cada dia`}</Titulo></div><p className="pn-apoio">Clique em um dia para usá-lo na comparação.</p><SerieUso dias={dias} de={[de < dias[0].data ? dias[0].data : de, A.data].sort()[0]} ate={[ate, B.data].sort()[1]} uso={u} jogo={ehJogo(dias, u)} S={S} marcas={[{ t: diaNum(A.data), nome: "Antes" }, { t: diaNum(B.data), nome: "Depois" }]} aoClicar={d => { if (!D.some(x => x.data === d) || d === A.data || d === B.data) return; filtrar(d > B.data ? { para: d, com: A.data } : { com: d, para: B.data }); }} /></section>}
      {semPar.length > 0 && <section className="pn-secao"><Titulo>Sem par, fora da comparação</Titulo><ul className="pn-sem-par">{semPar.map(([t, x]) => <li key={t}><b>{t}</b> {x}</li>)}</ul></section>}
    </Pagina></>;
}

function Testes({ rs, dias, plano }: Base) {
  const { e, filtrar, abrir } = useNav(), T = rs.filter(r => r.status !== "rodando"), S = sensoresDe(e.s), b = T.find((r, i) => i > 0 && r.id === e.tpara) ?? (T.length > 1 ? T.at(-1)! : null), a = b && (T.find(r => r.id === e.tcom && r.id < b.id) ?? T.findLast(r => r.id < b.id)!);
  const q = usePedido<Comparacao>(a && b ? `/api/comparar?de=${a.id}&para=${b.id}` : null), barra = (exportar: ReactNode) => <Barra campos={["fase", "s"]} dias={dias} plano={plano} efeito={plural(T.length, "teste para escolher", "testes para escolher")}>{exportar}</Barra>;
  const ultima = useUltima(q.dados && a && b ? { a, b, c: q.dados } : null), U = q.erro ? null : ultima, c = U?.c, A = U?.a ?? a, B = U?.b ?? b, comuns = c ? plano.filter(f => c.fases.some(x => x.fase === f)) : [], f = e.fase && comuns.includes(e.fase) ? e.fase : comuns.includes("cpu+gpu") ? "cpu+gpu" : comuns[0], sobre = useSobreposta(f ? A : null, f ? B : null, f ?? "");
  if (!a || !b || !A || !B) return <>{barra(<Exportar motivo="Ainda não há dois testes para comparar." relatorio={() => { throw new Error("sem dois testes"); }} />)}<Vazio modo="teste" titulo="Ainda não há dois testes para comparar." texto="A comparação aparece quando houver outro teste." /></>;
  const op = (l: Rodada[]): Op[] => [...l].reverse().map(r => ({ v: r.id, nome: quando(r), extra: concluir(r).selo }));
  const vale = (i: { fase: string; sensor: Sensor }) => S.includes(i.sensor) && (!e.fase || i.fase === e.fase), espera = !q.dados && !!U, V = c ? medidasDe(c).filter(vale) : [];
  const titulo = q.erro ? "Não deu para comparar agora." : c ? resumirTeste(A, c, vale).split(/(?<=\.) Em /)[0] : undefined, apoio = V.length ? [`Em ${plural(V.length, "comparação", "comparações")}, ${contar(V)}.`] : [];
  const exportar = <Exportar motivo={q.erro ? "Não deu para comparar agora." : !c || espera ? "Ainda comparando os testes." : f && !sobre.linhas && !sobre.erro ? "Ainda carregando as leituras." : null}
    relatorio={() => relatorioCompararTestes({ e, a: A, b: B, c: c!, S, sobreposta: f && sobre.linhas ? { fase: f, linhas: sobre.linhas } : null, titulo: titulo ?? "", apoio })} />;
  return <>{barra(exportar)}<Abertura baixa topo={<Modos modo="teste" />} espera="Comparando os testes…" titulo={titulo} resumo={<>{apoio.map(x => <p key={x}>{x}</p>)}{espera && <span className="sr-only" role="status">Comparando os testes…</span>}<Lados a={a.id} b={b.id} antes={op(T.filter(r => r.id < b.id))} depois={op(T.slice(1))} mudaA={v => filtrar({ tcom: v, tpara: b.id })} mudaB={v => filtrar({ tpara: v, tcom: a.id < v ? a.id : "" })} /><span className="pn-topo">{[a, b].map(r => <Button key={r.id} variant="ghost" size="sm" onClick={() => abrir({ v: "testes", r: r.id })}><Selo tom={concluir(r).tom}>{concluir(r).selo}</Selo>Ver teste de {quando(r)}</Button>)}</span></>} />
    <Pagina aria-busy={espera}>{!c ? !q.erro && <Espera texto="Comparando os testes…" /> : <><section className="pn-secao"><ConfrontoTestes a={A} b={B} c={c} S={S} so={e.fase} /></section>{f && <section className="pn-secao"><div className="pn-cab"><Titulo>{`${fase(f).nome}, segundo a segundo`}</Titulo></div><p className="pn-apoio">{e.fase === f ? "Os dois testes na mesma fase." : "Escolha outra em Fase do teste."}</p><Sobreposta a={A} b={B} id={f} S={S} {...sobre} /></section>}</>}</Pagina></>;
}
/** Todas as fases em comum. Usado aqui e no resultado de um teste. */
export function ConfrontoTestes({ a, b, c, S, so }: { a: Rodada; b: Rodada; c: Comparacao; S: Sensor[]; so?: string }) {
  const M = medidasDe(c).filter(i => !so || i.fase === so), fora = [...new Set([...a.fases, ...b.fases].map(f => f.fase))].filter(f => (!so || f === so) && !c.fases.some(x => x.fase === f)), inc = [...new Set(M.filter(i => i.parcial).map(i => i.fase))];
  const tem = (r: Rodada, f: string) => r.fases.some(x => x.fase === f);
  return <Confronto recolher={!so} titulo={<span className="pn-ic"><FlaskConical aria-hidden />{so ? fase(so).nome : "Todas as fases"} · média no fim da fase</span>} antes={{ nome: quando(a), sub: concluir(a).selo }} depois={{ nome: quando(b), sub: concluir(b).selo }} ambiente={c.ambiente} itens={linhas(M, S, i => ({ chave: `${i.fase}-${i.sensor}`, grupo: fase(i.fase).nome, aviso: i.parcial ? "fase incompleta" : undefined }))}
    frase={M.length ? undefined : so ? "Esta fase não pode ser comparada entre os dois testes." : "Estes dois testes não têm nenhuma fase para comparar."}
    pe={<>{inc.length > 0 && <p className="pn-nota">Fase incompleta em um dos testes: {lista(inc.map(f => fase(f).nome))}.</p>}{([[`Fases que o teste de ${quando(a)} não fez`, fora.filter(f => !tem(a, f))], [`Fases que o teste de ${quando(b)} não fez`, fora.filter(f => !tem(b, f))], ["Fases com poucas leituras ou que vieram depois de outra fase", fora.filter(f => tem(a, f) && tem(b, f))]] as const).filter(x => x[1].length).map(([t, l]) => <p key={t} className="pn-nota">{t}: {lista(l.map(f => fase(f).nome))}.</p>)}</>} />;
}
function useSobreposta(a: Rodada | null, b: Rodada | null, id: string) {
  const qa = usePedido<Detalhe>(a && `/api/rodada?id=${a.id}`), qb = usePedido<Detalhe>(b && `/api/rodada?id=${b.id}`);
  const linhas = useMemo(() => { if (!qa.dados || !qb.dados) return null; const m = new Map<number, Record<string, number>>(); for (const [d, k] of [[qa.dados, "a_"], [qb.dados, "d_"]] as const) { const q = d.leituras.filter(l => l.fase === id); for (const l of q) { const t = Math.round(l.t - q[0].t), o = m.get(t) ?? { t }; for (const s of SENSORES) if (l[s] != null) o[k + s] = l[s]; m.set(t, o); } }
    // segundos sem leitura em um dos dois repetem a ultima, por no maximo 3 s, para a linha nao virar pontos
    const l = [...m.values()].sort((x, y) => x.t - y.t); for (const k of ["a_", "d_"]) for (const s of SENSORES) { let u: number | undefined, tu = -9; for (const o of l) { if (o[k + s] != null) { u = o[k + s]; tu = o.t; } else if (u != null && o.t - tu <= 3) o[k + s] = u; } } return l; }, [qa.dados, qb.dados, id]);
  return { linhas, erro: !!(qa.erro || qb.erro) };
}
function Sobreposta({ a, b, id, S, linhas: dados, erro }: { a: Rodada; b: Rodada; id: string; S: Sensor[] } & ReturnType<typeof useSobreposta>) {
  if (erro) return <p className="pn-vazio">Não deu para carregar as leituras destes testes.</p>; if (!dados) return <Espera texto="Carregando as leituras…" />;
  const y = dominio(dados.flatMap(d => S.flatMap(s => [d["a_" + s], d["d_" + s]]))), cada = dados.length < 200 ? 5 : 10, fim = dados.at(-1)?.t ?? 1;
  return <Alternar grafico={<div className="pn-multiplos">{S.map(s => { const series = [{ chave: "a_" + s, nome: `Antes, ${quando(a)}`, cor: "var(--base)", tracejada: true }, { chave: "d_" + s, nome: `Depois, ${quando(b)}`, cor: `var(--${s})` }]; return <figure key={s} className="pn-quadro"><figcaption><h3>{NOME[s]}</h3><Legenda series={series} /></figcaption><Grafico dados={dados} series={series} y={y} unidade="°C" x={[0, Math.max(1, fim)]} eixo="teste" altura={210} limites={limitesDe([s])} sincronia="fase" rotulo={`${NOME[s]} na fase ${fase(id).nome}, a cada segundo, nos dois testes`} /></figure>; })}</div>}
    tabela={<><Tabela alta rotulo="Tabela de leituras" colunas={["Tempo", ...S.flatMap(s => [`${NOME[s]} antes, °C`, `${NOME[s]} depois, °C`])]} numericas={[1, 2, 3, 4, 5, 6]} linhas={dados.filter((_, i) => i % cada === 0).map(d => [tempo(d.t), ...S.flatMap(s => [valor(d["a_" + s], 0), valor(d["d_" + s], 0)])])} /><p className="pn-nota">Mostra uma leitura a cada {cada}.</p></>} />;
}
