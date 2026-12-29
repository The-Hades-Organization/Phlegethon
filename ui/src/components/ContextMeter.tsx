// React Bits ContextMeter, reduced to its ring of segments: one reading against its limit instead of tokens by category.
// Kept: the segments that light up in sequence. Changed: a 270° gauge whose end is the limit, a border segment lit in
// proportion so the level is exact, no popover, no text of its own (the number is always beside it); CSS
// transitions follow a live reading.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { calm } from "@/panel/motion";

interface ContextMeterProps {
  value: number | null;
  limit: number;
  color: string;
  size: number;
  /** What sits in the middle. */
  children: ReactNode;
}

const SEGMENTS = 30;
const SWEEP = 270;
const SWEEP_MS = 420;
const START = 180 + (360 - SWEEP) / 2;

export default function ContextMeter({ value, limit, color, size, children }: ContextMeterProps) {
  const ring = useRef<SVGSVGElement>(null);
  const [swept, setSwept] = useState(() => calm());
  const lit = Math.min(1, Math.max(0, (value ?? 0) / Math.max(1e-6, limit))) * SEGMENTS;
  const level = useRef(lit);
  level.current = lit;
  // The segments light up frame by frame instead of with delayed transitions: Firefox keeps a removed element, and the whole
  // page it was in, when one of those is cut short.
  useEffect(() => {
    if (swept) return undefined;
    let frame = 0;
    let start = 0;
    const step = (now: number) => {
      start ||= now;
      const reach = Math.min(1, (now - start) / SWEEP_MS) * SEGMENTS;
      ring.current?.querySelectorAll<SVGLineElement>(".cm-lit").forEach((line, i) => {
        line.style.opacity = String(Math.min(1, Math.max(0, Math.min(level.current, reach) - i)));
      });
      if (reach < SEGMENTS) frame = requestAnimationFrame(step);
      else setSwept(true);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [swept]);
  return (
    <span
      className="cm-root"
      style={{ width: size, height: size, "--cm-color": color } as CSSProperties}
      aria-hidden="true"
    >
      <svg ref={ring} viewBox="0 0 80 80" width="100%" height="100%">
        {Array.from({ length: SEGMENTS }, (_, i) => (
          <g key={i} transform={`rotate(${START + (SWEEP * (i + 0.5)) / SEGMENTS} 40 40)`}>
            <line className="cm-track" x1="40" y1="4" x2="40" y2="14" />
            <line
              className="cm-lit"
              x1="40"
              y1="4"
              x2="40"
              y2="14"
              style={{
                opacity: swept ? Math.min(1, Math.max(0, lit - i)) : 0,
                transition: swept ? undefined : "none",
              }}
            />
          </g>
        ))}
        <line
          className="cm-limit"
          x1="40"
          y1="2"
          x2="40"
          y2="16"
          transform={`rotate(${START + SWEEP + 4} 40 40)`}
        />
      </svg>
      <span className="cm-center">{children}</span>
    </span>
  );
}
