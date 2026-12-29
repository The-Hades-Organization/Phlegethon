// Animated backgrounds of the header, one per tab. The stage is a single element that moves from header to header:
// changing pages does not recreate the canvas, and there are two of them only while the tab changes.
import {
  type ComponentType,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { Waves } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAttention, type View } from "./state";
import { setMotion, useMotion } from "./motion";

type Layer = { id: number; tab: View; C: ComponentType<{ paused: boolean }> };
const SWITCH_MS = 320;

/** Each background is its own chunk, fetched when the tab opens for the first time. */
const LOADERS: Record<View, () => Promise<{ default: Layer["C"] }>> = {
  // the river of lava, continuous like the measurement
  days: () => import("@/components/Silk"),
  // two currents that cross each other
  compare: () => import("@/components/FloatingLines"),
  // rising heat waves
  tests: () => import("@/components/Heatwave"),
  // a live signal
  now: () => import("@/components/LineWaves"),
};

const stage = document.createElement("div");
const slots: HTMLElement[] = [];
const listeners = new Set<() => void>();
stage.className = "pn-stage";
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
const hasSlot = () => slots.length > 0;
const change = () => {
  const slot = slots.at(-1);
  if (slot) slot.append(stage);
  else stage.remove();
  listeners.forEach(f => f());
};

/** Place of the background in a header. `still`: only the gradient, no canvas (running test and replay). */
export function BackgroundSlot({ still }: { still?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const slot = ref.current;
    if (still || !slot) return;
    slots.push(slot);
    change();
    return () => {
      slots.splice(slots.indexOf(slot), 1);
      change();
    };
  }, [still]);
  return <div className="pn-background" ref={ref} aria-hidden />;
}

let gl: boolean | undefined;
/** Asks once if there is WebGL 2; without it the background is not even fetched and the gradient stays. */
function hasGl() {
  if (gl === undefined)
    try {
      const c = document.createElement("canvas").getContext("webgl2");
      gl = !!c;
      c?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      gl = false;
    }
  return gl;
}

let lastId = 0;
/** Draws the current tab on the stage. Without WebGL or without the chunk, the CSS gradient stays. */
export function Backgrounds({ tab, noCanvas }: { tab: View; noCanvas: boolean }) {
  const { active } = useMotion();
  const attentive = useAttention();
  const slot = useSyncExternalStore(subscribe, hasSlot);
  const [layers, set] = useState<Layer[]>([]);
  const draw = slot && !noCanvas;
  useLayoutEffect(() => {
    stage.dataset.tab = tab;
  }, [tab]);
  useEffect(() => {
    if (!draw || !hasGl()) {
      set([]);
      return;
    }
    let alive = true;
    LOADERS[tab]().then(
      ({ default: C }) => {
        if (alive) set(a => (a.at(-1)?.tab === tab ? a : [...a.slice(-1), { id: ++lastId, tab, C }]));
      },
      () => {
        if (alive) set([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [tab, draw]);
  useEffect(() => {
    if (layers.length < 2) return;
    const t = setTimeout(() => set(a => a.slice(-1)), active ? SWITCH_MS : 0);
    return () => clearTimeout(t);
  }, [layers, active]);
  return createPortal(
    layers.map((c, i) => (
      <div key={c.id} className="pn-layer">
        <c.C paused={!active || !attentive || i < layers.length - 1} />
      </div>
    )),
    stage,
  );
}

/** Turns backgrounds and every other animation on and off; the choice stays in this browser. */
export function MotionButton() {
  const { on, reduced, active } = useMotion();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="pn-motion"
      role="switch"
      aria-checked={active}
      aria-label="Movimento"
      disabled={reduced}
      title={
        reduced
          ? "O sistema pede menos movimento"
          : on
            ? "Parar os fundos e as animações"
            : "Animar os fundos e as transições"
      }
      onClick={() => setMotion(!on)}
    >
      <Waves aria-hidden />
      <span>Movimento: {active ? "ligado" : "desligado"}</span>
    </Button>
  );
}
