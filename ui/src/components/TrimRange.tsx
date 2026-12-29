// React Bits TrimRange: two handles over a row of bars, and a selection that can be dragged whole. Changed: the bars are
// days (their maximum, on a scale from zero) instead of audio, so playback, waveform and time ruler are gone; the value is
// committed on release, texts are props, handles are 40 px wide to the touch and the panel's motion setting is followed.

import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { motion } from "motion/react";
import { useMotion } from "@/panel/motion";

/** First and last selected positions, both included. */
type TrimPoints = [number, number];
interface TrimRangeProps {
  /** One value per position, 0 to 1; null = nothing measured. */
  samples: (number | null)[];
  value: TrimPoints;
  onCommit: (points: TrimPoints) => void;
  /** Text of a position, for screen readers. */
  format: (index: number) => string;
  /** Drawn above the bars; follows the drag. */
  header: (points: TrimPoints) => ReactNode;
  ariaLabel: string;
  startLabel: string;
  endLabel: string;
}
type Part = 0 | 1 | "range";
const MAX_BARS = 120;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(v, lo));
const pct = (v: number) => `${v * 100}%`;

export default function TrimRange({
  samples,
  value,
  onCommit,
  format,
  header,
  ariaLabel,
  startLabel,
  endLabel,
}: TrimRangeProps) {
  const total = samples.length;
  const last = total - 1;
  const [draft, setDraft] = useState<TrimPoints | null>(null);
  const { active: moves } = useMotion();
  const [held, setHeld] = useState<Part | null>(null);
  const drag = useRef<{ id: number; part: Part; x: number; initial: TrimPoints; now: TrimPoints } | null>(
    null,
  );
  const shown = draft ?? value;
  const lo = clamp(shown[0], 0, last);
  const hi = clamp(shown[1], lo, last);

  const count = Math.min(MAX_BARS, total);
  const bars = Array.from({ length: count }, (_, i) => {
    const part = samples.slice(
      Math.floor((i * total) / count),
      Math.max(Math.floor((i * total) / count) + 1, Math.floor(((i + 1) * total) / count)),
    );
    const read = part.filter((v): v is number => v != null);
    return read.length ? clamp(Math.max(...read), 0, 1) : null;
  });
  const row = bars.map((v, i) => (
    <span key={i} data-empty={v == null ? "" : undefined} style={{ height: v == null ? 2 : pct(v) }} />
  ));

  const shift = ([a, b]: TrimPoints, part: Part, delta: number): TrimPoints => {
    const d = Math.round(delta);
    if (part === 0) return [clamp(a + d, 0, b), b];
    if (part === 1) return [a, clamp(b + d, a, last)];
    const offset = clamp(d, -a, last - b);
    return [a + offset, b + offset];
  };
  const keyDown = (e: KeyboardEvent, part: 0 | 1) => {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
      PageDown: -7,
      PageUp: 7,
      Home: -total,
      End: total,
    };
    if (!Object.hasOwn(steps, e.key)) return;
    e.preventDefault();
    const next = shift([lo, hi], e.shiftKey ? "range" : part, steps[e.key]);
    if (next[0] !== lo || next[1] !== hi) onCommit(next);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0 || drag.current) return;
    const box = e.currentTarget.getBoundingClientRect();
    const at = Math.floor(((e.clientX - box.left) / box.width) * total);
    const handle = (e.target as HTMLElement).closest<HTMLElement>("[data-trim]");
    const part: Part = handle
      ? handle.dataset.trim === "start"
        ? 0
        : 1
      : at >= lo && at <= hi
        ? "range"
        : at < lo
          ? 0
          : 1;
    e.currentTarget.setPointerCapture(e.pointerId);
    const next =
      handle || part === "range" ? ([lo, hi] as TrimPoints) : shift([lo, hi], part, at - [lo, hi][part]);
    drag.current = { id: e.pointerId, part, x: e.clientX, initial: next, now: next };
    setHeld(part);
    setDraft(next);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    d.now = shift(
      d.initial,
      d.part,
      ((e.clientX - d.x) / e.currentTarget.getBoundingClientRect().width) * total,
    );
    setDraft(d.now);
  };
  const release = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setHeld(null);
    setDraft(null);
    if (e.type !== "pointercancel" && (d.now[0] !== value[0] || d.now[1] !== value[1])) onCommit(d.now);
  };

  return (
    <div className="tr-root" role="group" aria-label={ariaLabel}>
      <div className="tr-header">{header([lo, hi])}</div>
      <div className="tr-track">
        <div
          className="tr-area"
          data-active={held ?? undefined}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={release}
        >
          <div className="tr-bars" aria-hidden="true">
            {row}
          </div>
          <div className="tr-range" style={{ left: pct(lo / total), width: pct((hi - lo + 1) / total) }} />
          <div
            className="tr-bars"
            data-on=""
            aria-hidden="true"
            style={{ clipPath: `inset(0 ${pct(1 - (hi + 1) / total)} 0 ${pct(lo / total)})` }}
          >
            {row}
          </div>
          {([0, 1] as const).map(i => (
            <button
              key={i}
              type="button"
              role="slider"
              data-trim={i ? "end" : "start"}
              className="tr-handle"
              aria-label={i ? endLabel : startLabel}
              aria-valuemin={i ? lo : 0}
              aria-valuemax={i ? last : hi}
              aria-valuenow={i ? hi : lo}
              aria-valuetext={format(i ? hi : lo)}
              onKeyDown={e => keyDown(e, i)}
              style={{ left: pct((i ? hi + 1 : lo) / total) }}
            >
              <motion.span
                className="tr-grip"
                initial={false}
                animate={{ scaleX: moves && (held === i || held === "range") ? 1.25 : 1 }}
                transition={{ type: "spring", stiffness: 560, damping: 32 }}
              />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
