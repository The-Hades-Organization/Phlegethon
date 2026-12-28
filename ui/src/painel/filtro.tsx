import { type ReactNode, useMemo, useState } from "react";
import { ArrowLeftRight, CalendarRange, Dices, FlaskConical, FunnelX, Layers, type LucideIcon, SlidersHorizontal, Thermometer, X } from "lucide-react";
import GlideSelect from "@/components/GlideSelect";
import TrimRange from "@/components/TrimRange";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DEMO, type Dia } from "@/lib/api";
import { type Estado, urlDe, useMidia, useNav } from "./estado";
import { ICONE_SENSOR, iconeUso } from "./pecas";
import { janela, maximaDe, usosDe } from "./regras";
import { ddmm, ddmmaaaa, fase, nomeApp, NOME, nomeUso, plural, SENSORES, somaDias } from "./texto";

type Opcao = { v: string; nome: string; icone?: LucideIcon; extra?: string; fora?: boolean };
type Grupo = { titulo?: string; itens: Opcao[] };
/** Seletor de uma opcao. `ativo` = fora do padrao: preenchido, com o valor escrito e um X proprio. */
export function Campo({ icone: I, rotulo, valor, texto, grupos, mudar, ativo, limpar, largo }: { icone?: LucideIcon; rotulo: string; valor: string; texto: string; grupos: Grupo[]; mudar: (v: string) => void; ativo?: boolean; limpar?: () => void; largo?: boolean }) {
  return <div className="pn-campo" data-ativo={ativo || undefined} data-largo={largo || undefined}>
    <GlideSelect value={valor} onChange={mudar} ariaLabel={`${rotulo}: ${texto}`} icon={I} prefix={rotulo} text={texto} popupClassName="pn pn-pop" groups={grupos.map(g => ({ title: g.titulo, items: g.itens.map(o => ({ value: o.v, label: o.nome, icon: o.icone, tag: o.extra, disabled: o.fora })) }))} />
    {ativo && limpar && <button type="button" className="pn-tira" aria-label={`Tirar filtro ${rotulo}: ${texto}`} onClick={limpar}><X aria-hidden /></button>}
  </div>;
}
const PERIODOS: Record<string, string> = { 7: "Últimos 7 dias", 30: "Últimos 30 dias", 90: "Últimos 90 dias", tudo: "Todo o período" };
const SENS: Record<string, string> = { cpu: "CPU", gpu: "GPU", ssd: "SSD", ram: "Memória" };
export type Qual = "p" | "uso" | "fase" | "s" | "com" | "tcom";
export type Contra = { itens: Opcao[]; padrao: string };
const PADRAO: Partial<Estado> = { p: "7", uso: "", s: "", fase: "", com: "", tcom: "" };

/** Datas livres sobre os dias medidos: cada barra e a maxima de CPU ou GPU do dia, de 0 a 100 °C. As datas exatas continuam nos campos da barra. */
function FaixaDias({ dias, p, mudar }: { dias: Dia[]; p: string; mudar: (p: string) => void }) {
  const todos = useMemo(() => { const m = new Map(dias.map(d => [d.data, d])), l: { data: string; v: number | null }[] = []; for (let x = dias[0]?.data; x && x <= dias.at(-1)!.data && l.length < 4000; x = somaDias(x, 1)) { const d = m.get(x), v = d ? [maximaDe(d, "cpu"), maximaDe(d, "gpu")].filter(k => k != null) : []; l.push({ data: x, v: v.length ? Math.max(...v) / 100 : null }); } return l; }, [dias]);
  const [de, ate] = p.split(".."), i = todos.findIndex(d => d.data >= de), j = todos.findLastIndex(d => d.data <= ate);
  if (todos.length < 2) return null;
  return <TrimRange samples={todos.map(d => d.v)} value={[i < 0 ? todos.length - 1 : i, Math.max(0, j)]} onCommit={([a, b]) => mudar(`${todos[a].data}..${todos[b].data}`)} format={n => ddmmaaaa(todos[n].data)} ariaLabel="Período" startLabel="Primeiro dia" endLabel="Último dia"
    header={([a, b]) => <><b>{ddmm(todos[a].data)} a {ddmm(todos[b].data)}</b><span>{plural(b - a + 1, "dia", "dias")}</span><small>Barras: máxima de CPU ou GPU em cada dia</small></>} />;
}
/** A barra unica. Mostra so os campos que valem na tela; os outros continuam guardados na URL. */
export function Barra({ campos, dias, plano, contra, efeito, memoria, usoAuto, children }: { campos: Qual[]; dias: Dia[]; plano: string[]; contra?: Contra; efeito?: ReactNode; memoria?: boolean; usoAuto?: string; children?: ReactNode }) {
  const { e, filtrar } = useNav(), estreito = useMidia("(max-width: 760px)"), [aberta, abre] = useState(false);
  const livre = e.p.includes(".."), ref = dias.at(-1)?.data ?? "", usos = usosDe(dias), s = e.s === "ram" && !memoria ? "" : e.s;
  const feito: Record<Qual, { ativo: boolean; texto: string; no: ReactNode }> = {} as never;
  const poe = (k: Qual, icone: LucideIcon, rotulo: string, valor: string, texto: string, grupos: Grupo[], mudar?: (v: string) => void) => {
    const ativo = valor !== PADRAO[k];
    feito[k] = { ativo, texto, no: <Campo key={k} icone={icone} rotulo={rotulo} valor={valor} texto={texto} grupos={grupos} ativo={ativo} mudar={mudar ?? (v => filtrar({ [k]: v }))} limpar={() => filtrar({ [k]: PADRAO[k] })} largo={estreito} /> };
  };
  for (const k of campos) {
    if (k === "p") poe("p", CalendarRange, "Período", livre ? "livre" : e.p, livre ? e.p.split("..").map(ddmm).join(" a ") : PERIODOS[e.p] ?? e.p, [{ itens: [...["7", "30", "90", "tudo"].map(v => ({ v, nome: PERIODOS[v] })), { v: "livre", nome: "Escolher datas" }] }, { itens: DEMO ? [] : [{ v: "demo", nome: "Ver exemplo com dados simulados", icone: Dices }] }],
      v => { if (v === "demo") location.assign(urlDe({ v: e.v }, true)); else if (v !== "livre") filtrar({ p: v }); else if (dias.length) filtrar({ p: janela(e.p, ref, dias[0].data).join("..") }); });
    if (k === "uso") poe("uso", Layers, "Uso", e.uso, e.uso || usoAuto ? nomeUso(e.uso || usoAuto!) : "Todos", [{ itens: [{ v: "", nome: usoAuto ? "O mais comum no período" : "Todos" }, { v: "ocioso", nome: "Em repouso", icone: iconeUso("ocioso"), extra: plural(dias.filter(d => d.ocioso).length, "dia", "dias") }] },
      ...([["Jogos", true], ["Apps", false]] as const).map(([titulo, j]) => ({ titulo, itens: usos.filter(u => u.jogo === j).slice(0, 25).map(u => ({ v: u.app, nome: nomeApp(u.app), icone: iconeUso(u.app, j ? "jogo" : dias.flatMap(d => d.usos).find(x => x.app === u.app)?.categoria ?? undefined), extra: plural(u.dias, "dia", "dias") })) }))]);
    if (k === "fase") poe("fase", FlaskConical, "Fase do teste", e.fase, e.fase ? fase(e.fase).nome : "Todas", [{ itens: [{ v: "", nome: "Todas" }, ...plano.map(f => ({ v: f, nome: fase(f).nome }))] }]);
    if (k === "s") poe("s", Thermometer, "Sensor", s, s ? SENS[s] : "Todos", [{ itens: [{ v: "", nome: "Todos" }, ...SENSORES.map(x => ({ v: x, nome: NOME[x], icone: ICONE_SENSOR[x] })), ...(memoria ? [{ v: "ram", nome: "Memória", icone: ICONE_SENSOR.ram }] : [])] }]);
    if ((k === "com" || k === "tcom") && contra) { const v = contra.itens.some(o => o.v === e[k]) ? e[k] : ""; poe(k, ArrowLeftRight, "Comparar com", v, contra.itens.find(o => o.v === v)?.nome ?? contra.padrao, [{ itens: [{ v: "", nome: contra.padrao }, ...contra.itens] }]); }
  }
  const ks = campos.filter(k => feito[k]), ativos = ks.filter(k => feito[k].ativo), limpa = ativos.length > 0 && <Button variant="ghost" onClick={() => filtrar(PADRAO)}><FunnelX aria-hidden />Limpar filtros</Button>;
  const datas = campos.includes("p") && livre && <span className="pn-datas">{(["De", "Até"] as const).map((r, i) => { const v = e.p.split(".."); return <label key={r}>{r}<input type="date" value={v[i]} max={ref} onChange={ev => { const n = ev.target.value; if (!n) return; const w = [...v]; w[i] = n; filtrar({ p: w.join("..") }); }} /></label>; })}</span>;
  const faixa = datas && <FaixaDias dias={dias} p={e.p} mudar={p => filtrar({ p })} />;
  if (!ks.length && !children) return null;
  return <><div className="pn-filtros" role="group" aria-label="Filtros"><div className="pn-filtros-dentro">
    {estreito ? ks.length > 0 && <div className="pn-filtros-cel"><Sheet open={aberta} onOpenChange={abre}><SheetTrigger render={<Button variant="outline" />}><SlidersHorizontal aria-hidden />Filtros{ativos.length ? ` (${ativos.length})` : ""}</SheetTrigger>
      <SheetContent side="bottom" className="pn pn-folha" showCloseButton={false}><SheetHeader><SheetTitle>Filtros</SheetTitle><SheetDescription>{efeito ?? "Valem para a tela aberta e ficam guardados ao trocar de aba."}</SheetDescription></SheetHeader><div className="pn-folha-campos">{ks.map(k => feito[k].no)}{datas}{faixa}</div><div className="pn-folha-pe">{limpa}<Button onClick={() => abre(false)}>Ver resultado</Button></div></SheetContent></Sheet>
      {ativos.map(k => <span key={k} className="pn-etiqueta">{feito[k].texto}<button type="button" aria-label={`Tirar filtro ${feito[k].texto}`} onClick={() => filtrar({ [k]: PADRAO[k] })}><X aria-hidden /></button></span>)}</div>
      : <>{ks.map(k => feito[k].no)}{datas}{limpa}</>}
    <span className="pn-efeito" aria-live="polite">{efeito}</span>{children && <span className="pn-filtros-fim">{children}</span>}
  </div></div>{!estreito && faixa && <div className="pn-periodo">{faixa}</div>}</>;
}
