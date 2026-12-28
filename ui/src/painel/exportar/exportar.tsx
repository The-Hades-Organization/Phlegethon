import { useEffect, useRef, useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { Check, Download, FileBraces, FileSpreadsheet, FileText, LoaderCircle, type LucideIcon, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { baixar, type Formato, gerar } from "./arquivo";
import type { Relatorio } from "./modelo";
import "./exportar.css";

const FORMATOS: { f: Formato; nome: string; para: string; I: LucideIcon }[] = [
  { f: "pdf", nome: "PDF", para: "Para ler, imprimir ou enviar", I: FileText }, { f: "csv", nome: "CSV", para: "A tabela principal, para planilhas", I: FileSpreadsheet }, { f: "json", nome: "JSON", para: "Tudo, para programas", I: FileBraces },
];
type Situacao = { s: "parado" } | { s: "gerando" | "pronto" | "erro"; f: Formato };
const nomeDe = (f: Formato) => f.toUpperCase();

/** Baixa o que esta na tela. `relatorio` so roda no clique; `motivo` desativa e diz por que. */
export function Exportar({ relatorio, motivo }: { relatorio: () => Relatorio | Promise<Relatorio>; motivo?: string | null }) {
  const [x, set] = useState<Situacao>({ s: "parado" }), vivo = useRef(true), gatilho = useRef<HTMLButtonElement>(null), gerando = x.s === "gerando";
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);
  useEffect(() => { if (x.s !== "pronto") return; const t = setTimeout(() => set({ s: "parado" }), 4000); return () => clearTimeout(t); }, [x]);
  const vai = async (f: Formato) => {
    if (gerando || motivo) return; set({ s: "gerando", f });
    // dois quadros para o aviso aparecer antes do trabalho pesado
    await new Promise(r => setTimeout(r, 40));
    try { const a = await gerar(await relatorio(), f); baixar(a); if (vivo.current) set({ s: "pronto", f }); } catch (e) { console.error(e); if (vivo.current) set({ s: "erro", f }); }
  };
  const I = gerando ? LoaderCircle : x.s === "pronto" ? Check : Download;
  return <span className="ex">
    <Menu.Root>
      <Menu.Trigger ref={gatilho} render={<Button variant="outline" className="ex-botao" />} data-desligado={motivo ? "" : undefined} aria-busy={gerando || undefined} aria-label={motivo ? "Exportar, indisponível agora" : undefined}><I aria-hidden className={gerando ? "ex-gira" : undefined} />Exportar</Menu.Trigger>
      <Menu.Portal><Menu.Positioner className="ex-pos" align="end" sideOffset={6} collisionPadding={16}><Menu.Popup className="pn ex-menu"><Menu.Group>
        <Menu.GroupLabel className="ex-titulo">{motivo ?? "O que está na tela, com os filtros"}</Menu.GroupLabel>
        {FORMATOS.map(({ f, nome, para, I }) => <Menu.Item key={f} className="ex-item" disabled={!!motivo || gerando} label={nome} onClick={() => vai(f)}><I aria-hidden /><span><b>{nome}</b><small>{para}</small></span></Menu.Item>)}
      </Menu.Group></Menu.Popup></Menu.Positioner></Menu.Portal>
    </Menu.Root>
    <span className="sr-only" role="status">{gerando ? `Gerando o ${nomeDe(x.f)}…` : x.s === "pronto" ? `${nomeDe(x.f)} baixado.` : ""}</span>
    {x.s === "erro" && <span className="ex-erro" role="alert"><TriangleAlert aria-hidden /><span>Não deu para gerar o {nomeDe(x.f)}. Se o painel foi atualizado, recarregue a página.</span><Button variant="outline" size="sm" onClick={() => { gatilho.current?.focus(); vai(x.f); }}>Tentar de novo</Button><Button variant="ghost" size="icon-sm" aria-label="Fechar aviso" onClick={() => { set({ s: "parado" }); gatilho.current?.focus(); }}><X aria-hidden /></Button></span>}
  </span>;
}
