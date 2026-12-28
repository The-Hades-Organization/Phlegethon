import { useEffect, useState } from "react";
import { HardDrive, LoaderCircle, MemoryStick, Play, Square, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DEMO, type Detalhe, type Dia, type Rodada } from "@/lib/api";
import { Abertura, Maximas, Pagina } from "./comuns";
import { linhaDe, quadros } from "./dias";
import { useNav, usePedido } from "./estado";
import { Barra } from "./filtro";
import { Alternar, dominio, Espera, Grafico, ICONE_SENSOR, Legenda, type Linha, Tabela, valor } from "./pecas";
import { concluir } from "./regras";
import { dataHora, ddmm, fase, graus, hora, LIMITE, lista, minutoDe, NB, NOME, nomeApp, num, quando, SENSORES, sensoresDe } from "./texto";
import { Andamento, picosAgora } from "./testes";

/* ---------- iniciar e parar ---------- */
export type EstadoTeste = { permitido: boolean; motivo?: string; rodando: boolean; id?: string; fase?: string; jogoAberto?: string | null };
/** Unico lugar que faz POST. O servidor exige o cabecalho e responde o motivo em texto. */
async function manda(o: "iniciar" | "parar"): Promise<string | null> {
  try { const r = await fetch(`/api/teste/${o}`, { method: "POST", headers: { "X-Painel": "1" } }); return r.ok ? null : (await r.text()) || `O serviço recusou o pedido (${r.status}).`; } catch { return "O serviço do painel não respondeu. O comando “phlegethon open” inicia o serviço."; }
}
export function porqueNao(t: EstadoTeste | undefined): string | null {
  if (DEMO) return "Com dados simulados não dá para iniciar um teste."; if (!t) return "Ainda não dá para iniciar o teste por aqui."; if (t.rodando) return "Já há um teste em andamento."; return t.permitido ? null : t.motivo ?? "Ainda não dá para iniciar o teste por aqui.";
}
export function BotaoIniciar({ t, abrir }: { t: EstadoTeste | undefined; abrir: () => void }) { const p = porqueNao(t); return <span className="pn-iniciar">{p && <span id="pn-ini">{p}</span>}<Button disabled={!!p} aria-describedby={p ? "pn-ini" : undefined} onClick={abrir}><Play aria-hidden />Iniciar teste</Button></span>; }
export function DialogoIniciar({ t, aberto, fechar, comecou }: { t: EstadoTeste | undefined; aberto: boolean; fechar: () => void; comecou: () => void }) {
  const [ciente, set] = useState(false), [erro, setErro] = useState<string | null>(null), [indo, ir] = useState(false), p = porqueNao(t), jogo = t?.jogoAberto ? nomeApp(t.jogoAberto) : null;
  useEffect(() => { if (aberto) { set(false); setErro(null); } }, [aberto]);
  useEffect(() => { set(false); }, [jogo]);
  const vai = async () => { ir(true); const e = await manda("iniciar"); ir(false); if (e) setErro(e); else { fechar(); comecou(); } };
  return <Dialog open={aberto} onOpenChange={o => { if (!o) fechar(); }}><DialogContent className="pn pn-dialogo" showCloseButton={false}><DialogTitle>Iniciar o teste de carga?</DialogTitle><DialogDescription>Dura cerca de 20 minutos e força a CPU e a GPU ao máximo. A máquina fica lenta e pode travar.</DialogDescription>
    <ul><li>Salve seu trabalho e feche os jogos.</li><li>Fique perto do PC até o fim.</li><li><b>Desligue pela tomada</b> se houver cheiro de queimado, estalo ou plugue quente.</li><li>O teste para sozinho se a CPU ou o SSD chegarem ao limite ({LIMITE.cpu} e {LIMITE.ssd} °C) ou se a GPU passar de {LIMITE.gpu} °C.</li></ul>
    {jogo && !p && <label className="pn-alerta"><TriangleAlert aria-hidden /><span><b>{jogo} está aberto.</b> O jogo muda o resultado e aumenta a carga.<span className="ch"><input type="checkbox" checked={ciente} onChange={e => set(e.target.checked)} />Iniciar mesmo com o jogo aberto</span></span></label>}
    {p && <p className="pn-alerta"><TriangleAlert aria-hidden /><span>{p}</span></p>}{erro && <p className="pn-alerta" role="alert"><TriangleAlert aria-hidden /><span>O teste não começou. {erro}</span></p>}
    <div className="pn-dialogo-pe"><Button variant="outline" onClick={fechar}>{p ? "Fechar" : "Agora não"}</Button><Button disabled={!!p || indo || (!!jogo && !ciente)} onClick={vai}>{indo ? <LoaderCircle aria-hidden /> : <Play aria-hidden />}{indo ? "Iniciando…" : "Iniciar teste"}</Button></div></DialogContent></Dialog>;
}
function BotaoParar({ depois }: { depois: () => void }) {
  const [c, set] = useState(false), [erro, setErro] = useState<string | null>(null), [indo, ir] = useState(false);
  return <span className="pn-controles">{!c ? <Button variant="outline" onClick={() => set(true)}><Square aria-hidden />Parar teste</Button> : <><span>Parar agora? O teste fica sem conclusão.</span><Button disabled={indo} onClick={async () => { ir(true); const e = await manda("parar"); ir(false); setErro(e); if (!e) { set(false); depois(); } }}><Square aria-hidden />{indo ? "Parando…" : "Sim, parar"}</Button><Button variant="ghost" onClick={() => set(false)}>Continuar o teste</Button></>}{erro && <span role="alert">Não deu para parar. {erro}</span>}</span>;
}

/* ---------- agora ---------- */
type Base = { dias: Dia[]; rs: Rodada[]; plano: [string, number][]; t: EstadoTeste | undefined; atual: Rodada | { id: string } | null; acabou: Rodada | null; denovo: () => void; iniciar: () => void };
export function Agora(p: Base) { return p.t?.rodando || p.atual ? <Teste {...p} /> : <Maquina {...p} />; }
function Teste({ dias, plano, atual, denovo }: Base) {
  const { e } = useNav(), q = usePedido<Detalhe>(atual ? `/api/rodada?id=${atual.id}` : null, 2000), S = sensoresDe(e.s), L = q.dados?.leituras ?? [], a = L.at(-1), n = plano.length - new Set(L.map(l => l.fase)).size;
  return <><Barra campos={["s"]} dias={dias} plano={[]} /><Abertura semFundo titulo={a ? `Teste em andamento: ${fase(a.fase).nome}. ${n <= 0 ? "É a última fase." : n === 1 ? "Depois desta, falta 1 fase." : `Depois desta, faltam ${n} fases.`}` : "Teste em andamento. Esperando a primeira leitura."} resumo={<><p>Fique perto do PC. {q.dados && `Começou em ${quando(q.dados.resumo)}.`}{q.erro && L.length > 0 && " Não deu para atualizar. Estes são os últimos dados carregados."}</p><BotaoParar depois={denovo} /></>} lado={<Maximas vivo rola titulo="Leitura agora" S={S} picos={picosAgora(a)} w={{ v: a?.gpuW ?? null }} />} />
    <Pagina>{q.dados && a ? <Andamento aoVivo L={L} r={q.dados.resumo} plano={plano} S={S} /> : <Espera texto="Esperando as leituras do teste…" />}</Pagina></>;
}
type Amostra = { ts: number } & Record<string, number | null>;
function Maquina({ dias, t, acabou, iniciar }: Base) {
  const { e, abrir } = useNav(), q = usePedido<Amostra[]>("/api/agora", DEMO ? undefined : 5000), A = q.dados ?? [], a = A.at(-1), S = sensoresDe(e.s), h = a ? dataHora(a.ts) : "", velho = !DEMO && !!a && Date.now() / 1000 - a.ts > 60;
  const acao = <BotaoIniciar t={t} abrir={iniciar} />, u = !DEMO && t?.jogoAberto ? nomeApp(t.jogoAberto) : null;
  const perto = a && SENSORES.filter(s => a[`${s}_c`] != null).sort((x, y) => LIMITE[x] - a[`${x}_c`]! - (LIMITE[y] - a[`${y}_c`]!))[0], alta = a ? SENSORES.filter(s => (a[`${s}_c`] ?? 0) >= (s === "ssd" ? 70 : 80)) : [];
  const D: Linha[] = A.map(m => linhaDe(m, minutoDe(dataHora(m.ts)))), Q = quadros(e.s), cols = Q.flatMap(z => z.series.map(s => ({ ...s, un: z.unidade })));
  const v = (k: string, un: string, c = 0, div = 1) => (a?.[k] == null ? <span className="pn-falta">sem leitura</span> : <b>{num(a[k]! / div, c)}{un === "%" ? "%" : `${NB}${un}`}</b>);
  const quando_ = !a ? "" : DEMO ? `Última leitura simulada: ${ddmm(h)} às ${h.slice(11, 19)}.` : velho ? `Última leitura em ${ddmm(h)} às ${hora(h)}. O serviço phlegethon-coletor pode estar parado.` : `Leitura das ${h.slice(11, 19)}.`;
  const bloco = (I: typeof HardDrive, nome: string, cor: string | undefined, L: [string, React.ReactNode][]) => <div className="pn-bloco" key={nome}><h3 className="pn-ic"><I aria-hidden style={{ color: cor }} />{nome}</h3><dl>{L.map(([r, x]) => <div key={r}><dt>{r}</dt><dd>{x}</dd></div>)}</dl></div>;
  const mostra = (s: string) => !e.s || e.s === s;
  return <><Barra campos={["s"]} dias={dias} plano={[]} memoria>{acao}</Barra>
    <Abertura vivo titulo={q.erro && !a ? "Não deu para carregar a leitura atual." : !a ? (q.dados ? "Ainda não há nenhuma leitura." : undefined) : !perto ? (velho || DEMO ? "A última leitura não tem temperatura." : "Agora, nenhum sensor de temperatura respondeu.") : velho || DEMO ? `Na última leitura, ${lista(SENSORES.filter(s => a[`${s}_c`] != null).map(s => `${NOME[s]} a ${graus(a[`${s}_c`]!)}`))}.` : alta.length ? `Agora, ${lista(alta.map(s => `${NOME[s]} a ${graus(a[`${s}_c`]!)}`))}: temperatura alta.` : `Agora, tudo abaixo da temperatura alta. ${perto ? `O mais perto do limite é ${perto === "ssd" ? "o SSD" : `a ${NOME[perto]}`}, a ${graus(LIMITE[perto] - a[`${perto}_c`]!)} dele.` : ""}`}
      resumo={<><p>{quando_}{u ? ` ${u} está aberto.` : ""}</p>{acabou && <p className="pn-topo">O teste terminou: {concluir(acabou).selo.toLowerCase()}. <Button onClick={() => abrir({ v: "testes", r: acabou.id })}>Ver o resultado do teste</Button></p>}</>}
      lado={a && <Maximas vivo rola titulo={velho || DEMO ? "Última leitura" : "Leitura agora"} S={S} picos={{ cpu: { v: a.cpu_c }, gpu: { v: a.gpu_c }, ssd: { v: a.ssd_c } }} w={{ v: a.gpu_w }} />} />
    {a && <Pagina><section className="pn-blocos" aria-label="Componentes">
      {mostra("cpu") && bloco(ICONE_SENSOR.cpu, "CPU", "var(--cpu)", [["Temperatura", v("cpu_c", "°C", 1)], ["Uso", v("cpu_uso", "%")], ["Consumo", v("apu_w", "W")]])}{mostra("gpu") && bloco(ICONE_SENSOR.gpu, "GPU", "var(--gpu)", [["Temperatura", v("gpu_c", "°C", 1)], ["Uso", v("gpu_uso", "%")], ["Consumo", v("gpu_w", "W")]])}
      {mostra("ssd") && bloco(HardDrive, "SSD", "var(--ssd)", [["Temperatura", v("ssd_c", "°C", 1)], ["Leitura", v("ssd_lido_kbs", "MB/s", 1, 1024)], ["Escrita", v("ssd_escrito_kbs", "MB/s", 1, 1024)]])}{mostra("ram") && bloco(MemoryStick, "Memória", undefined, [["Em uso", v("ram_mb", "GB", 1, 1024)], ["Swap (comprimida na RAM)", v("swap_mb", "GB", 1, 1024)]])}</section>
      <section className="pn-secao"><div className="pn-cab"><h2>{A.length > 1 ? `Últimos ${Math.max(1, Math.round((a.ts - A[0].ts) / 60))} minutos` : "Última leitura"}</h2></div>
        {A.length > 1 && <Alternar grafico={Q.map((z, n) => <figure key={z.titulo} className="pn-quadro"><figcaption><h3>{z.titulo}</h3>{z.series.length > 1 && <Legenda series={z.series} />}</figcaption><Grafico dados={D} series={z.series} y={z.y ?? dominio(D.flatMap(l => z.series.map(s => l[s.chave] as number)), true)} unidade={z.unidade} x={[Number(D[0].t), Number(D.at(-1)!.t)]} eixo="relogio" limites={z.limites} altura={n ? 170 : 300} sincronia="agora" rotulo={`${z.titulo}, últimas leituras`} /></figure>)}
          tabela={<Tabela alta rotulo="Últimas leituras" colunas={["Hora", ...cols.map(s => `${s.nome}, ${s.un}`)]} numericas={cols.map((_, n) => n + 1)} linhas={[...A].reverse().map((m, i) => [dataHora(m.ts).slice(11, 19), ...cols.map(s => valor(D[D.length - 1 - i][s.chave] as number | null, s.un === "W" || s.un === "%" ? 0 : 1))])} />} />}</section></Pagina>}</>;
}
