// From the report to the downloaded file. Everything happens in the browser: nothing is sent anywhere.
import { toCsv } from "./csv";
import { toJson } from "./json";
import { fileName, type Report } from "./model";

export type Format = "pdf" | "json" | "csv";
async function base64(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`font of the PDF: ${r.status}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
async function pdf(report: Report) {
  const [{ buildPdf }, ...fonts] = await Promise.all([
    import("./pdf"),
    import("./fonts/geist-regular.ttf?url"),
    import("./fonts/geist-bold.ttf?url"),
  ]);
  const [regular, bold] = await Promise.all(fonts.map(font => base64(font.default)));
  return buildPdf(report, { regular, bold });
}
function blobOf(report: Report, format: Format): Blob | Promise<Blob> {
  if (format === "pdf") return pdf(report);
  if (format === "json") return new Blob([toJson(report)], { type: "application/json" });
  return new Blob([toCsv(report)], { type: "text/csv;charset=utf-8" });
}
export async function download(report: Report, format: Format) {
  const url = URL.createObjectURL(await blobOf(report, format));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName(report, format);
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30e3);
}
