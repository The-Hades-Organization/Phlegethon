import { describe, expect, test } from "bun:test";
import type { Comparacao, Dia, ItemDia, Leitura, Metrica, Rodada } from "@/lib/api";
import type { Estado } from "../estado";
import { concluir, frasesTeste } from "../regras";
import { sinal } from "../texto";
import { paraCsv } from "./csv";
import { objeto, paraJson } from "./json";
import { agoraIso, escrita, nomeArquivo, principal, type Relatorio, tabelas } from "./modelo";
import { relatorioAgora, relatorioCompararDias, relatorioDia, relatorioDias, relatorioTeste, relatorioTesteAgora, relatorioTestes } from "./montar";
import { maximos } from "./pedacos";

const E = (m: Partial<Estado> = {}) => ({ v: "dias", modo: "dia", p: "7", uso: "", s: "", fase: "", dia: "", com: "", para: "", r: "", tcom: "", tpara: "", rever: "", ...m }) as Estado;
const m = (media: number, max = media + 5): Metrica => ({ media, p95: max, max }), vazias = { cpu: null, gpu: null, ssd: null, gpuW: null };
const dia = (data: string, app: string, gpu: Metrica | null = m(50)): Dia => ({ data, ligadoMin: 95.5, metricas: { cpu: m(60.25, 81.5), gpu, ssd: m(40), gpuW: m(100), apuW: null, cpuUso: m(30), gpuUso: null, ram: m(2048, 3000) }, ocioso: { minutos: 10, arExterno: null, cpu: 40, gpu: null, ssd: 35 }, minutosAcima: { cpu80: 1, gpu80: 0, ssd70: 0, ssd83: 0 }, clima: null, quedas: [], eventos: [],
  usos: [{ app, categoria: "dev", minutos: 60, minutosFoco: 60, medidos: 60, deteccao: "foco", emFoco: null, segundoPlano: null, arExterno: 25, intervalos: [{ inicio: `${data} 09:00:00`, fim: `${data} 10:00:00` }], intervalosFoco: [], ...vazias, cpu: m(61) }] });
const A = dia("2026-01-02", "editor"), B = dia("2026-01-03", "editor", null), dias = [A, B];
const itens: ItemDia[] = [{ tipo: "app", nome: "editor", sensor: "cpu", antes: 63.5, depois: 61, bruto: -2.5, ajustado: -4.1, veredito: "melhora", minutos: [60, 60] }, { tipo: "app", nome: "editor", sensor: "ssd", antes: 40, depois: 41, bruto: 1, ajustado: null, veredito: "estavel", minutos: [60, 60] }];
const picos = { cpu: { v: 81.5, quando: "em 02/01" }, gpu: { v: null }, ssd: { v: 45 } }, T = { titulo: "Título da tela.", apoio: ["Apoio da tela."] };
const lista = (e = E(), S = ["cpu", "gpu", "ssd"] as ("cpu" | "gpu" | "ssd")[], ds = dias) => relatorioDias({ e, dias: ds, rs: [], de: "2026-01-01", ate: "2026-01-03", D: ds, S, serie: "editor", muda: d => (d === ds[1] ? { uso: "editor", ant: ds[0], itens } : null), comparados: ds, ...T, picos, w: { v: 105 } });
/** Le o CSV como um programa leria. */
function ler(csv: string) {
  const L: string[][] = [[]]; let c = "", asp = false; const s = csv.slice(1);
  for (let i = 0; i < s.length; i++) { const x = s[i]; if (asp) { if (x === '"' && s[i + 1] === '"') { c += x; i++; } else if (x === '"') asp = false; else c += x; } else if (x === '"') asp = true; else if (x === ";") { L.at(-1)!.push(c); c = ""; } else if (x === "\r" && s[i + 1] === "\n") { L.at(-1)!.push(c); c = ""; i++; if (i < s.length - 1) L.push([]); } else c += x; }
  const [cab, ...linhas] = L; return linhas.map(l => Object.fromEntries(cab.map((k, i) => [k, l[i]])));
}

describe("CSV", () => {
  test("BOM, CRLF, ponto e vírgula e vírgula decimal", () => {
    const s = paraCsv(lista()), [l] = ler(s); expect(s.charCodeAt(0)).toBe(0xfeff); expect(s.endsWith("\r\n")).toBe(true);
    expect(l["Dia"]).toBe("2026-01-03"); expect(l["Máxima CPU (°C)"]).toBe("81,5"); expect(l["Medição (min)"]).toBe("95,5"); expect(l["Origem"]).toBe("medido");
  });
  test("sem leitura fica vazio, nunca zero", () => { const [l] = ler(paraCsv(lista())); expect(l["Máxima GPU (°C)"]).toBe(""); expect(l["Ar de fora (°C)"]).toBe(""); expect(l["Descontado SSD (°C)"]).toBe(""); });
  test("número negativo continua número", () => { const [l] = ler(paraCsv(lista())); expect(l["Medido CPU (°C)"]).toBe("-2,5"); expect(l["Conclusão CPU"]).toBe("Melhorou"); });
  for (const mau of ["=1+1", "+cmd", "-2+3", "@SUM(A1)", "\t=1", "  =1", "＝1", '=HYPERLINK("http://x";"y")']) test(`fórmula em texto fica inofensiva: ${JSON.stringify(mau)}`, () => {
    const ds = [dia("2026-01-02", mau), dia("2026-01-03", mau)], l = ler(paraCsv(relatorioDias({ e: E(), dias: ds, rs: [], de: "2026-01-02", ate: "2026-01-03", D: ds, S: ["cpu"], serie: "ocioso", muda: () => null, comparados: ds, ...T, picos, w: { v: null } })))[0]; expect(l["O que mais pesou"][0]).toBe("'"); expect(Object.keys(l).length).toBeGreaterThan(5);
  });
  test("aspas, ponto e vírgula e quebra de linha voltam iguais", () => { const app = 'A "b"; c\nd', ds = [A, dia("2026-01-03", app)]; expect(ler(paraCsv(lista(E(), ["cpu"], ds)))[0]["O que mais pesou"]).toBe(app); });
});
describe("JSON", () => {
  test("valores crus, null e veredito pelo código", () => {
    const o = JSON.parse(paraJson(lista())), t = o.secoes[0].tabela; expect(o.esquema).toBe("phlegethon.relatorio"); expect(o.versao).toBe(1); expect(o.origem).toBe("medido");
    expect(t.linhas[0].maxima_cpu).toBe(81.5); expect(t.linhas[0].maxima_gpu).toBeNull(); expect(t.linhas[0].medido_cpu).toBe(-2.5); expect(t.linhas[0].descontado_cpu).toBe(-4.1); expect(t.linhas[0].veredito_cpu).toBe("melhora"); expect(t.linhas[0].descontado_ssd).toBeNull();
    expect(o.maximas.find((x: { chave: string }) => x.chave === "maxima_gpu").valor).toBeNull(); expect(t.colunas.find((c: { chave: string }) => c.chave === "maxima_cpu").unidade).toBe("°C"); expect(paraJson(lista()).includes("\u00a0")).toBe(false);
  });
  test("nenhuma coluna só do PDF, nenhuma chave repetida", () => { for (const t of tabelas(lista())) expect(new Set(t.colunas.map(c => c.chave)).size).toBe(t.colunas.length); expect(JSON.stringify(objeto(lista())).includes('"mudou"')).toBe(false); });
});
describe("modelo", () => {
  test("filtros: aplicados e no padrão", () => {
    const f = Object.fromEntries(lista(E({ uso: "editor", s: "cpu" }), ["cpu"]).filtros.map(x => [x.chave, x])); expect(f.uso.valor).toBe("editor"); expect(f.sensor.texto).toBe("CPU"); expect(f.periodo.texto).toBe("Últimos 7 dias (02/01/2026 a 03/01/2026)");
    expect(lista().filtros.find(x => x.chave === "sensor")!.valor).toBeNull();
  });
  test("filtro de sensor tira os outros de todas as tabelas", () => { const o = JSON.stringify(objeto(lista(E({ s: "cpu" }), ["cpu"])).secoes); expect(o.includes("ssd")).toBe(false); expect(o.includes("Uso médio CPU")).toBe(true); });
  test("os mesmos números no CSV, no JSON e no texto do PDF", () => { const r = lista(), t = principal(r), j = JSON.parse(paraJson(r)).secoes[0].tabela.linhas, c = ler(paraCsv(r)); t.linhas.forEach((l, i) => t.colunas.forEach((k, n) => { if (typeof l[n] !== "number") return; expect(j[i][k.chave]).toBe(l[n]); expect(Number(c[i][k.unidade ? `${k.nome} (${k.unidade})` : k.nome].replace(",", "."))).toBe(l[n]); })); });
  test("texto do PDF arredonda como a tela e diz quando falta", () => { const c = { chave: "x", nome: "x", tipo: "numero" as const }; expect(escrita(c, null)).toBe("sem leitura"); expect(escrita(c, 0)).toBe("0,0"); expect(escrita({ ...c, sinal: true }, -2.55)).toBe(sinal(-2.55)); expect(escrita({ ...c, tipo: "minutos" }, 95)).toBe("1\u00a0h\u00a035\u00a0min"); });
  test("máximas: falta, chega e passa", () => { const x = (v: number | null) => maximos("", { cpu: { v }, gpu: { v: null }, ssd: { v: null } }, { v: null }, ["cpu"]).itens[0]; expect(x(80).texto).toContain("faltaram 10"); expect(x(90).texto).toContain("chegou ao limite"); expect(x(91).texto).toContain("passou 1"); expect(x(null).texto).toBe(""); });
  test("momento da geração leva o fuso", () => expect(agoraIso().gerado).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/));
});
describe("nome do arquivo", () => {
  test("aba, período e simulado", () => { const r = lista(); expect(nomeArquivo(r, "csv")).toBe("phlegethon-dias-2026-01-02_2026-01-03.csv"); expect(nomeArquivo({ ...r, simulado: true }, "pdf")).toBe("phlegethon-dias-2026-01-02_2026-01-03-simulado.pdf"); });
  test("nada que um sistema recuse", () => expect(nomeArquivo({ ...lista(), alvo: '../a:b*"ção"/..' } as Relatorio, "json")).toBe("phlegethon-dias-a-b-cao.json"));
  test("simulado aparece nos três formatos", () => { const r = { ...lista(), simulado: true }; expect(JSON.parse(paraJson(r)).origem).toBe("simulado"); expect(ler(paraCsv(r)).every(l => l["Origem"] === "simulado")).toBe(true); });
});

const L: Leitura[] = Array.from({ length: 60 }, (_, t) => ({ t, hora: `2026-01-03 10:00:${String(t).padStart(2, "0")}`, fase: t < 30 ? "repouso" : "cpu", cpu: 40 + t / 2, gpu: null, ssd: 35, gpuW: null, gpuUso: null, apuW: 20, ramMb: 3900, ssdLidoKbs: null, ssdGravadoKbs: 0 }));
const rodada = (id: string, status: Rodada["status"] = "concluido"): Rodada => ({ id, inicio: "2026-01-03 10:00:00", fim: "2026-01-03 10:01:00", duracao: 60, status, detalhe: "", validacao: false, ultimaFase: "cpu", clima: null, picos: { cpu: 70, gpu: null, ssd: 35, gpuW: null }, fases: ["repouso", "cpu"].map(fase => ({ fase, n: 30, esperado: 30, completa: true, cpu: 50, gpu: null, ssd: 35, gpuW: null, apuW: 20, picoCpu: 70, picoGpu: null, picoSsd: 35, ssdLidoKbs: null, ssdGravadoKbs: null, carga: null })), puladas: [] });
const comp: Comparacao = { de: "a", para: "b", ambiente: null, fases: [{ fase: "cpu", parcial: false, itens: [{ sensor: "cpu", antes: 52, depois: 50, bruto: -2, ajustado: null, veredito: "melhora-provavel" }] }] };
const plano: [string, number][] = [["repouso", 30], ["cpu", 30], ["picos", 60]], P = { cpu: { v: 70 }, gpu: { v: null }, ssd: { v: 35 } };
describe("outras telas", () => {
  test("um dia: todos os minutos, com a hora e o uso", () => {
    const linhas = [{ t: 540, cpu: 50.5, gpu: null, ssd: 35, nota: "Editor" }, { t: 541 }, { t: 600, cpu: 51, gpu: null, ssd: 36 }], r = relatorioDia({ e: E(), d: B, dias, testes: [], S: ["cpu", "gpu", "ssd"], quadros: [{ titulo: "Temperatura", unidade: "°C", y: [20, 100], series: ["cpu", "gpu", "ssd"].map(chave => ({ chave, nome: chave.toUpperCase() })) }], linhas, X: [540, 660], pares: [{ uso: "editor", ant: A, itens }], resultado: [], emAberto: [], selo: "Sem alertas", ...T, picos: P, w: { v: null } }), c = ler(paraCsv(r));
    expect(c).toHaveLength(2); expect(c[0]["Data e hora"]).toBe("2026-01-03 09:00:00"); expect(c[0]["GPU (°C)"]).toBe(""); expect(c[0]["Na tela"]).toBe("Editor"); expect(nomeArquivo(r, "csv")).toBe("phlegethon-dia-2026-01-03.csv");
    const usos = tabelas(r).find(t => t.id === "usos")!; expect(usos.linhas.map(l => l[2])).toEqual(["em uso", null]);
  });
  test("comparar dias: medido e descontado juntos", () => { const r = relatorioCompararDias({ e: E({ v: "comparar" }), porUso: false, a: A, b: B, uso: "", blocos: [{ uso: "editor", itens }], dias, S: ["cpu"], de: "2026-01-01", ate: "2026-01-03", ...T }), c = ler(paraCsv(r)); expect(c).toHaveLength(1); expect(c[0]["Medido (°C)"]).toBe("-2,5"); expect(c[0]["Descontado (°C)"]).toBe("-4,1"); expect(nomeArquivo(r, "pdf")).toBe("phlegethon-comparar-dias-2026-01-02_2026-01-03.pdf"); });
  test("um teste: a fase filtrada vale para leituras, fases e comparação", () => {
    const r = rodada("20260103-100000"), fr = frasesTeste(r, null, null, L, [r]), x = relatorioTeste({ e: E({ fase: "cpu" }), r, base: rodada("20260102-100000"), comp, L, F: plano.filter(p => p[0] === "cpu"), S: ["cpu", "gpu", "ssd"], resultado: fr.resultado, emAberto: fr.aberto, ...T, picos: P, w: { v: null } });
    expect(ler(paraCsv(x))).toHaveLength(30); expect(tabelas(x).find(t => t.id === "fases")!.linhas).toHaveLength(1); expect(nomeArquivo(x, "csv")).toBe("phlegethon-teste-20260103-100000.csv");
  });
  test("carga de RAM e SSD: o que foi conferido, a fase pulada e o erro de leitura", () => {
    const r = rodada("b"), f = r.fases[0];
    r.fases.push({ ...f, fase: "ssd", carga: "arquivo de 2,0 GB", ssdLidoKbs: 2_900_000, ssdGravadoKbs: 136_000 }); r.puladas = [{ fase: "ram", motivo: "só há 1,0 GB de RAM livres" }];
    const { resultado, aberto } = frasesTeste(r, null, null, L, [r]), ssd = resultado.find(x => x.id === "ssd")!;
    expect(ssd.apoio).toContain("lia 2.900\u00a0MB/s e gravava 136\u00a0MB/s"); expect(resultado.some(x => x.id === "ram")).toBe(false);
    expect(aberto.find(x => x.id === "pulada-ram")!.apoio).toBe("A fase foi pulada: só há 1,0 GB de RAM livres.");
    const falha = (detalhe: string) => concluir({ ...rodada("c", "abortado"), detalhe }).tom;
    expect(falha("ABORTADO: a RAM devolveu um dado diferente do gravado")).toBe("falha"); expect(falha("ABORTADO: o espaço livre no disco ficou baixo")).toBe("duvida");
  });
  test("fase não feita não vira zero", () => { const r = relatorioTestes({ e: E({ fase: "picos" }), V: [rodada("b")], S: ["cpu"], f: "picos", de: "2026-01-01", ate: "2026-01-03", ant: () => null, comparacao: () => null, ...T }), [l] = ler(paraCsv(r)); expect(l["CPU (°C)"]).toBe(""); expect(l["Fase"]).toBe("não feita"); });
  test("teste em andamento não promete conclusão", () => { const x = relatorioTesteAgora({ e: E(), detalhe: { resumo: rodada("c", "rodando"), leituras: L, eventos: [], final: "", idade: 0 }, plano, S: ["cpu"], ...T, picos: P, w: { v: null } }); expect(x.conclusao.selo).toBe("Em andamento"); expect(x.secoes.some(s => s.titulo.startsWith("O que ainda não"))).toBe(false); expect(nomeArquivo(x, "json")).toBe("phlegethon-agora-teste-c.json"); });
  test("agora: última leitura e sensor sem resposta", () => { const A = [{ ts: 1767441600, cpu_c: 50, gpu_c: null, ssd_c: 40, gpu_w: null }], r = relatorioAgora({ e: E({ s: "gpu" }), A, D: [{ t: 1, gpu: null }], quadros: [{ titulo: "t", unidade: "°C", y: [0, 100], series: [{ chave: "gpu", nome: "GPU" }] }], S: ["gpu"], ...T, picos: P, w: { v: null } }); expect(ler(paraCsv(r))[0]["GPU (°C)"]).toBe(""); expect(tabelas(r)[0].linhas.every(l => l[2] === null)).toBe(true); });
});
