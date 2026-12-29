// React Bits SwipeToast: a notice that slides in and can be swiped down. Changed: no countdown (it stays until the person
// deals with it) and no inline variant, colours from CSS, 40 px targets, texts as props and the panel's motion setting.
// It has no live region: whoever renders it announces the text once.

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { animate, motion, useMotionValue, useTransform } from "motion/react";
import { useMotion } from "@/panel/motion";

interface SwipeToastProps {
  title: ReactNode;
  description: ReactNode;
  icon: ReactNode;
  actionLabel: ReactNode;
  closeLabel: string;
  onAction: () => void;
  onClose: () => void;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const FLICK = 0.11;
const DEAD_ZONE = 3;
/** Pixels down that dismiss it without a flick. */
const DISTANCE = 40;
const RESIST = 24;
const rubber = (over: number) => (over * RESIST * 0.55) / (RESIST + 0.55 * Math.abs(over));

const SwipeToast = ({
  title,
  description,
  icon,
  actionLabel,
  closeLabel,
  onAction,
  onClose,
}: SwipeToastProps) => {
  const { active } = useMotion();
  const card = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; start: number; moved: boolean; hist: [number, number][] } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const y = useMotionValue(active ? 96 : 0);
  const opacity = useTransform(y, [0, 96], [1, 0]);

  useEffect(() => {
    const move = animate(y, 0, active ? { type: "spring", duration: 0.5, bounce: 0.2 } : { duration: 0 });
    return () => move.stop();
  }, []);

  const leave = (then: () => void, velocity = 0) => {
    if (leaving) return;
    setLeaving(true);
    if (!active) return then();
    animate(
      y,
      (card.current?.offsetHeight ?? 60) + 60,
      velocity ? { type: "spring", duration: 0.3, bounce: 0, velocity } : { duration: 0.2, ease: EASE_OUT },
    ).then(then);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || drag.current || leaving || (e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    y.stop();
    drag.current = {
      id: e.pointerId,
      start: e.clientY - y.get(),
      moved: false,
      hist: [[performance.now(), y.get()]],
    };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const raw = e.clientY - d.start;
    if (!d.moved && Math.abs(raw) < DEAD_ZONE) return;
    d.moved = true;
    const next = raw >= 0 ? raw : rubber(raw);
    y.set(next);
    d.hist = [...d.hist, [performance.now(), next] as [number, number]].slice(-4);
  };
  const up = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const [t0, y0] = d.hist[0];
    const [t1, y1] = d.hist[d.hist.length - 1];
    const v = performance.now() - t1 > 100 ? 0 : (y1 - y0) / Math.max(1, t1 - t0);
    if (e.type === "pointerup" && y.get() > 0 && (v > FLICK || (y.get() >= DISTANCE && v >= 0)))
      leave(onClose, v * 1000);
    else animate(y, 0, active ? { type: "spring", duration: 0.5, bounce: 0.2 } : { duration: 0 });
  };

  return (
    <motion.div
      ref={card}
      className="st-root"
      style={{ y, opacity }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={e => e.key === "Escape" && leave(onClose)}
    >
      <span className="st-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="st-text">
        <b>{title}</b>
        <span>{description}</span>
      </span>
      <button type="button" className="st-action" onClick={() => leave(onAction)}>
        {actionLabel}
      </button>
      <button type="button" className="st-close" aria-label={closeLabel} onClick={() => leave(onClose)}>
        <X aria-hidden="true" />
      </button>
    </motion.div>
  );
};

export default SwipeToast;
