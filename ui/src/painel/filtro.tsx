import { type ReactNode, useState } from "react";
import { ArrowLeftRight, CalendarRange, Dices, FlaskConical, FunnelX, Layers, type LucideIcon, SlidersHorizontal, Thermometer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DEMO, type Dia } from "@/lib/api";
import { type Estado, urlDe, useMidia, useNav } from "./estado";
import { ICONE_SENSOR, iconeUso } from "./pecas";
import { janela, usosDe } from "./regras";
import { ddmm, fase, nomeApp, NOME, nomeUso, plural, SENSORES } from "./texto";

type Opcao = { v: string; nome: string; icone?: LucideIcon; extra?: string; fora?: boolean };
type Grupo = { titulo?: string; itens: Opcao[] };
/** Seletor de uma opcao. `ativo` = fora do padrao: preenchido, com o valor escrito e um X proprio. */
export function Campo({ icone: I, rotulo, valor, texto, grupos, mudar, ativo, limpar, largo }: { icone?: LucideIcon; rotulo: string; valor: string; texto: string; grupos: Grupo[]; mudar: (v: string) => void; ativo?: boolean; limpar?: () => void; largo?: boolean }) {
  return <div className="pn-campo" data-ativo={ativo || undefined} data-largo={largo || undefined}>
    <Select value={valor || "_"} onValueChange={v => v != null && mudar(v === "_" ? "" : String(v))}>
      <SelectTrigger aria-label={`${rotulo}: ${texto}`}>{I && <I aria-hidden />}<SelectValue>{() => <><span className="r">{rotulo}</span><span className="t">{texto}</span></>}</SelectValue></SelectTrigger>
      <SelectContent className="pn pn-pop" alignItemWithTrigger={false} align="start">{grupos.filter(g => g.itens.length).map((g, i) => <SelectGroup key={g.titulo ?? i}>{i > 0 && <SelectSeparator />}{g.titulo && <SelectLabel>{g.titulo}</SelectLabel>}
        {g.itens.map(o => <SelectItem key={o.v || "_"} value={o.v || "_"} disabled={o.fora}>{o.icone && <o.icone aria-hidden />}<span>{o.nome}</span>{o.extra && <span className="x">{o.extra}</span>}</SelectItem>)}</SelectGroup>)}</SelectContent>
    </Select>
    {ativo && limpar && <button type="button" className="pn-tira" aria-label={`Tirar filtro ${rotulo}: ${texto}`} onClick={limpar}><X aria-hidden /></button>}
  </div>;
}
const PERIODOS: Record<string, string> = { 7: "Últimos 7 dias", 30: "Últimos 30 dias", 90: "Últimos 90 dias", tudo: "Todo o período" };
const SENS: Record<string, string> = { cpu: "CPU", gpu: "GPU", ssd: "SSD", ram: "Memória" };
export type Qual = "p" | "uso" | "fase" | "s" | "com" | "tcom";
export type Contra = { itens: Opcao[]; padrao: string };
const PADRAO: Partial<Estado> = { p: "7", uso: "", s: "", fase: "", com: "", tcom: "" };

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
  if (!ks.length && !children) return null;
  return <div className="pn-filtros" role="group" aria-label="Filtros"><div className="pn-filtros-dentro">
    {estreito ? ks.length > 0 && <div className="pn-filtros-cel"><Sheet open={aberta} onOpenChange={abre}><SheetTrigger render={<Button variant="outline" />}><SlidersHorizontal aria-hidden />Filtros{ativos.length ? ` (${ativos.length})` : ""}</SheetTrigger>
      <SheetContent side="bottom" className="pn pn-folha" showCloseButton={false}><SheetHeader><SheetTitle>Filtros</SheetTitle><SheetDescription>{efeito ?? "Valem para a tela aberta e ficam guardados ao trocar de aba."}</SheetDescription></SheetHeader><div className="pn-folha-campos">{ks.map(k => feito[k].no)}{datas}</div><div className="pn-folha-pe">{limpa}<Button onClick={() => abre(false)}>Ver resultado</Button></div></SheetContent></Sheet>
      {ativos.map(k => <span key={k} className="pn-etiqueta">{feito[k].texto}<button type="button" aria-label={`Tirar filtro ${feito[k].texto}`} onClick={() => filtrar({ [k]: PADRAO[k] })}><X aria-hidden /></button></span>)}</div>
      : <>{ks.map(k => feito[k].no)}{datas}{limpa}</>}
    <span className="pn-efeito" aria-live="polite">{efeito}</span>{children && <span className="pn-filtros-fim">{children}</span>}
  </div></div>;
}
