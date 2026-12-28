// Fundos animados do cabecalho, um por aba. O palco e um elemento so, que passa de cabecalho em cabecalho:
// trocar de pagina nao recria o canvas, e so ha dois deles durante a troca de aba.
import { type ComponentType, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Waves } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAtento, type Vista } from "./estado";
import { useMovimento } from "./movimento";

type Camada = { id: number; aba: Vista; C: ComponentType<{ paused: boolean }> };
const TROCA = 320, QUADROS = 20;
const quieto = { intro: false, fps: QUADROS };

/** Cada fundo e um pedaco proprio do pacote, buscado quando a aba abre pela primeira vez. */
const CARREGA: Record<Vista, () => Promise<Camada["C"]>> = {
  // Dias: o rio de lava, continuo como a medicao.
  dias: async () => { const { default: Silk } = await import("@/components/Silk"); return ({ paused }) => <Silk {...quieto} paused={paused} color="#c2401f" sheenColor="#f7a24f" speed={2.2} scale={0.8} rotation={0.1} depth={0.3} noiseIntensity={0} glow={0.3} phase={3} dpr={0.4} mouseInteraction={false} clickRipple={false} />; },
  // Comparar: duas correntes que se cruzam.
  comparar: async () => { const { default: FloatingLines } = await import("@/components/FloatingLines"); return ({ paused }) => <FloatingLines {...quieto} paused={paused} linesGradient={["#e0552b", "#f7a24f"]} enabledWaves={["top", "middle"]} lineCount={[12, 12]} lineDistance={[8, 8]} lineWidth={1.5} animationSpeed={0.6} phase={4} dpr={0.6} interactive={false} parallax={false} clickSwirl={false} mixBlendMode="normal" />; },
  // Testes: ondas de calor que sobem.
  testes: async () => { const { default: Heatwave } = await import("@/components/Heatwave"); return ({ paused }) => <Heatwave {...quieto} paused={paused} colors={["#8a1f10", "#e0552b", "#f7a24f"]} source="bottom" stretch={3} spacing={1.6} spread={2} haze={0.6} grain={0} speed={0.35} phase={2} dpr={0.35} mouseInteraction={false} clickWave={false} />; },
  // Agora: um sinal vivo.
  agora: async () => { const { default: LineWaves } = await import("@/components/LineWaves"); return ({ paused }) => <LineWaves {...quieto} paused={paused} color1="#f7a24f" color2="#e0552b" color3="#a8261a" speed={0.2} lineCount={20} lineWidth={1.5} phase={12} maxDevicePixelRatio={0.6} enableMouseInteraction={false} clickRipple={false} />; },
};

const palco = document.createElement("div"), vagas: HTMLElement[] = [], ouvintes = new Set<() => void>();
palco.className = "pn-palco";
const assina = (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; };
const temVaga = () => vagas.length > 0;
const muda = () => { const v = vagas.at(-1); if (v) v.append(palco); else palco.remove(); ouvintes.forEach(f => f()); };

/** Lugar do fundo num cabecalho. `estatico`: so o degrade, sem canvas (teste em andamento e reproducao). */
export function VagaFundo({ estatico }: { estatico?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const v = ref.current; if (estatico || !v) return;
    vagas.push(v); muda();
    return () => { vagas.splice(vagas.indexOf(v), 1); muda(); };
  }, [estatico]);
  return <div className="pn-fundo" ref={ref} aria-hidden />;
}

let gl: boolean | undefined;
/** Pergunta uma vez se ha WebGL 2; sem ele nem se busca o fundo, e o degrade fica. */
function temGl() {
  if (gl === undefined) try { const c = document.createElement("canvas").getContext("webgl2"); gl = !!c; c?.getExtension("WEBGL_lose_context")?.loseContext(); } catch { gl = false; }
  return gl;
}

let serie = 0;
/** Desenha a aba atual no palco. Sem WebGL ou sem o pedaco do pacote, fica o degrade do CSS. */
export function Fundos({ aba, semCanvas }: { aba: Vista; semCanvas: boolean }) {
  const { ativo } = useMovimento(), atento = useAtento(), vaga = useSyncExternalStore(assina, temVaga), [camadas, set] = useState<Camada[]>([]), desenha = vaga && !semCanvas;
  useLayoutEffect(() => { palco.dataset.aba = aba; }, [aba]);
  useEffect(() => {
    if (!desenha || !temGl()) { set([]); return; }
    let vivo = true;
    CARREGA[aba]().then(C => { if (vivo) set(a => a.at(-1)?.aba === aba ? a : [...a.slice(-1), { id: ++serie, aba, C }]); }, () => { if (vivo) set([]); });
    return () => { vivo = false; };
  }, [aba, desenha]);
  useEffect(() => { if (camadas.length < 2) return; const t = setTimeout(() => set(a => a.slice(-1)), ativo ? TROCA : 0); return () => clearTimeout(t); }, [camadas, ativo]);
  return createPortal(camadas.map((c, i) => <div key={c.id} className="pn-camada"><c.C paused={!ativo || !atento || i < camadas.length - 1} /></div>), palco);
}

/** Liga e desliga fundos e demais animacoes; a escolha fica neste navegador. */
export function BotaoMovimento() {
  const { ligado, reduzido, ativo, definir } = useMovimento();
  return <Button variant="ghost" size="sm" className="pn-mov" role="switch" aria-checked={ativo} aria-label="Movimento" disabled={reduzido} title={reduzido ? "O sistema pede menos movimento" : ligado ? "Parar os fundos e as animações" : "Animar os fundos e as transições"} onClick={() => definir(!ligado)}>
    <Waves aria-hidden /><span>Movimento: {ativo ? "ligado" : "desligado"}</span></Button>;
}
