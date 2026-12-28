// Contract of the local API. crates/server must answer exactly these shapes. A sensor without a reading is null, never 0.
export type Leitura = { t: number; hora: string; fase: string; cpu: number | null; ssd: number | null; gpu: number | null; gpuW: number | null; gpuUso: number | null; apuW: number | null; ramMb: number | null; ssdLidoKbs: number | null; ssdGravadoKbs: number | null };
export type Clima = { temp: number; umidade: number | null; sensacao: number | null; /** "Open-Meteo" ou "simulado" */ fonte: string };
export type ResumoFase = { fase: string; n: number; esperado: number; completa: boolean; cpu: number | null; gpu: number | null; ssd: number | null; gpuW: number | null; apuW: number | null; picoCpu: number | null; picoGpu: number | null; picoSsd: number | null; ssdLidoKbs: number | null; ssdGravadoKbs: number | null; /** quanto de RAM ou de disco a fase recebeu */ carga: string | null };
export type Status = "rodando" | "concluido" | "abortado" | "interrompido" | "sem-fim";
export type Rodada = { id: string; inicio: string; fim: string; duracao: number; status: Status; detalhe: string; validacao: boolean; ultimaFase: string; clima: Clima | null; fases: ResumoFase[]; /** fases sem espaço nesta máquina, com o motivo */ puladas: { fase: string; motivo: string }[]; picos: { cpu: number | null; gpu: number | null; ssd: number | null; gpuW: number | null } };
/** Cortes do teste em °C e o limite de consumo da GPU em W; null = nenhuma placa informou. */
export type Limites = { cpu: number; gpu: number; ssd: number; gpuW: number | null };
export type Veredito = "melhora" | "melhora-provavel" | "estavel" | "piora-provavel" | "piora";
export type Metrica = { media: number; p95: number; max: number };
/** Leituras de um subconjunto de minutos (jogo em foco ou aberto em segundo plano). */
export type Recorte = { medidos: number; arExterno: number | null; cpu: Metrica | null; gpu: Metrica | null; ssd: Metrica | null; gpuW: Metrica | null };
// minutos = tempo aberto (jogos da Steam) ou em foco (demais apps). Com um jogo aberto, o minuto pertence ao jogo, mesmo em segundo plano.
export type Contexto = { minutosFoco: number; deteccao: "processo" | "foco"; emFoco: Recorte | null; segundoPlano: Recorte | null; app: string; categoria: string | null; minutos: number; medidos: number; arExterno: number | null; intervalos: { inicio: string; fim: string }[]; /** trechos em foco; para jogos, ficam dentro de `intervalos` */ intervalosFoco: { inicio: string; fim: string }[]; cpu: Metrica | null; gpu: Metrica | null; ssd: Metrica | null; gpuW: Metrica | null };
export type Dia = { data: string; ligadoMin: number; metricas: Record<"cpu" | "gpu" | "ssd" | "gpuW" | "apuW" | "cpuUso" | "gpuUso" | "ram", Metrica | null>; ocioso: { minutos: number; arExterno: number | null; cpu: number | null; gpu: number | null; ssd: number | null } | null; minutosAcima: { cpu80: number; gpu80: number; ssd70: number; ssd83: number }; clima: { media: number; max: number } | null; usos: Contexto[]; quedas: { hora: string }[]; eventos: { hora: string; tipo: string | null; detalhe: string | null }[] };
/** Serie do dia por minuto, para o grafico detalhado. */
export type ItemDia = { tipo: "ocioso" | "app"; nome: string; sensor: "cpu" | "gpu" | "ssd"; antes: number; depois: number; bruto: number; ajustado: number | null; veredito: Veredito; minutos: [number, number] };
/** So compara o que e justo: ocioso com ocioso e o mesmo programa com ele mesmo (minimo de 5 min medidos em cada dia). Medias; ar externo das horas de cada uso. */
export type ItemFase = { sensor: "cpu" | "gpu" | "ssd"; antes: number; depois: number; bruto: number; ajustado: number | null; veredito: Veredito };
export type Comparacao = { de: string; para: string; ambiente: number | null; fases: { fase: string; parcial: boolean; itens: ItemFase[] }[] };
