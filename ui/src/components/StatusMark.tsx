// React Bits StatusMark: a dashed ring that closes, fills with the progress and draws a tick or a cross. Changed: it is
// always decorative (the text beside it says the same), a running mark needs a real progress, so nothing spins forever,
// and `draw` replays the last stroke when it first appears.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { animate, useMotionValue } from "motion/react";
import { useMotion } from "@/panel/motion";

interface StatusMarkProps {
  status: "pending" | "running" | "done" | "failed";
  /** 0 to 1, for `running`. */
  progress?: number;
  size?: number;
  draw?: boolean;
}

const UI = { type: "spring" as const, duration: 0.3, bounce: 0 };
const MORPH = { duration: 0.3, ease: [0.77, 0, 0.175, 1] as [number, number, number, number] };
const IDLE_DASH = 0.3;
const R = 9;
/** Around the ring, and one of its eight dashes with the gap. */
const C = 2 * Math.PI * R;
const P = C / 8;

const StatusMark = ({ status: wanted, progress = 0, size = 28, draw = false }: StatusMarkProps) => {
  const { active } = useMotion();
  const [waiting, setWaiting] = useState(draw && active);
  const status = waiting ? "pending" : wanted;
  const solid = status !== "pending";
  const target = status === "running" ? Math.min(1, Math.max(0, progress)) : 1;
  const mode = useMotionValue(solid ? 1 : 0);
  const arc = useMotionValue(target);
  const ring = useRef<SVGCircleElement>(null);

  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setWaiting(false), 30);
    return () => clearTimeout(timer);
  }, []);
  useLayoutEffect(() => {
    const write = () => {
      const m = mode.get();
      const a = arc.get();
      const dash = IDLE_DASH * P + (a * C - IDLE_DASH * P) * m;
      const gap = (1 - IDLE_DASH) * P + ((1 - a) * C - (1 - IDLE_DASH) * P) * m;
      ring.current?.setAttribute("stroke-dasharray", `${Math.max(0, dash)} ${Math.max(0, gap)}`);
      if (ring.current) ring.current.style.visibility = dash <= 0.01 ? "hidden" : "";
    };
    write();
    const offs = [mode.on("change", write), arc.on("change", write)];
    return () => offs.forEach(off => off());
  }, []);
  useEffect(() => {
    if (!active) {
      mode.jump(solid ? 1 : 0);
      arc.jump(target);
      return undefined;
    }
    if (mode.get() === 0) arc.jump(target);
    const moves = [animate(mode, solid ? 1 : 0, MORPH), animate(arc, target, UI)];
    return () => moves.forEach(move => move.stop());
  }, [solid, target, active]);

  return (
    <span
      className="sm-root"
      data-status={status}
      data-still={active ? undefined : ""}
      aria-hidden="true"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 24 24" width={size} height={size}>
        <circle className="sm-base" cx="12" cy="12" r={R} />
        <circle ref={ring} className="sm-ring" cx="12" cy="12" r={R} transform="rotate(-90 12 12)" />
        <path className="sm-check" d="M7.5 12.25 10.5 15.25 16.75 8.75" pathLength="1" />
        <path className="sm-cross" d="M8.5 8.5 15.5 15.5M15.5 8.5 8.5 15.5" pathLength="1" />
      </svg>
    </span>
  );
};

export default StatusMark;
