// Um montador por tela. Cada um recebe o que a tela ja calculou (filtros, titulo, comparacoes) e so organiza: o arquivo nao pode discordar do que esta na frente da pessoa.
import type { Comparacao, Contexto, Detalhe, Dia, ItemDia, Leitura, Recorte, Rodada } from "@/lib/api";
import type { Estado } from "../estado";
import { diaNum } from "../pecas";
import { concluir, concluirDia, contar, ehJogo, explicaOposto, type Frase, fraseItens, linhaDaFase, medidasDe, onde, porMudanca, porPeso, tempoUso, testesDo } from "../regras";
import { dataHora, ddmm, deAte, diaCurto, duracao, fase, hhmm, hora, lista, minutoDe, NOME, nomeApp, nomeUso, plural, quando, type Sensor, SENSORES } from "../texto";
import { agoraIso, type Celula, type Coluna, cru, type Curva, type Grafico, type Relatorio, relatorio, type Secao, type Tabela, type Traco } from "./modelo";
import { aberto, AR, arFora, arMudou, col, COLUNAS_COMPARA, dominio, eixoW, filtro, fraseAr, frases, haltere, lerColuna, limites, limitesDe, limiteW, linhaCompara, maximos, type Picos, type PicoTela, RESSALVA, serieUso, temp, termicas } from "./pedacos";

type Texto = { titulo: string; apoio: string[] };
type Max = { picos: Picos; w: PicoTela; S: Sensor[] };
/** Quadro do grafico da tela, ja com o eixo Y escolhido por ela. */
export type QuadroTela = { titulo: string; unidade: string; series: { chave: string; nome: string }[]; y: [number, number]; limites?: { y: number; nome: string }[] };
type LinhaTela = Record<string, unknown>;

const TRACO: Record<string, Traco> = { cpu: "cpu", gpu: "gpu", ssd: "ssd", cpuUso: "cpu", gpuUso: "gpu", w: "gpu", apu: "cpu", lido: "ssd", escrito: "antes", ram: "neutro", swap: "antes" };
const CASAS: Record<string, number> = { "%": 0, W: 0 };
/** Leituras ao longo do tempo, com as colunas dos quadros da tela. */
function leiturasDe(id: string, nome: string, tempoCol: Coluna[], quadros: QuadroTela[], linhas: { cab: Celula[]; v: LinhaTela }[], amostra?: number): Tabela {
  const C = quadros.flatMap(q => q.series.map(s => ({ ...s, un: q.unidade })));
  return { id, nome, amostra, colunas: [...tempoCol, ...C.map(s => col(s.chave, s.nome, "numero", { unidade: s.un, casas: CASAS[s.un] ?? 1 }))], linhas: linhas.map(l => [...l.cab, ...C.map(s => cru(l.v[s.chave] as number | null))]) };
}
const graficosDe = (tabela: string, quadros: QuadroTela[], g: Pick<Grafico, "eixo" | "t" | "x" | "quebra"> & { pico?: Grafico["pico"] }): Grafico[] =>
  quadros.map((q, n) => ({ ...g, pico: n ? null : g.pico, tabela, titulo: q.titulo, unidade: q.unidade, y: q.y, limites: q.limites, baixo: n > 0, series: q.series.map((s): Curva => ({ coluna: s.chave, nome: s.nome, traco: TRACO[s.chave] ?? "neutro" })) }));

/* ---------- dias ---------- */
export type Mudou = { uso: string; ant: Dia; itens: ItemDia[] | null | undefined };
export function relatorioDias({ e, dias, rs, de, ate, D, S, serie, muda, comparados, titulo, apoio, picos, w }: Texto & Max & { e: Estado; dias: Dia[]; rs: Rodada[]; de: string; ate: string; D: Dia[]; serie: string; /** O que a coluna "Melhorou ou piorou?" mostra. */ muda: (d: Dia) => Mudou | null; /** Dias que a lista compara. */ comparados: Dia[] }): Relatorio {
  const ini = de < dias[0].data ? dias[0].data : de, ordem = [...D].reverse(), ram = e.s === "ram", um = (e.s && !ram ? e.s : "") as Sensor | "";
  const usoDe = (d: Dia): number | null => (e.uso === "ocioso" ? d.ocioso?.minutos ?? null : d.usos.find(u => u.app === e.uso)?.minutos ?? null);
  const M = new Map(ordem.map(d => { const m = muda(d); return [d, { m, itens: m?.itens?.filter(i => S.includes(i.sensor)) ?? [] }]; })), cons: { c: Coluna; v: (d: Dia) => Celula }[] = [];
  const poe = (c: Coluna, v: (d: Dia) => Celula) => cons.push({ c, v });
  poe(col("dia", "Dia", "data"), d => d.data); poe(col("situacao", "Situação"), d => concluirDia(d, testesDo(d.data, rs)).selo); poe(col("medicao_min", "Medição", "minutos", { unidade: "min" }), d => cru(d.ligadoMin));
  poe(col("mais_pesou", "O que mais pesou", "texto", { vazio: "sem leitura" }), d => { const u = porPeso(d)[0]; return u ? nomeApp(u.app) : null; }); poe(col("mais_pesou_min", "Tempo do que mais pesou", "minutos", { unidade: "min", so: "dados" }), d => cru(porPeso(d)[0]?.minutos));
  if (e.uso) poe(col("uso_filtrado_min", `Tempo de ${nomeUso(e.uso)}`, "minutos", { unidade: "min", vazio: "sem este uso" }), d => cru(usoDe(d)));
  if (ram) { poe(col("memoria_maxima", "Memória máxima", "numero", { unidade: "GB" }), d => cru(d.metricas.ram && d.metricas.ram.max / 1024)); poe(col("memoria_media", "Memória média", "numero", { unidade: "GB" }), d => cru(d.metricas.ram && d.metricas.ram.media / 1024)); }
  else for (const s of S) poe(temp(s, `Máxima ${NOME[s]}`, `maxima_${s}`), d => d.metricas[s]?.max ?? null);
  if (um) poe(temp(um, `Média ${NOME[um]}`, `media_${um}`), d => d.metricas[um]?.media ?? null);
  if (um && um !== "ssd") { const cpu = um === "cpu"; poe(col(`uso_medio_${um}`, `Uso médio ${NOME[um]}`, "numero", { unidade: "%", casas: 0 }), d => d.metricas[cpu ? "cpuUso" : "gpuUso"]?.media ?? null); poe(col(`consumo_medio_${um}`, `Consumo médio ${NOME[um]}`, "numero", { unidade: "W", casas: 0 }), d => d.metricas[cpu ? "apuW" : "gpuW"]?.media ?? null); }
  poe(arFora(), d => d.clima?.media ?? null);
  poe(col("mudou", "Melhorou ou piorou?", "texto", { so: "pdf" }), d => { const { m, itens } = M.get(d)!; return !m ? (e.uso && usoDe(d) == null ? "sem este uso" : comparados.includes(d) ? "primeiro dia para comparar" : "fora desta lista: exporte o dia") : itens.length ? `${contar(itens)}, em relação a ${ddmm(m.ant.data)}` : m.itens?.length ? "sem leitura para comparar" : "não deu para comparar"; });
  poe(col("comparado_com", "Comparado com", "data", { so: "dados" }), d => M.get(d)!.m?.ant.data ?? null); poe(col("uso_comparado", "Uso comparado", "texto", { so: "dados" }), d => { const m = M.get(d)!.m; return m && nomeUso(m.uso); });
  for (const s of S) { const i = (d: Dia) => M.get(d)!.itens.find(x => x.sensor === s); poe(col(`medido_${s}`, `Medido ${NOME[s]}`, "numero", { unidade: "°C", so: "dados" }), d => i(d)?.bruto ?? null); poe(col(`descontado_${s}`, `Descontado ${NOME[s]}`, "numero", { unidade: "°C", so: "dados" }), d => i(d)?.ajustado ?? null); poe(col(`veredito_${s}`, `Conclusão ${NOME[s]}`, "veredito", { so: "dados" }), d => i(d)?.veredito ?? null); }
  const comp = ordem.flatMap(d => { const { m, itens } = M.get(d)!; return m ? itens.map((i): Celula[] => [d.data, m.ant.data, nomeUso(m.uso), ...linhaCompara(i)]) : []; });
  return relatorio({
    aba: "dias", alvo: `${ini}_${ate}`, nome: "Dias", periodo: { de: ini, ate }, conclusao: { texto: titulo, apoio }, filtros: [filtro.periodo(e, ini, ate), filtro.uso(e), filtro.sensor(e, true)], limites: limites(S), principal: "dias",
    maximas: D.length ? maximos(D.length > 1 ? "Máximas do período" : `Máximas de ${ddmm(D[0].data)}`, picos, w, S) : null,
    secoes: [{ titulo: "Dia a dia", tabela: { id: "dias", nome: "Dia a dia", colunas: cons.map(x => x.c), linhas: ordem.map(d => cons.map(x => x.v(d))) }, notas: ["Esquentou: CPU ou GPU a partir de 80 °C, ou SSD a partir de 70 °C."] },
      serieUso({ dias, de: ini, ate, uso: serie, S, jogo: ehJogo(dias, serie), titulo: `${onde(serie, ehJogo(dias, serie))}, ao longo dos dias` }),
      ...(comp.length ? [{ titulo: "Cada dia em relação ao anterior de mesmo uso", tabela: { id: "comparacoes", nome: "Comparações", colunas: [col("dia", "Dia", "data"), col("comparado_com", "Comparado com", "data"), col("uso", "Uso"), ...COLUNAS_COMPARA], linhas: comp } }] : [])],
    ressalvas: [RESSALVA.ar, RESSALVA.comparar, RESSALVA.semFim, RESSALVA.vazio],
  });
}

/* ---------- comparacao dia com dia, usada em "Um dia" e em "Comparar" ---------- */
type Bloco = { uso: string; a: Dia; b: Dia; itens: ItemDia[] };
function secaoCompara(titulo: string, blocos: Bloco[], dias: Dia[], S: Sensor[]): Secao {
  const B = blocos.map(x => ({ ...x, lidos: x.itens.filter(i => S.includes(i.sensor)), jogo: ehJogo(dias, x.uso) })).filter(x => x.itens.length);
  const nome = (x: (typeof B)[number]) => `${nomeUso(x.uso)}${x.jogo ? ", só jogando" : ""}`;
  return { titulo, frases: B.map(x => ({ texto: x.lidos.length ? fraseItens(onde(x.uso, x.jogo), x.lidos) : `${onde(x.uso, x.jogo)}: falta a leitura deste sensor em um dos dois dias.`, apoio: [explicaOposto(x.lidos), `Antes: ${duracao(x.itens[0].minutos[0])} em ${ddmm(x.a.data)}. Depois: ${duracao(x.itens[0].minutos[1])} em ${ddmm(x.b.data)}.`, fraseAr(arMudou(x.itens[0]))].filter(Boolean).join(" ") })),
    halteres: B.flatMap(x => x.lidos.map(i => haltere(i, `${nome(x)} (${ddmm(x.a.data)} e ${ddmm(x.b.data)})`))),
    tabela: { id: "comparacao", nome: titulo, colunas: [col("uso", "Uso"), col("dia_antes", "Dia antes", "data"), col("dia_depois", "Dia depois", "data"), ...COLUNAS_COMPARA, col("minutos_antes", "Tempo antes", "minutos", { unidade: "min", so: "dados" }), col("minutos_depois", "Tempo depois", "minutos", { unidade: "min", so: "dados" })],
      linhas: B.flatMap(x => x.lidos.map((i): Celula[] => [nome(x), x.a.data, x.b.data, ...linhaCompara(i), cru(i.minutos[0]), cru(i.minutos[1])])) },
    notas: ["Médias. Compara só o que se repetiu nos dois dias, com pelo menos 5 minutos em cada um. O mesmo jogo ou app pode exigir mais em um dia que no outro."] };
}

/* ---------- um dia ---------- */
export type ParDia = { uso: string; ant: Dia; itens: ItemDia[] | null | undefined };
export function relatorioDia({ e, d, dias, testes, S, quadros, linhas, X, pico, pares, fixo, resultado, emAberto, selo, titulo, apoio, picos, w }: Texto & Max & { e: Estado; d: Dia; dias: Dia[]; testes: Rodada[]; quadros: QuadroTela[]; /** cv.out: minutos do grafico, com os vazios. */ linhas: LinhaTela[]; X: [number, number]; pico?: { t: number; v: number; nome: string } | null; pares: ParDia[]; fixo?: Dia | null; resultado: Frase[]; emAberto: Frase[]; selo: string }): Relatorio {
  const med = linhas.filter(l => l.cpu !== undefined), t = med.map(l => Number(l.t)), cada = Math.max(1, Math.ceil(med.length / 150));
  const minutos = leiturasDe("minutos", "Minuto a minuto", [col("instante", "Data e hora", "instante", { so: "dados" }), col("hora", "Hora", "hora", { so: "pdf" }), col("uso", "Na tela", "texto", { so: "dados" })], quadros, med.map((l, n) => ({ cab: [`${d.data} ${hhmm(t[n])}:00`, hhmm(t[n]), (l.nota as string | undefined) ?? null], v: l })), cada);
  const us = [...porPeso(d), ...d.usos.filter(u => !u.medidos)], trechos = (l: Contexto["intervalos"]) => l.map(i => deAte(hora(i.inicio), hora(i.fim))).join("; ");
  const linhaUso = (u: Contexto, recorte: string, min: number, r: Recorte | Contexto | null): Celula[] => { const ok = !!r && r.medidos >= 5; return [nomeApp(u.app), u.categoria, recorte, cru(min), cru(r?.medidos ?? 0), ...SENSORES.map(s => (ok ? r[s]?.media ?? null : null)), ok ? r.gpuW?.media ?? null : null, r?.arExterno ?? null, trechos(recorte === "jogando" ? u.intervalosFoco : u.intervalos)]; };
  const usos: Tabela = { id: "usos", nome: "O que pesou", colunas: [col("uso", "Uso"), col("categoria", "Categoria", "texto", { so: "dados" }), col("como", "Como"), col("minutos", "Tempo", "minutos", { unidade: "min" }), col("medidos", "Tempo medido", "minutos", { unidade: "min" }), ...SENSORES.map(s => temp(s, `Média ${NOME[s]}`, s, { vazio: "–" })), col("gpu_w", "Média GPU", "numero", { unidade: "W", casas: 0, vazio: "–" }), arFora(), col("trechos", "Trechos", "texto", { so: "dados" })],
    linhas: us.flatMap(u => { const j = Math.min(u.minutosFoco, u.minutos); return u.deteccao === "processo" ? [linhaUso(u, "jogando", j, u.emFoco), ...(u.segundoPlano || u.minutos - j > 0 ? [linhaUso(u, "em segundo plano", u.minutos - j, u.segundoPlano)] : [])] : [linhaUso(u, "em uso", u.minutos, u)]; }) };
  if (d.ocioso) { const o = d.ocioso; usos.linhas.push([nomeUso("ocioso"), null, null, o.minutos, o.minutos, ...SENSORES.map(s => o[s]), null, o.arExterno, null]); }
  const blocos = pares.flatMap(p => (p.itens?.length ? [{ uso: p.uso, a: p.ant, b: d, itens: p.itens }] : [])), usoSel = d.usos.find(u => u.app === e.uso);
  const secoes: Secao[] = [{ titulo: "Como foi o dia", frases: [...frases(resultado), ...(usoSel ? [{ texto: `${nomeApp(usoSel.app)}: ${tempoUso(usoSel)}` }] : [])] },
    ...(med.length ? [{ titulo: "Minuto a minuto", graficos: graficosDe("minutos", quadros, { eixo: "relogio", t, x: X, quebra: 2, pico }), notas: ["A linha é a média de cada minuto, então a máxima do dia pode ficar acima dela. Onde não há linha, não houve medição."] }] : []),
    { titulo: "O que pesou", tabela: usos, notas: ["Temperaturas médias, só com 5 minutos medidos ou mais. Traço: menos que isso, ou sem leitura. Com um jogo aberto, o minuto conta para o jogo, mesmo em segundo plano."] }];
  if (testes.length) secoes.push({ titulo: "Testes do dia", tabela: { id: "testes", nome: "Testes do dia", colunas: [col("inicio", "Início", "instante"), col("resultado", "Resultado"), col("duracao", "Duração", "segundos", { unidade: "s" }), col("ultima_fase", "Última fase")], linhas: testes.map(x => [x.inicio, concluir(x).selo, x.duracao, fase(x.ultimaFase).nome]) } });
  if (blocos.length) secoes.push(secaoCompara(fixo ? `Comparado com ${ddmm(fixo.data)}` : "Comparado com dias de mesmo uso", blocos, dias, S));
  secoes.push(...aberto(emAberto)); if (med.length) secoes.push({ titulo: "Leituras", tabela: minutos });
  return relatorio({
    aba: "dia", alvo: d.data, nome: `Dia ${diaCurto(d.data)}`, periodo: { de: d.data, ate: d.data }, conclusao: { texto: titulo, selo, apoio }, filtros: [filtro.uso(e), filtro.sensor(e, true), filtro.outro("comparar_com", "Comparar com", fixo?.data ?? null, fixo ? diaCurto(fixo.data) : "Último dia com o mesmo uso")],
    limites: limites(S), maximas: maximos("Máximas do dia", picos, w, S), secoes, principal: med.length ? "minutos" : "usos", ressalvas: [RESSALVA.ar, ...(blocos.length ? [RESSALVA.comparar] : []), RESSALVA.semFim, RESSALVA.vazio],
  });
}

/* ---------- comparar dias e usos ---------- */
export function relatorioCompararDias({ e, porUso, a, b, uso, blocos, dias, S, de, ate, semPar = [], titulo, apoio }: Texto & { e: Estado; porUso: boolean; a: Dia; b: Dia; uso: string; blocos: { uso: string; itens: ItemDia[] }[]; dias: Dia[]; S: Sensor[]; de: string; ate: string; /** Frases de "Sem par, fora da comparacao". */ semPar?: string[] }): Relatorio {
  const ini = de < dias[0].data ? dias[0].data : de, secoes: Secao[] = [secaoCompara(porUso ? "Antes e depois" : `${ddmm(a.data)} e ${ddmm(b.data)}, uso por uso`, blocos.map(x => ({ ...x, a, b })), dias, S)];
  if (porUso) secoes.push(serieUso({ dias, de: ini < a.data ? ini : a.data, ate: ate > b.data ? ate : b.data, uso, S, jogo: ehJogo(dias, uso), titulo: `${onde(uso, ehJogo(dias, uso))}, em cada dia`, marcas: [{ t: diaNum(a.data), nome: "Antes" }, { t: diaNum(b.data), nome: "Depois" }] }));
  if (semPar.length) secoes.push({ titulo: "Sem par, fora da comparação", frases: semPar.map(texto => ({ texto })) });
  return relatorio({
    aba: porUso ? "comparar-usos" : "comparar-dias", alvo: `${a.data}_${b.data}`, nome: porUso ? `Comparar ${nomeUso(uso)}` : "Comparar dias", periodo: { de: a.data, ate: b.data }, conclusao: { texto: titulo, apoio },
    filtros: [filtro.outro("modo", "Comparação", porUso ? "uso" : "dia", porUso ? "Mesmo uso" : "Dia com dia"), filtro.outro("antes", "Antes", a.data, diaCurto(a.data)), filtro.outro("depois", "Depois", b.data, diaCurto(b.data)), filtro.periodo(e, ini, ate), filtro.uso(e, porUso ? uso : undefined), filtro.sensor(e)],
    limites: limites(S), maximas: null, secoes, principal: "comparacao", ressalvas: [RESSALVA.ar, RESSALVA.comparar],
  });
}

/* ---------- comparar testes ---------- */
function secaoFases(titulo: string, a: Rodada, b: Rodada, c: Comparacao, S: Sensor[], so: string): Secao {
  const M = medidasDe(c).filter(i => S.includes(i.sensor) && (!so || i.fase === so)), tem = (r: Rodada, f: string) => r.fases.some(x => x.fase === f), nomes = (l: string[]) => lista(l.map(f => fase(f).nome));
  const fora = [...new Set([...a.fases, ...b.fases].map(f => f.fase))].filter(f => (!so || f === so) && !c.fases.some(x => x.fase === f)), inc = [...new Set(M.filter(i => i.parcial).map(i => i.fase))];
  const notas = ([["Fase incompleta em um dos testes", inc], [`Fases que o teste de ${quando(a)} não fez`, fora.filter(f => !tem(a, f))], [`Fases que o teste de ${quando(b)} não fez`, fora.filter(f => !tem(b, f))], ["Fases com poucas leituras ou que vieram depois de outra fase", fora.filter(f => tem(a, f) && tem(b, f))]] as [string, string[]][]).filter(x => x[1].length).map(([t, l]) => `${t}: ${nomes(l)}.`);
  return { titulo, halteres: M.map(i => haltere(i, fase(i.fase).nome)), frases: M.length ? [] : [{ texto: so ? "Esta fase não pode ser comparada entre os dois testes." : "Estes dois testes não têm nenhuma fase para comparar." }],
    tabela: { id: "comparacao", nome: titulo, colunas: [col("fase", "Fase"), ...COLUNAS_COMPARA, col("fase_completa", "Fase completa")], linhas: (so ? M : porMudanca(M)).map((i): Celula[] => [fase(i.fase).nome, ...linhaCompara(i), i.parcial ? "não" : "sim"]) },
    notas: ["Média no fim de cada fase.", ...(M.length ? [fraseAr(c.ambiente)] : []), ...notas] };
}
export function relatorioCompararTestes({ e, a, b, c, S, sobreposta, titulo, apoio }: Texto & { e: Estado; a: Rodada; b: Rodada; c: Comparacao; S: Sensor[]; /** Linhas de useSobreposta: t, a_cpu, d_cpu... */ sobreposta?: { fase: string; linhas: LinhaTela[] } | null }): Relatorio {
  const secoes = [secaoFases(e.fase ? fase(e.fase).nome : "Todas as fases", a, b, c, S, e.fase)], L = sobreposta?.linhas;
  if (L?.length) {
    const nome = `${fase(sobreposta!.fase).nome}, segundo a segundo`, y = dominio(L.flatMap(l => S.flatMap(s => [l["a_" + s] as number, l["d_" + s] as number])));
    const tabela: Tabela = { id: "sobreposta", nome, amostra: L.length < 200 ? 5 : 10, colunas: [col("segundo", "Tempo", "segundos", { unidade: "s" }), ...S.flatMap(s => [temp(s, `${NOME[s]} antes`, `a_${s}`, { casas: 0 }), temp(s, `${NOME[s]} depois`, `d_${s}`, { casas: 0 })])], linhas: L.map(l => [Number(l.t), ...S.flatMap(s => [cru(l["a_" + s] as number), cru(l["d_" + s] as number)])]) };
    secoes.push({ titulo: nome, tabela, graficos: S.map(s => ({ titulo: NOME[s], unidade: "°C", eixo: "teste", tabela: tabela.id, t: L.map(l => Number(l.t)), x: [0, Math.max(1, Number(L.at(-1)!.t))], y, limites: limitesDe([s]), baixo: true, series: [{ coluna: "a_" + s, nome: `Antes, ${quando(a)}`, traco: "antes" }, { coluna: "d_" + s, nome: `Depois, ${quando(b)}`, traco: s }] })) });
  }
  return relatorio({
    aba: "comparar-testes", alvo: `${a.id}_${b.id}`, nome: "Comparar testes", periodo: { de: a.inicio.slice(0, 10), ate: b.inicio.slice(0, 10) }, conclusao: { texto: titulo, apoio: [...apoio, `Antes: teste de ${quando(a)}, ${concluir(a).selo.toLowerCase()}. Depois: teste de ${quando(b)}, ${concluir(b).selo.toLowerCase()}.`] },
    filtros: [filtro.outro("modo", "Comparação", "teste", "Teste com teste"), filtro.outro("antes", "Antes", a.id, quando(a)), filtro.outro("depois", "Depois", b.id, quando(b)), filtro.fase(e), filtro.sensor(e)], limites: limites(S), maximas: null, secoes, principal: "comparacao", ressalvas: [RESSALVA.ar, RESSALVA.comparar, RESSALVA.semFim],
  });
}

/* ---------- testes ---------- */
export function relatorioTestes({ e, V, S, f, de, ate, ant, comparacao, titulo, apoio }: Texto & { e: Estado; /** Testes do periodo. */ V: Rodada[]; S: Sensor[]; /** Fase do grafico. */ f: string; de: string; ate: string; ant: (r: Rodada) => Rodada | null; comparacao: (a: Rodada, r: Rodada) => Comparacao | null | undefined }): Relatorio {
  const L = [...V].reverse().map(r => { const a = ant(r), c = a && comparacao(a, r); return { r, a, m: c ? medidasDe(c).filter(i => S.includes(i.sensor) && (!e.fase || i.fase === e.fase)) : [], x: r.fases.find(y => y.fase === e.fase) }; });
  const testes: Tabela = { id: "testes", nome: "Todos os testes", colunas: [col("inicio", "Teste", "instante"), col("id", "Id", "texto", { so: "dados" }), col("resultado", "Resultado"), col("duracao", "Duração", "segundos", { unidade: "s" }), col("ultima_fase", "Última fase", "texto", { so: "dados" }), ...S.map(s => (e.fase ? temp(s, NOME[s], s, { vazio: "–" }) : temp(s, `Máxima ${NOME[s]}`, `maxima_${s}`, { casas: 0 }))), ...(e.fase ? [col("fase_situacao", "Fase")] : []), arFora(), col("comparado_com", "Comparado com", "instante", { vazio: "primeiro teste", so: "dados" }), col("mudou", "Em relação ao anterior", "texto", { vazio: "nada para comparar" })],
    linhas: L.map(({ r, a, m, x }) => [r.inicio, r.id, concluir(r).selo, r.duracao, fase(r.ultimaFase).nome, ...S.map(s => (e.fase ? x?.[s] ?? null : r.picos[s])), ...(e.fase ? [x ? (x.completa ? "completa" : "incompleta") : "não feita"] : []), r.clima?.temp ?? null, a?.inicio ?? null, m.length ? contar(m) : a ? null : "primeiro teste"]) };
  const F = V.map(r => ({ r, x: r.fases.find(y => y.fase === f) })), nf = `${fase(f).nome}: temperatura em cada teste`;
  const porFase: Tabela = { id: "fase_por_teste", nome: nf, colunas: [col("inicio", "Teste", "instante"), ...S.map(s => temp(s, NOME[s], s, { vazio: "–" })), arFora("ar_fora", { vazio: "–" }), col("situacao", "Fase")], linhas: F.map(({ r, x }) => [r.inicio, ...S.map(s => x?.[s] ?? null), x ? r.clima?.temp ?? null : null, x ? (x.completa ? "completa" : "incompleta") : "não feita"]) };
  const com = F.filter(({ x }) => x && S.some(s => x[s] != null)), secoes: Secao[] = [{ titulo: "Todos os testes", tabela: testes, notas: [`${e.fase ? `Temperaturas no fim da fase ${fase(f).nome}.` : "Máximas de cada teste."} Cada teste é comparado com o anterior, mesmo que o filtro esconda esse anterior.`] }];
  secoes.push(com.length ? { titulo: nf, tabela: porFase, notas: ["Cada ponto é a média das últimas 20 leituras da fase. Ponto vazado: a fase não terminou."], graficos: [{ titulo: nf, unidade: "°C", eixo: "data", tabela: porFase.id, t: V.map(r => diaNum(r.inicio) + minutoDe(r.inicio) / 1440), x: [diaNum(V[0].inicio), diaNum(V.at(-1)!.inicio) + 1], y: dominio(S.concat().flatMap(s => lerColuna(porFase, s)).concat(lerColuna(porFase, "ar_fora"))), series: [AR, ...termicas(S)], limites: limitesDe(S), pontos: true, vazados: F.map(({ x }) => !!x && !x.completa) }] } : { titulo: nf, frases: [{ texto: "Nenhum teste do período fez esta fase." }] });
  const cs = L.flatMap(({ r, a, m }) => (a ? m.map((i): Celula[] => [r.inicio, a.inicio, fase(i.fase).nome, ...linhaCompara(i)]) : [])); if (cs.length) secoes.push({ titulo: "Cada teste em relação ao anterior", soDados: true, tabela: { id: "comparacoes", nome: "Comparações", colunas: [col("inicio", "Teste", "instante"), col("comparado_com", "Comparado com", "instante"), col("fase", "Fase"), ...COLUNAS_COMPARA], linhas: cs } });
  return relatorio({ aba: "testes", alvo: `${de}_${ate}`, nome: "Testes", periodo: { de, ate }, conclusao: { texto: titulo, apoio }, filtros: [filtro.periodo(e, de, ate), filtro.fase(e), filtro.sensor(e)], limites: limites(S), maximas: null, secoes, principal: "testes", ressalvas: [RESSALVA.ar, RESSALVA.comparar, RESSALVA.semFim, RESSALVA.vazio] });
}

/* ---------- um teste ---------- */
export function relatorioTeste({ e, r, base, comp, L, F, S, resultado, emAberto, titulo, apoio, picos, w, aoVivo }: Texto & Max & { e: Estado; r: Rodada; base: Rodada | null; comp: Comparacao | null; L: Leitura[]; /** Fases do plano, com o filtro. */ F: [string, number][]; resultado: Frase[]; emAberto: Frase[]; aoVivo?: boolean }): Relatorio {
  const c = concluir(r), D = e.fase ? L.filter(l => l.fase === e.fase) : L, gpu = S.includes("gpu"), t = D.map(l => l.t), x: [number, number] = e.fase && t.length ? [t[0], t.at(-1)!] : [0, Math.max(1, L.at(-1)?.t ?? 1)];
  const faixas = [...new Set(D.map(l => l.fase))].map(f => { const q = D.filter(l => l.fase === f); return { nome: fase(f).curto, de: q[0].t, ate: q.at(-1)!.t }; });
  const leituras: Tabela = { id: "leituras", nome: "Leituras", amostra: 10, colunas: [col("instante", "Data e hora", "instante", { so: "dados" }), col("hora", "Hora", "hora", { so: "pdf" }), col("segundo", "Segundo do teste", "numero", { unidade: "s", so: "dados" }), col("fase", "Fase"), ...S.map(s => temp(s, NOME[s], s, { casas: 0 })), col("gpu_w", "Consumo da GPU", "numero", { unidade: "W" }), col("cpu_w", "Consumo da CPU", "numero", { unidade: "W" }), col("gpu_uso", "Uso da GPU", "numero", { unidade: "%", casas: 0, so: "dados" }), col("ram_mb", "RAM em uso", "numero", { unidade: "MB", casas: 0, so: "dados" }), col("ssd_lido_kbs", "Leitura do SSD", "numero", { unidade: "kB/s", casas: 0, so: "dados" }), col("ssd_gravado_kbs", "Gravação no SSD", "numero", { unidade: "kB/s", casas: 0, so: "dados" })], linhas: D.map(l => [l.hora, l.hora.slice(11), l.t, fase(l.fase).nome, ...S.map(s => l[s]), l.gpuW, l.apuW, l.gpuUso, l.ramMb, l.ssdLidoKbs, l.ssdGravadoKbs]) };
  const fases: Tabela = { id: "fases", nome: "Fases do teste", colunas: [col("fase", "Fase"), col("previsto", "Previsto", "segundos", { unidade: "s" }), col("situacao", "Situação"), col("leituras", "Leituras", "numero", { casas: 0, vazio: "0" }), ...S.map(s => temp(s, NOME[s], s, { vazio: "–" })), ...S.map(s => temp(s, `Máxima ${NOME[s]}`, `maxima_${s}`, { casas: 0, vazio: "–" })), ...(gpu ? [col("gpu_w", "Consumo da GPU", "numero", { unidade: "W", casas: 0, vazio: "–" })] : [])],
    linhas: F.map(([id, s]) => { const f = r.fases.find(y => y.fase === id), p = f && { cpu: f.picoCpu, gpu: f.picoGpu, ssd: f.picoSsd }; return [fase(id).nome, s, !f ? (r.puladas.some(x => x.fase === id) ? "Pulada" : "Não feita") : f.completa ? "Completa" : r.status === "rodando" ? "Em andamento" : "Parou aqui", f?.n ?? 0, ...S.map(k => f?.[k] ?? null), ...S.map(k => p?.[k] ?? null), ...(gpu ? [f?.gpuW ?? null] : [])]; }) };
  const g = (titulo: string, unidade: string, y: [number, number], series: Curva[], limites: Grafico["limites"], baixo: boolean): Grafico => ({ titulo, unidade, eixo: "teste", tabela: "leituras", t, x, y, series, limites, fases: e.fase ? [] : faixas, baixo, quebra: 15 });
  const secoes: Secao[] = [{ titulo: aoVivo ? "Fases que já terminaram" : "Resultado do teste", frases: resultado.length ? frases(resultado) : [{ texto: "Nenhuma fase terminou ainda." }] }, ...(D.length ? [{ titulo: e.fase ? `${fase(e.fase).nome}, a cada segundo` : "Do início ao fim", graficos: [g("Temperaturas", "°C", [20, 100], termicas(S), limitesDe(S), false), ...(gpu ? [g("Consumo da GPU", "W", eixoW(L.map(l => l.gpuW)), [{ coluna: "gpu_w", nome: "Consumo da GPU", traco: "gpu" }], limiteW(), true)] : [])] }] : e.fase && L.length ? [{ titulo: fase(e.fase).nome, frases: [{ texto: `Este teste não fez a fase ${fase(e.fase).nome}.` }] }] : []),
    { titulo: "Fases do teste", tabela: fases, notas: ["Temperaturas no fim da fase: média das últimas 20 leituras. Traço: fase não feita ou sensor sem leitura."] }];
  if (base && comp) secoes.push(secaoFases(`O que mudou em relação ao teste de ${quando(base)}`, base, r, comp, S, e.fase));
  secoes.push(...aberto(emAberto)); if (D.length) secoes.push({ titulo: "Leituras", tabela: leituras });
  return relatorio({
    aba: "teste", alvo: r.id, nome: `Teste de ${quando(r)}`, periodo: { de: r.inicio, ate: r.fim }, conclusao: { texto: titulo, selo: c.selo, apoio }, limites: limites(S), principal: D.length ? "leituras" : "fases",
    filtros: [filtro.fase(e), filtro.sensor(e), ...(aoVivo ? [] : [filtro.outro("comparar_com", "Comparar com", base?.id ?? null, base ? `Teste de ${quando(base)}` : "Não há outro teste")])],
    maximas: maximos(aoVivo ? "Leitura agora" : "Máximas do teste", picos, w, S, aoVivo), secoes, ressalvas: [RESSALVA.ar, ...(comp ? [RESSALVA.comparar] : []), RESSALVA.semFim, RESSALVA.vazio],
  });
}

/* ---------- agora ---------- */
export type AmostraTela = { ts: number } & Record<string, number | null>;
export function relatorioAgora({ e, A, D, quadros, S, titulo, apoio, picos, w }: Texto & Max & { e: Estado; A: AmostraTela[]; /** A mesma leitura, nas unidades do grafico. */ D: LinhaTela[]; quadros: QuadroTela[] }): Relatorio {
  const a = A.at(-1)!, h = dataHora(a.ts), ini = dataHora(A[0].ts), t = D.map(l => Number(l.t)), ver = (s: string) => !e.s || e.s === s, div = (k: string) => cru(a[k] == null ? null : a[k]! / 1024);
  const comp: Celula[][] = [...(ver("cpu") ? [["CPU", "Temperatura", a.cpu_c, "°C"], ["CPU", "Uso", a.cpu_uso, "%"], ["CPU", "Consumo", a.apu_w, "W"]] : []), ...(ver("gpu") ? [["GPU", "Temperatura", a.gpu_c, "°C"], ["GPU", "Uso", a.gpu_uso, "%"], ["GPU", "Consumo", a.gpu_w, "W"]] : []), ...(ver("ssd") ? [["SSD", "Temperatura", a.ssd_c, "°C"], ["SSD", "Leitura", div("ssd_lido_kbs"), "MB/s"], ["SSD", "Escrita", div("ssd_escrito_kbs"), "MB/s"]] : []), ...(ver("ram") ? [["Memória", "Em uso", div("ram_mb"), "GB"], ["Memória", "Swap", div("swap_mb"), "GB"]] : [])].map(l => l.map(x => x ?? null));
  const leituras = leiturasDe("leituras", "Últimas leituras", [col("instante", "Data e hora", "instante")], quadros, A.map((m, i) => ({ cab: [dataHora(m.ts)], v: D[i] })));
  return relatorio({
    aba: "agora", alvo: h.slice(0, 16).replace(":", "").replace(" ", "-"), nome: "Agora", periodo: { de: ini, ate: h }, conclusao: { texto: titulo, apoio }, filtros: [filtro.sensor(e, true)], limites: limites(S), maximas: maximos("Última leitura", picos, w, S, true), principal: "leituras",
    secoes: [{ titulo: `Componentes às ${h.slice(11)}`, tabela: { id: "componentes", nome: "Componentes", colunas: [col("componente", "Componente"), col("medida", "Medida"), col("valor", "Valor", "numero"), col("unidade", "Unidade")], linhas: comp } },
      { titulo: A.length > 1 ? `Últimos ${plural(Math.max(1, Math.round((a.ts - A[0].ts) / 60)), "minuto", "minutos")}` : "Última leitura", tabela: leituras, graficos: A.length > 1 ? graficosDe("leituras", quadros, { eixo: "relogio", t, x: [t[0], t.at(-1)!], quebra: 2 }) : [] }],
    ressalvas: [RESSALVA.vazio],
  });
}
/** Teste em andamento: o que ja foi lido, sem conclusao nem comparacao. */
export function relatorioTesteAgora({ e, detalhe: { resumo: r, leituras: L }, plano, ...p }: Texto & Max & { e: Estado; detalhe: Detalhe; plano: [string, number][] }): Relatorio {
  const sem = { ...e, fase: "" }, prontas = [...new Set(L.map(l => l.fase))].slice(0, -1).filter(f => r.fases.some(y => y.fase === f)), resultado = prontas.map((f): Frase => ({ id: f, ...linhaDaFase(r, f) })), x = relatorioTeste({ ...p, e: sem, r, base: null, comp: null, L, F: plano, resultado, emAberto: [], aoVivo: true });
  return { ...x, aba: "agora", alvo: `teste-${r.id}`, nome: "Teste em andamento", filtros: x.filtros.filter(f => f.chave === "sensor"), ...agoraIso() };
}
