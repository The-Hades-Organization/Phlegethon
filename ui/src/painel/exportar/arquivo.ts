// Do relatorio ao arquivo baixado. Tudo acontece no navegador: nada e enviado a lugar nenhum.
import { paraCsv } from "./csv";
import { paraJson } from "./json";
import { nomeArquivo, type Relatorio } from "./modelo";

export type Formato = "pdf" | "json" | "csv";
async function base64(url: string) {
  const r = await fetch(url); if (!r.ok) throw new Error(`fonte do PDF: ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}
async function pdf(r: Relatorio) {
  const [{ gerarPdf }, a, b] = await Promise.all([import("./pdf"), import("./fontes/geist-regular.ttf?url"), import("./fontes/geist-negrito.ttf?url")]);
  const [regular, negrito] = await Promise.all([base64(a.default), base64(b.default)]);
  return gerarPdf(r, { regular, negrito });
}
export async function gerar(r: Relatorio, f: Formato): Promise<{ nome: string; blob: Blob }> {
  return { nome: nomeArquivo(r, f), blob: f === "pdf" ? await pdf(r) : new Blob([f === "json" ? paraJson(r) : paraCsv(r)], { type: f === "json" ? "application/json" : "text/csv;charset=utf-8" }) };
}
export function baixar({ nome, blob }: { nome: string; blob: Blob }) {
  const a = document.createElement("a"), url = URL.createObjectURL(blob); a.href = url; a.download = nome; a.hidden = true;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30e3);
}
