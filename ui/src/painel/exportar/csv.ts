// CSV: a tabela principal da tela, uma linha de cabecalho e nada antes dela. Ponto e virgula, virgula decimal, UTF-8 com BOM, CRLF: abre certo no Excel e no LibreOffice em portugues.
import type { Veredito } from "@/lib/api";
import { ROTULO } from "../texto";
import { type Celula, type Coluna, limpo, principal, type Relatorio } from "./modelo";

/** Texto que a planilha leria como formula ganha um apostrofo. Numeros negativos nao passam por aqui. */
const inofensivo = (s: string) => (/^\s*[=+\-@\uff1d\uff0b\uff0d\uff20]|^[\t\r\n]/.test(s) ? `'${s}` : s);
const campo = (s: string) => (/[";\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
const texto = (s: string) => campo(inofensivo(limpo(s)));
function celula(c: Coluna, v: Celula | undefined) {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v).replace(".", ",") : "";
  return texto(c.tipo === "veredito" ? ROTULO[v as Veredito] : v);
}
export const filtrosEmTexto = (r: Relatorio) => r.filtros.map(f => `${f.nome}: ${f.texto}`).join(" | ");
export function paraCsv(r: Relatorio): string {
  const t = principal(r), C = t.colunas.map((c, i) => ({ c, i })).filter(x => x.c.so !== "pdf"), fim = [r.simulado ? "simulado" : "medido", texto(filtrosEmTexto(r))];
  const cab = [...C.map(({ c }) => texto(c.unidade ? `${c.nome} (${c.unidade})` : c.nome)), "Origem", "Filtros"];
  return `\ufeff${[cab, ...t.linhas.map(l => [...C.map(({ c, i }) => celula(c, l[i])), ...fim])].map(l => l.join(";")).join("\r\n")}\r\n`;
}
