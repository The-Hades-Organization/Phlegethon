import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, CalendarDays, Dices, FlaskConical, GitCompareArrows, LoaderCircle, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WarmTooltipGroup } from "@/components/WarmTooltip";
import { DEMO, type Dia, type Lista, type Rodada } from "@/lib/api";
import { Agora, BotaoIniciar, DialogoIniciar, type EstadoTeste } from "./agora";
import { Comparar } from "./comparar";
import { Abertura, Brilho } from "./comuns";
import { DiasLista, UmDia } from "./dias";
import { Ctx, Sentido, urlDe, useEstado, usePedido, useSentido, type Vista } from "./estado";
import { BotaoMovimento, Fundos } from "./fundos";
import { definirLimites, definirLocal, ddmm, ddmmaaaa, fase } from "./texto";
import { BarraAbas } from "./pecas";
import { AvisoFim, Resultado, Rever, TestesLista } from "./testes";
import "./painel.css";

const ABAS: [Vista, string, LucideIcon][] = [["dias", "Dias", CalendarDays], ["comparar", "Comparar", GitCompareArrows], ["testes", "Testes", FlaskConical], ["agora", "Agora", Activity]];
const semIniciar = () => { const q = new URLSearchParams(location.search); if (!q.has("iniciar")) return; q.delete("iniciar"); history.replaceState(null, "", location.pathname + (q.size ? `?${q}` : "")); };

export default function Painel() {
  const nav = useEstado(), { e, abrir } = nav, sentido = useSentido(e), [dialogo, setDialogo] = useState(() => new URLSearchParams(location.search).get("iniciar") === "1"), [seguindo, seguir] = useState<string | null>(null);
  const tq = usePedido<EstadoTeste>(DEMO ? null : "/api/teste", dialogo || e.v === "agora" ? 5000 : 15000), t = tq.dados;
  const lista = usePedido<Lista>("/api/rodadas", t?.rodando ? 30000 : undefined), diq = usePedido<Dia[]>("/api/dias", DEMO ? undefined : 120000), rs = useMemo(() => lista.dados?.rodadas ?? [], [lista.dados]), dias = useMemo(() => diq.dados ?? [], [diq.dados]), plano = lista.dados?.fases ?? [], ids = plano.map(p => p[0]);
  // o servico diz qual teste roda; sem ele, vale o status do proprio registro
  const atual: Rodada | { id: string } | null = DEMO ? null : t ? (t.rodando && t.id ? { id: t.id } : null) : rs.find(r => r.status === "rodando") ?? null, rodando = !!t?.rodando || !!atual;
  useEffect(() => { if (atual) seguir(atual.id); }, [atual?.id]);
  const recarrega = lista.denovo; useEffect(() => { if (seguindo && !rodando) recarrega(); }, [seguindo, rodando]);
  const acabou = !rodando && seguindo ? rs.find(r => r.id === seguindo && r.status !== "rodando") ?? null : null, r = rs.find(x => x.id === e.r && x.status !== "rodando"), d = dias.find(x => x.data === e.dia);
  if (lista.dados) { definirLocal(lista.dados.local); definirLimites(lista.dados.limites); } // antes dos filhos, que leem os dois
  const titulo = `${DEMO ? "(Simulado) " : ""}Phlegethon`; useEffect(() => { document.title = titulo; }, [titulo]);
  const fecha = useCallback(() => { setDialogo(false); semIniciar(); }, []), pronto = !!lista.dados && !!diq.dados, erro = lista.erro ?? diq.erro, base = { dias, rs, plano: ids }, acao = <BotaoIniciar t={t} abrir={() => setDialogo(true)} />;
  const troca = (v: string) => abrir({ v, dia: "", r: "", rever: "", ...(v !== "comparar" ? { com: "", para: "", tcom: "", tpara: "" } : {}) });
  const abas = <nav className="pn-nav" aria-label="Partes do painel"><BarraAbas rotulo="Partes do painel" valor={e.v} trocar={v => { if (v !== e.v || e.dia || e.r) troca(v); }} abas={ABAS.map(([v, nome, icone]) => ({ v, nome, icone, ponto: v === "agora" && rodando ? "teste em andamento" : undefined }))} /></nav>;

  return <Ctx.Provider value={nav}><Sentido.Provider value={sentido}><WarmTooltipGroup delay={250}><div className="pn pn-raiz" data-demo={DEMO || undefined}>
    {DEMO && <aside className="pn-demo" role="note"><Dices aria-hidden /><p><b>Dados simulados{dias.length > 0 && <span className="lg">, {ddmm(dias[0].data)} a {ddmmaaaa(dias.at(-1)!.data)}</span>}.</b> <span className="lg">As leituras, os usos e os testes foram inventados para demonstrar o painel. </span>Nada foi medido na sua máquina.</p><a href={urlDe({ ...e, dia: "", r: "", com: "", para: "", tcom: "", tpara: "", rever: "" }, false)}>Ver dados reais</a></aside>}
    <div className="pn-barra"><strong style={{ display: "inline-flex", alignItems: "center", gap: 10 }}><img src="/phlegethon.svg" alt="" width={28} height={28} />Phlegethon</strong>{abas}<BotaoMovimento /></div>
    {rodando && e.v !== "agora" && <div className="pn-aviso" role="status"><LoaderCircle aria-hidden /><Brilho>{`Teste em andamento${t?.fase ? `, fase ${fase(t.fase).nome}` : ""}.`}</Brilho><Button size="sm" onClick={() => troca("agora")}>Acompanhar</Button></div>}
    <Fundos aba={e.v as Vista} semCanvas={rodando} />
    <main>
      {erro && <div className="pn-erro" role="alert"><p><b>{pronto ? "Não deu para atualizar. Estes são os últimos dados carregados." : "Não deu para carregar os dados."}</b> {!pronto && "O serviço do painel não respondeu como esperado. O comando “phlegethon open” inicia o serviço."}</p><Button variant="outline" onClick={() => { lista.denovo(); diq.denovo(); }}>Tentar de novo</Button><details><summary>Detalhes técnicos</summary>{erro}</details></div>}
      {!pronto ? !erro && <Abertura /> : e.v === "agora" ? <Agora {...base} plano={plano} t={t} atual={atual} acabou={acabou} denovo={tq.denovo} iniciar={() => setDialogo(true)} />
        : e.v === "testes" ? (r ? (e.rever ? <Rever key={r.id} {...base} plano={plano} r={r} /> : <Resultado key={r.id} {...base} plano={plano} r={r} />) : <TestesLista {...base} plano={plano} acao={acao} />)
        : !dias.length ? <Abertura titulo="Ainda não há nenhum dia medido." resumo={<><p>O primeiro dia aparece aqui depois de um minuto de medição. Se a máquina está ligada há mais tempo que isso, confira se o serviço phlegethon-coletor está rodando.</p><p><a href="?demo=1">Ver exemplo com dados simulados</a></p></>} />
        : e.v === "comparar" ? <Comparar {...base} /> : d ? <UmDia key={d.data} {...base} d={d} /> : <DiasLista {...base} />}
    </main>
    <AvisoFim r={e.v === "agora" || e.r === acabou?.id ? null : acabou} ver={id => abrir({ v: "testes", r: id })} />
    <DialogoIniciar t={t} limites={lista.dados?.limites} aberto={dialogo} fechar={fecha} comecou={() => { tq.denovo(); troca("agora"); }} />
  </div></WarmTooltipGroup></Sentido.Provider></Ctx.Provider>;
}
