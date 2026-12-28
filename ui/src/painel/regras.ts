// Transforma medicoes em frases. O veredito vem sempre pronto da API (melhora, piora...); aqui so se escolhe o que dizer.
import type { Comparacao, Contexto, Dia, ItemDia, Leitura, Recorte, Rodada, Veredito } from "@/lib/api";
import { ARTIGO, curto, ddmm, ddmmaaaa, duracao, fase, graus, hora, LIMITE, LIMITE_GPU_W, lista, maiuscula, minutoDe, motivo, NB, NOME, nomeApp, num, origemAr, plural, quando, semAr, type Sensor, SENSORES, somaDias, tempo } from "./texto";

export type Tom = "ok" | "alta" | "limite" | "falha" | "parada" | "duvida" | "andamento";
export type Conclusao = { tom: Tom; selo: string; titulo: string };
/** Trecho do grafico que a frase aponta. */
export type Realce = { faixas?: { de: number; ate: number }[]; pico?: Sensor; fase?: string; consumo?: boolean };
export type Frase = { id: string; tom: Tom; texto: string; apoio?: string; realce?: Realce };
export type Medida = { sensor: Sensor; antes: number; depois: number; bruto: number; ajustado: number | null; veredito: Veredito };

const NO: Record<Sensor, string> = { cpu: "na CPU", gpu: "na GPU", ssd: "no SSD" };
const media = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const PESO: Record<Veredito, number> = { piora: 0, melhora: 1, "piora-provavel": 2, "melhora-provavel": 3, estavel: 4 };
export const porMudanca = <T extends { veredito: Veredito; bruto: number }>(l: T[]) => [...l].sort((a, b) => PESO[a.veredito] - PESO[b.veredito] || Math.abs(b.bruto) - Math.abs(a.bruto));
export function contar(itens: { veredito: Veredito }[]): string {
  const n = (v: Veredito) => itens.filter(i => i.veredito === v).length;
  const c: [number, string, string][] = [[n("piora"), "piorou", "pioraram"], [n("melhora"), "melhorou", "melhoraram"], [n("piora-provavel"), "piora provável", "pioras prováveis"], [n("melhora-provavel"), "melhora provável", "melhoras prováveis"], [n("estavel"), "sem mudança clara", "sem mudança clara"]];
  return lista(c.filter(x => x[0]).map(x => plural(...x)));
}
/** Frase de uma comparacao: firme e provavel nunca se misturam. */
export function fraseItens(onde: string, itens: Medida[]): string {
  const de = (v: Veredito) => itens.filter(i => i.veredito === v), nomes = (l: Medida[]) => lista(l.map(i => ARTIGO[i.sensor]));
  const q = de("piora"), f = de("melhora"), pq = de("piora-provavel"), pf = de("melhora-provavel"), so = (l: Medida[]) => l.length === 1, macho = (l: Medida[]) => l.some(i => i.sensor === "ssd");
  const a = [q.length && `${nomes(q)} ${so(q) ? "ficou mais quente" : "ficaram mais quentes"}`, f.length && `${nomes(f)} ${so(f) ? "ficou mais" : "ficaram mais"} ${macho(f) ? "frio" : "fria"}${so(f) ? "" : "s"}`].filter(Boolean).join("; ");
  const b = [pq.length && `piora provável ${lista(pq.map(i => NO[i.sensor]))}`, pf.length && `melhora provável ${lista(pf.map(i => NO[i.sensor]))}`].filter(Boolean).join("; ");
  if (!a && !b) return `${onde}, sem mudança clara.`;
  return a ? `${onde}, ${a}.${b ? ` ${maiuscula(b)}.` : ""}` : `${onde}, ${b}.`;
}
/** Quando medido e descontado apontam para lados opostos, o selo parece errado sem esta frase. */
export function explicaOposto(itens: Medida[]): string | null {
  const o = itens.filter(i => i.ajustado != null && Math.sign(i.bruto) * Math.sign(i.ajustado) < 0 && i.veredito.endsWith("provavel")); if (!o.length) return null;
  const s = maiuscula(lista(SENSORES.filter(k => o.some(i => i.sensor === k)).map(k => NO[k]))), caiu = o[0].bruto < 0; if (o.some(i => i.bruto < 0 !== caiu)) return null;
  return caiu ? `${s}, a leitura caiu, mas o ar de fora caiu ainda mais. Por isso, piora provável.` : `${s}, a leitura subiu, mas o ar de fora subiu ainda mais. Por isso, melhora provável.`;
}

/* ---------- dias ---------- */
export const maximaDe = (d: Dia, s: Sensor) => d.metricas[s]?.max ?? null;
const pesoUso = (u: Contexto) => Math.max(...SENSORES.map(s => (u[s]?.p95 ?? 0) / LIMITE[s]));
export const porPeso = (d: Dia) => d.usos.filter(u => u.medidos > 0).sort((a, b) => pesoUso(b) - pesoUso(a));
export const testesDo = (d: string, rs: Rodada[]) => rs.filter(r => r.inicio.startsWith(d));
/** Jogos comparam so os minutos jogando, como faz a API. */
const recorte = (u: Contexto): Recorte | Contexto | null => (u.deteccao === "processo" ? u.emFoco : u);
export type Ponto = Record<Sensor, number | null> & { ar: number | null; minutos: number };
/** Medias de um uso num dia, ou null se nao ha 5 minutos medidos. */
export function valores(d: Dia, uso: string): Ponto | null {
  if (uso === "ocioso") return d.ocioso && { cpu: d.ocioso.cpu, gpu: d.ocioso.gpu, ssd: d.ocioso.ssd, ar: d.ocioso.arExterno, minutos: d.ocioso.minutos };
  const u = d.usos.find(x => x.app === uso), o = u && recorte(u);
  return o && o.medidos >= 5 && (o.cpu || o.gpu || o.ssd) ? { cpu: o.cpu?.media ?? null, gpu: o.gpu?.media ?? null, ssd: o.ssd?.media ?? null, ar: o.arExterno, minutos: o.medidos } : null;
}
export const temUso = (d: Dia, uso: string) => (uso === "ocioso" ? !!d.ocioso : d.usos.some(u => u.app === uso));
export const ehJogo = (dias: Dia[], uso: string) => dias.some(d => d.usos.some(u => u.app === uso && u.categoria === "jogo"));
export const anteriorCom = (dias: Dia[], d: Dia, uso: string) => dias.findLast(x => x.data < d.data && !!valores(x, uso)) ?? null;
export const onde = (uso: string, jogo: boolean) => (uso === "ocioso" ? "Em repouso" : `${jogo ? "Jogando" : "Usando"} ${nomeApp(uso)}`);
export const verbo = (uso: string, jogo: boolean) => (uso === "ocioso" ? "em repouso" : jogo ? "jogando" : "em uso");
/** Opcoes do filtro Uso, com o numero de dias de cada um. */
export function usosDe(dias: Dia[]) {
  const m = new Map<string, { app: string; jogo: boolean; dias: number; min: number }>();
  for (const d of dias) for (const u of d.usos) { const x = m.get(u.app) ?? { app: u.app, jogo: false, dias: 0, min: 0 }; x.jogo ||= u.categoria === "jogo"; x.dias++; x.min += u.minutos; m.set(u.app, x); }
  return [...m.values()].sort((a, b) => b.dias - a.dias || b.min - a.min);
}

export type Parada = { hora: string; durante: string };
/** Paradas do coletor mais os testes que pararam de repente fora dele, com o que estava acontecendo. */
export function paradas(d: Dia, testes: Rodada[]): Parada[] {
  const T = testes.filter(t => t.status === "sem-fim"), hs = d.quedas.map(q => q.hora);
  for (const t of T) if (!hs.some(h => Math.abs(minutoDe(h) - minutoDe(t.fim)) < 3)) hs.push(t.fim);
  return hs.sort().map(h => {
    const m = minutoDe(h), t = T.find(x => Math.abs(minutoDe(x.fim) - m) < 3), j = d.usos.find(u => u.categoria === "jogo" && u.intervalos.some(i => minutoDe(i.inicio) <= m && minutoDe(i.fim) >= m - 3));
    return { hora: h, durante: t ? "durante um teste" : j ? `com ${nomeApp(j.app)} aberto` : "" };
  });
}
const noLimite = (d: Dia) => SENSORES.filter(s => (maximaDe(d, s) ?? 0) >= LIMITE[s]);
const altas = (d: Dia) => ([["cpu", d.minutosAcima.cpu80], ["gpu", d.minutosAcima.gpu80], ["ssd", d.minutosAcima.ssd70]] as [Sensor, number][]).filter(x => x[1]);
export function concluirDia(d: Dia, testes: Rodada[]): Conclusao {
  const x = ddmm(d.data), p = paradas(d, testes), lim = noLimite(d), q = altas(d), reprov = testes.filter(t => concluir(t).tom === "falha");
  const cada = (y: Parada) => `às ${hora(y.hora)}${y.durante ? `, ${y.durante}` : ""}`;
  if (p.length) return { tom: "parada", selo: plural(p.length, "parada inesperada", "paradas inesperadas"), titulo: `Em ${x}, a máquina travou ou perdeu energia${p.length === 1 ? ` ${cada(p[0])}` : ` ${p.length} vezes: ${p.slice(0, 3).map(cada).join("; ")}`}.` };
  if (lim.length) return { tom: "limite", selo: "Chegou ao limite", titulo: `Em ${x}, ${lista(lim.map(s => `${ARTIGO[s]} chegou a ${graus(maximaDe(d, s)!)}`))}.${lim.length === 1 ? ` O limite é ${graus(LIMITE[lim[0]], 0)}.` : ""}` };
  if (reprov.length) return { tom: "falha", selo: "Não passou no teste", titulo: `Em ${x}, a máquina não passou no teste ${cada({ hora: reprov[0].inicio, durante: "" })}.` };
  if (q.length) return { tom: "alta", selo: "Esquentou", titulo: `Em ${x}, ${lista(q.map(y => ARTIGO[y[0]]))} ${q.length > 1 ? "tiveram" : "teve"} temperatura alta, mas a máquina não parou.` };
  if (SENSORES.every(s => maximaDe(d, s) == null)) return { tom: "duvida", selo: "Sem temperatura", titulo: `Em ${x}, a máquina não parou, mas não há leitura de temperatura.` };
  if (d.ligadoMin < 30) return { tom: "duvida", selo: "Poucos dados", titulo: `Em ${x}, só há ${plural(d.ligadoMin, "minuto medido", "minutos medidos")}. É pouco para concluir.` };
  return { tom: "ok", selo: "Sem alertas", titulo: `Em ${x}, a máquina não parou e não teve temperatura alta durante a medição.` };
}
export function resumirPeriodo(D: Dia[], rs: Rodada[]): { titulo: string; pesou: string | null } {
  const p = D.flatMap(d => paradas(d, testesDo(d.data, rs)).map(() => d.data)), q = D.filter(d => altas(d).length || noLimite(d).length), um = new Set(p).size === 1, n = plural(D.length, "dia medido", "dias medidos");
  const cont = new Map<string, number>(); for (const d of D) { const u = porPeso(d)[0]; if (u) cont.set(u.app, (cont.get(u.app) ?? 0) + 1); }
  const um1 = D.length === 1 ? D[0] : null; // um dia so: vale a conclusao dele
  const top = [...cont].sort((a, b) => b[1] - a[1])[0];
  return {
    titulo: um1 ? concluirDia(um1, testesDo(um1.data, rs)).titulo : `Em ${n}, a máquina ${p.length ? `parou de repente ${plural(p.length, "vez", "vezes")}${um ? `, em ${ddmm(p[0])}` : ""}` : "não parou de repente"}. ${q.length ? `Temperatura alta em ${plural(q.length, "dia", "dias")}.` : "Nenhuma temperatura alta."}`,
    pesou: top ? `${um1 && p.length && q.length ? `Também houve temperatura alta: ${lista(altas(um1).map(x => NOME[x[0]]))}. ` : ""}O que mais pesou foi ${nomeApp(top[0])}${D.length > 1 ? `, em ${plural(top[1], "dia", "dias")}` : ""}.` : null,
  };
}
export function resumirDia(d: Dia): string {
  const u = porPeso(d)[0];
  return `${duracao(d.ligadoMin)} de medição. ${u ? `O uso mais quente foi ${nomeApp(u.app)}. Média ${u.deteccao === "processo" ? "com o jogo aberto" : "nesse uso"}: ${lista(SENSORES.filter(s => u[s]).map(s => `${NOME[s]} ${graus(u[s]!.media)}`))}.` : "Nenhum app tem temperatura medida ainda."}`;
}
export function tempoUso(u: Contexto): string {
  if (u.deteccao === "foco") return `${duracao(u.minutos)} ${u.categoria === "jogo" ? "jogando" : "em uso"}.`;
  const j = Math.min(u.minutosFoco, u.minutos), f = u.minutos - j;
  return j < 1 ? `Aberto por ${duracao(u.minutos)}, sempre em segundo plano.` : f < 1 ? `Aberto por ${duracao(u.minutos)}, jogando o tempo todo.` : `Aberto por ${duracao(u.minutos)}: ${duracao(j)} jogando e ${duracao(f)} em segundo plano.`;
}
export function frasesDia(d: Dia, testes: Rodada[]): Frase[] {
  const out: Frase[] = [], p = paradas(d, testes), com = SENSORES.filter(s => maximaDe(d, s) != null);
  if (p.length) out.push({ id: "paradas", tom: "parada", texto: `A máquina travou ou perdeu energia. ${p.length === 1 ? "Última leitura antes da parada" : "Últimas leituras antes de cada parada"}: ${lista(p.map(x => hora(x.hora)))}.`, apoio: "O registro não mostra a causa. Desligar segurando o botão deixa o mesmo sinal.", realce: { faixas: p.map(x => ({ de: minutoDe(x.hora) - 6, ate: minutoDe(x.hora) + 2 })) } });
  const s = [...com].sort((a, b) => LIMITE[a] - maximaDe(d, a)! - (LIMITE[b] - maximaDe(d, b)!))[0];
  if (s) { const f = LIMITE[s] - maximaDe(d, s)!; out.push({ id: "maxima", tom: f >= 5 ? "ok" : f > 0 ? "alta" : "limite", realce: { pico: s }, texto: f > 0 ? `${maiuscula(ARTIGO[s])} foi quem chegou mais perto do limite: ficou a ${graus(f)} dele.` : `${maiuscula(ARTIGO[s])} chegou a ${graus(maximaDe(d, s)!)}. O limite é ${graus(LIMITE[s], 0)}.`, apoio: `Máximas do dia: ${lista(com.map(x => `${NOME[x]} ${graus(maximaDe(d, x)!)}`))}.` }); }
  const q = altas(d);
  if (com.length) out.push(q.length ? { id: "alta", tom: "alta", texto: `Temperatura alta: ${lista(q.map(([k, n]) => `${NOME[k]} a ${k === "ssd" ? 70 : 80}${NB}°C ou mais em ${plural(n, "minuto", "minutos")}`))}.`, apoio: "Conta cada minuto em que a temperatura chegou a esse valor, mesmo que por um instante." }
    : { id: "alta", tom: "ok", texto: "Nenhuma temperatura alta durante a medição.", apoio: "Consideramos alta: CPU ou GPU a partir de 80 °C, SSD a partir de 70 °C." });
  return out;
}
export function abertoDia(d: Dia, comparou: boolean, primeiro: Dia): Frase[] {
  const med = d.usos.filter(u => u.medidos > 0), sem = d.usos.filter(u => !u.medidos), out: Frase[] = [], ab = (id: string, texto: string, apoio: string) => out.push({ id, tom: "duvida", texto, apoio });
  if (!comparou) ab("sem-par", "Se a máquina está melhorando ou piorando de um dia para o outro.", d.data === primeiro.data ? `A medição começou em ${ddmmaaaa(d.data)}. A comparação aparece quando outro dia tiver o mesmo uso.` : "Nenhum dia anterior tem pelo menos 5 minutos do mesmo uso.");
  if (d.ligadoMin < 30) ab("pouco", "Como a máquina se comportou no dia inteiro.", `Só há ${duracao(d.ligadoMin)} de medição.`);
  if (med.length && sem.length) ab("sem-med", `Quanto ${sem.length === 1 ? `${nomeApp(sem[0].app)} esquentou` : `outros ${plural(sem.length, "app", "apps")} esquentaram`} a máquina.`, `${sem.length === 1 ? "Ficou" : "Ficaram"} pouco tempo na tela, sem medição na hora, ou havia um jogo aberto, que fica com a medição do minuto.`);
  if (med.length) ab("causa", "Se foi esse uso que causou o calor.", "Sabemos qual jogo estava aberto ou qual app estava na tela, não quanto cada programa exigiu.");
  ab("quarto", "Quanto do calor veio do quarto.", d.clima ? `O ar de fora ficou em ${graus(d.clima.media)} em média, com máxima de ${graus(d.clima.max)}, nas horas medidas. ${origemAr()}` : semAr("Falta o dado do ar de fora deste dia."));
  return out;
}
/** Separa a resposta de /api/comparar-dias em um bloco por uso, os que mudaram primeiro. */
export function blocosDias(itens: ItemDia[]) {
  const m = new Map<string, { uso: string; minutos: [number, number]; itens: ItemDia[] }>();
  for (const i of itens) { const k = i.tipo === "ocioso" ? "ocioso" : i.nome, b = m.get(k) ?? { uso: k, minutos: i.minutos, itens: [] }; b.itens.push(i); m.set(k, b); }
  const p = (b: { itens: ItemDia[] }) => Math.min(...b.itens.map(i => PESO[i.veredito]));
  return [...m.values()].sort((a, b) => p(a) - p(b));
}

/* ---------- testes ---------- */
const mbs = (kbs: number) => `${num(kbs / 1000, 0)}${NB}MB/s`;
/** Sensores que tiveram leitura; os outros ficam fora de maximas e conclusoes. */
const lidos = <K extends Sensor>(o: Record<K, number | null>, S: K[]) => S.filter(s => o[s] != null);
export const folga = (r: Rodada, s: Sensor) => (r.picos[s] == null ? Infinity : LIMITE[s] - r.picos[s]!);
export function concluir(r: Rodada): Conclusao {
  const nome = fase(r.ultimaFase).nome;
  if (r.status === "concluido") {
    const perto = SENSORES.filter(s => folga(r, s) < 5), fez = `Completou ${plural(r.fases.length, "fase", "fases")} em ${tempo(r.duracao)}`;
    const tem = lidos(r.picos, SENSORES), sem = SENSORES.filter(s => !tem.includes(s));
    if (!tem.length) return { tom: "duvida", selo: "Sem temperatura", titulo: `${fez}, mas não dá para concluir: não há leitura de temperatura.` };
    return perto.length ? { tom: "alta", selo: "Passou perto do limite", titulo: `A máquina passou, mas perto do limite. ${fez}, com ${lista(perto.map(s => `${ARTIGO[s]} a ${graus(r.picos[s]!, 0)}`))}.` }
      : { tom: "ok", selo: "Passou", titulo: `A máquina passou. ${fez}, sem chegar aos limites de temperatura.${sem.length ? ` Sem leitura: ${lista(sem.map(s => NOME[s]))}.` : ""}` };
  }
  if (r.status === "rodando") return { tom: "andamento", selo: "Em andamento", titulo: `Teste em andamento: ${nome}.` };
  if (r.status === "sem-fim") return { tom: "parada", selo: "Não passou", titulo: `A máquina não passou. Ela travou ou perdeu energia na fase ${nome}, ${tempo(r.duracao)} depois do início.` };
  if (r.status === "interrompido") return { tom: "duvida", selo: "Sem conclusão", titulo: `Não dá para concluir. O teste foi interrompido na fase ${nome}, ${tempo(r.duracao)} depois do início.` };
  return /chegou a|passou do limite|power brake|devolveu|SSD falhou/i.test(r.detalhe)
    ? { tom: "falha", selo: "Não passou", titulo: `A máquina não passou. O teste parou sozinho na fase ${nome}: ${motivo(r)}.` }
    : { tom: "duvida", selo: "Sem conclusão", titulo: `Não dá para concluir. O teste falhou na fase ${nome}, e isso não diz nada sobre a máquina.` };
}
export function resumirTestes(rs: Rodada[]): string {
  const n = (f: (t: Tom) => boolean) => rs.filter(r => f(concluir(r).tom)).length, a = n(t => t === "ok" || t === "alta"), b = n(t => t === "falha" || t === "parada"), c = n(t => t === "duvida"), e = n(t => t === "andamento");
  return `${plural(rs.length, "teste", "testes")}: ${lista([a && plural(a, "passou", "passaram"), b && `${b}${NB}não ${b === 1 ? "passou" : "passaram"}`, c && `${c}${NB}sem conclusão`, e && `${e}${NB}em andamento`].filter((x): x is string => !!x))}.`;
}
/** Compara o ultimo minuto com o minuto de 2 min antes, na fase continua mais longa (minimo 4 min). */
function tendencia(L: Leitura[]) {
  const longas = [...new Set(L.map(l => l.fase))].filter(f => ["cpu", "gpu-50%", "gpu-100%", "cpu+gpu"].includes(f)).map(f => L.filter(l => l.fase === f)).filter(q => q.at(-1)!.t - q[0].t >= 240);
  const q = longas.sort((a, b) => b.length - a.length)[0]; if (!q) return null;
  const fim = q.at(-1)!.t, a = q.filter(l => l.t > fim - 180 && l.t <= fim - 120), b = q.filter(l => l.t > fim - 60); if (!a.length || !b.length) return null;
  const v = (q: Leitura[], s: Sensor) => q.map(l => l[s]).filter(x => x != null);
  const d = SENSORES.filter(s => v(a, s).length && v(b, s).length).map(s => ({ s, delta: media(v(b, s)) - media(v(a, s)) })); if (!d.length) return null;
  return { fase: q[0].fase, duracao: fim - q[0].t, subindo: d.filter(x => x.delta >= 1) };
}
export function frasesTeste(r: Rodada, base: Rodada | null, comp: Comparacao | null, L: Leitura[] | null, todas: Rodada[]): { resultado: Frase[]; aberto: Frase[] } {
  const out: Frase[] = [], c = concluir(r), inc = r.fases.filter(f => !f.completa), n = r.fases.length;
  out.push({ id: "fim", tom: c.tom === "alta" ? "ok" : c.tom, realce: r.status === "concluido" ? undefined : { fase: r.ultimaFase },
    texto: r.status === "concluido" ? `${n === 1 ? "A única fase foi" : `As ${plural(n, "fase", "fases")} foram`} até o fim, sem parada por limite.` : r.status === "sem-fim" ? `As leituras acabaram de repente na fase ${fase(r.ultimaFase).nome}: a máquina travou ou perdeu energia.` : r.status === "rodando" ? "O teste ainda está rodando." : `O teste parou antes do fim: ${motivo(r)}.`,
    apoio: inc.length ? `${inc.length === 1 ? "Fase incompleta" : "Fases incompletas"}: ${lista(inc.map(f => `${fase(f.fase).nome}, com ${plural(f.n, "leitura", "leituras")}`))}.` : `${tempo(r.duracao)} de teste, com cerca de uma leitura por segundo.` });
  const ord = lidos(r.picos, SENSORES).sort((a, b) => folga(r, a) - folga(r, b)), s0 = ord[0], f0 = folga(r, s0);
  if (s0) out.push({ id: "folga", tom: f0 >= 5 ? "ok" : f0 > 0 ? "alta" : "limite", realce: { pico: s0 }, texto: f0 > 0 ? `${maiuscula(ARTIGO[s0])} foi quem chegou mais perto do limite: ficou a ${graus(f0, 0)} dele.` : `${maiuscula(ARTIGO[s0])} chegou a ${graus(r.picos[s0]!, 0)}. O limite é ${graus(LIMITE[s0], 0)}.`, apoio: `Máximas: ${lista(ord.map(s => `${NOME[s]} ${graus(r.picos[s]!, 0)} (limite ${graus(LIMITE[s], 0)})`))}.` });
  const t = L && tendencia(L);
  if (t && !t.subindo.length) out.push({ id: "estavel", tom: "ok", realce: { fase: t.fase }, texto: "As temperaturas quase não subiam mais no fim da fase mais longa.", apoio: `${fase(t.fase).nome}, ${tempo(t.duracao)}: nenhum sensor subiu 1 °C ou mais nos últimos 3 min.` });
  const w = r.picos.gpuW;
  const lw = LIMITE_GPU_W, passouW = lw != null && Math.round(w ?? 0) > lw;
  if (w != null) out.push({ id: "gpu-w", tom: passouW ? "limite" : "ok", realce: { consumo: true }, texto: passouW ? `A GPU consumiu ${num(w, 0)}${NB}W e passou do limite de ${curto(lw!)}${NB}W.` : `A GPU consumiu no máximo ${num(w, 0)}${NB}W.${lw == null ? "" : ` O limite é ${curto(lw)}${NB}W.`}`, apoio: r.fases.some(f => f.fase.includes("gpu")) ? undefined : "Este teste não chegou às fases que exigem a GPU." });

  const ram = r.fases.find(f => f.fase === "ram" && f.completa), ssd = r.fases.find(f => f.fase === "ssd" && f.completa);
  if (ram) out.push({ id: "ram", tom: "ok", realce: { fase: "ram" }, texto: "A RAM devolveu tudo o que foi gravado nela.", apoio: `${ram.carga ? `Carga: ${ram.carga}. ` : ""}Não substitui um teste completo de memória, como o Memtest86+.` });
  if (ssd) out.push({ id: "ssd", tom: "ok", realce: { fase: "ssd" }, texto: "O SSD devolveu tudo o que foi gravado nele.", apoio: [ssd.ssdLidoKbs != null && ssd.ssdGravadoKbs != null && `No fim da fase, lia ${mbs(ssd.ssdLidoKbs)} e gravava ${mbs(ssd.ssdGravadoKbs)}`, ssd.carga && `Carga: ${ssd.carga}`].filter(Boolean).map(x => `${x}.`).join(" ") || undefined });

  const aberto: Frase[] = [], ab = (id: string, texto: string, apoio: string, realce?: Realce) => aberto.push({ id, tom: "duvida", texto, apoio, realce });
  for (const p of r.puladas) ab(`pulada-${p.fase}`, `Como a máquina se comporta na fase ${fase(p.fase).nome}.`, `A fase foi pulada: ${p.motivo}.`);
  const semTemp = SENSORES.filter(s => r.picos[s] == null);
  if (semTemp.length) ab("sem-leitura", `Quanto ${lista(semTemp.map(s => ARTIGO[s]))} ${semTemp.length > 1 ? "esquentaram" : "esquentou"}.`, "Não há leitura de temperatura neste teste.");
  if (w == null) ab("sem-watts", "Quanto a GPU consumiu.", "Não há leitura do consumo da GPU neste teste.");
  if (!base) ab("sem-base", "Se a máquina melhorou ou piorou.", "Só há um teste. A comparação aparece quando houver outro.");
  const caiu = [r, base].filter((x): x is Rodada => x?.status === "sem-fim");
  if (caiu.length) ab("causa", `Por que ${caiu.length === 1 ? "o teste" : "os testes"} de ${lista(caiu.map(quando))} ${caiu.length === 1 ? "parou" : "pararam"}.`, "Sabemos quando as leituras acabaram, não o motivo. Travar e perder energia deixam o mesmo registro.");
  if (r.status === "concluido") {
    const ate = todas.filter(x => x.id <= r.id), i = ate.findLastIndex(x => x.status === "sem-fim"), boas = plural(ate.slice(i + 1).filter(x => x.status === "concluido").length, "teste completo", "testes completos");
    ab("garantia", i >= 0 ? "Se o problema acabou de vez." : "Se a máquina vai aguentar o uso do dia a dia.", i >= 0 ? `${boas} desde o último que parou de repente. É bom sinal, não garantia.` : `${boas} e nenhum parou de repente. É bom sinal, não garantia.`);
  }
  if (t?.subindo.length) ab("subindo", `Até onde ${lista(t.subindo.map(x => ARTIGO[x.s]))} ${t.subindo.length > 1 ? "chegariam" : "chegaria"} em um teste mais longo.`, `Na fase ${fase(t.fase).nome}, ${t.subindo.length === 1 ? "ainda subiu" : "ainda subiram até"} ${graus(Math.max(...t.subindo.map(x => x.delta)))} nos últimos 3 min.`, { fase: t.fase });
  if (base) {
    for (const [a, b] of [[r, base], [base, r]] as const) { const v = a.fases.filter(f => !b.fases.some(x => x.fase === f.fase)).map(f => fase(f.fase).nome); if (v.length) ab(`sem-par-${a.id}`, `Se houve mudança em ${plural(v.length, "fase", "fases")} que o teste de ${quando(b)} não fez.`, `Sem comparação: ${lista(v)}.`); }
    const poucas = comp ? r.fases.filter(f => base.fases.some(x => x.fase === f.fase) && !comp.fases.some(x => x.fase === f.fase)).map(f => fase(f.fase).nome) : [];
    if (poucas.length) ab("poucas", `Se houve mudança na fase ${lista(poucas)}.`, "Um dos testes tem poucas leituras ou fez outra fase logo antes, que muda a temperatura inicial.");
    if (comp) ab("clima", "Quanto da diferença vem do calor do quarto.", comp.ambiente == null ? `${semAr("Falta o ar de fora de um dos testes.")} A tela mostra só a diferença medida.` : `O ar de fora estava ${comp.ambiente === 0 ? "igual ao do" : `${graus(Math.abs(comp.ambiente))} mais ${comp.ambiente > 0 ? "quente" : "frio"} que no`} teste de ${quando(base)}. ${origemAr()}`);
  }
  const sem = [r, base].filter((x): x is Rodada => !!x && x.fases.every(f => f.apuW == null));
  ab("fonte", "Quanto a máquina inteira consome.", `A fonte não tem medição. Só dá para ler o consumo da GPU e da CPU${sem.length ? `, e falta o da CPU ${sem.length === 1 ? "no teste" : "nos testes"} de ${lista(sem.map(quando))}` : ""}.`, { consumo: true });
  return { resultado: out, aberto };
}
export type MedidaFase = Medida & { fase: string; parcial: boolean };
export const medidasDe = (c: Comparacao): MedidaFase[] => c.fases.flatMap(f => f.itens.map(i => ({ ...i, fase: f.fase, parcial: f.parcial })));
/** Uma frase para a comparacao entre dois testes. */
export function resumirTeste(base: Rodada | null, comp: Comparacao | null, vale: (i: MedidaFase) => boolean = () => true): string {
  if (!base) return "Ainda não há outro teste para comparar."; if (!comp) return "";
  const t = medidasDe(comp).filter(vale); if (!t.length) return `${medidasDe(comp).length ? "A fase escolhida não" : "Nenhuma fase"} pode ser comparada com o teste de ${quando(base)}.`;
  const m = porMudanca(t).filter(i => i.veredito === "melhora" || i.veredito === "piora").sort((a, b) => Math.abs(b.bruto) - Math.abs(a.bruto))[0], em = m && fase(m.fase).em;
  return `${m ? `Maior mudança: ${em![0].toLowerCase()}${em!.slice(1)}, ${ARTIGO[m.sensor]} ficou ${graus(Math.abs(m.bruto))} mais ${m.bruto > 0 ? "quente" : m.sensor === "ssd" ? "frio" : "fria"} que no teste de ${quando(base)}.` : `Nenhuma mudança confirmada em relação ao teste de ${quando(base)}.`} Em ${plural(t.length, "comparação", "comparações")}, ${contar(t)}.`;
}
/** Linha escrita quando uma fase termina. */
export function linhaDaFase(r: Rodada, id: string): { texto: string; apoio: string; tom: Tom } {
  const f = r.fases.find(x => x.fase === id)!, n = fase(id), p = { cpu: f.picoCpu, gpu: f.picoGpu, ssd: f.picoSsd }, s = lidos(p, SENSORES).sort((a, b) => LIMITE[a] - p[a]! - (LIMITE[b] - p[b]!))[0], foco = lidos(id === "picos" ? p : f, n.foco);
  if (!s || !foco.length) return { tom: "duvida", texto: `${n.em}, sem leitura de temperatura.`, apoio: s ? `Mais perto do limite: ${NOME[s]}, a ${graus(LIMITE[s] - p[s]!, 0)} dele.` : "Não dá para saber quanto faltou para o limite." };
  const x = LIMITE[s] - p[s]!;
  return { tom: x >= 5 ? "ok" : x > 0 ? "alta" : "limite", texto: `${n.em}, ${lista(foco.map((k, i) => (id === "picos" ? `${ARTIGO[k]} ${i ? "" : "chegou "}a ${graus(p[k]!, 0)}` : `${ARTIGO[k]} ${i ? "" : "terminou "}em ${curto(f[k]!)}${NB}°C`)))}.`, apoio: x > 0 ? `Mais perto do limite: ${NOME[s]}, a ${graus(x, 0)} dele.` : `${NOME[s]} chegou ao limite.` };
}

/* ---------- periodo ---------- */
/** Primeiro e ultimo dia do periodo; `ref` e hoje, ou o ultimo dia da semana simulada. */
export function janela(p: string, ref: string, primeiro: string): [string, string] {
  if (p === "tudo") return [primeiro, ref];
  const m = /^(\d{4}-\d\d-\d\d)\.\.(\d{4}-\d\d-\d\d)$/.exec(p); if (m) return m[1] <= m[2] ? [m[1], m[2]] : [m[2], m[1]];
  return [somaDias(ref, 1 - (Number(p) || 7)), ref];
}
