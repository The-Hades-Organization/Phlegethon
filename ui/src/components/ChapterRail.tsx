// React Bits ChapterRail: a progress bar split into named chapters, with a preview under the pointer. Changed: chapters are
// the phases of a load test, no thumbnails, formats and texts are props, the bar moves smoothly while it plays, it takes
// the full width, and the panel's motion setting is followed.

import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { AnimatePresence, motion, useSpring, useTransform } from "motion/react";
import { useMotion } from "@/panel/motion";

export interface Chapter {
  title: string;
  start: number;
}
interface ChapterRailProps {
  chapters: readonly Chapter[];
  duration: number;
  value: number;
  onChange: (seconds: number) => void;
  format: (seconds: number) => string;
  ariaLabel: string;
  /** Milliseconds the bar takes to reach a new value while playing; 0 = at once. */
  glide: number;
}
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

export default function ChapterRail({
  chapters,
  duration,
  value,
  onChange,
  format,
  ariaLabel,
  glide,
}: ChapterRailProps) {
  const { active } = useMotion();
  const total = Math.max(0.001, duration);
  const parts = useMemo(() => {
    const list = [...chapters].sort((a, b) => a.start - b.start);
    if (list[0]) list[0] = { ...list[0], start: 0 };
    return list;
  }, [chapters]);
  const [hover, setHover] = useState<number | null>(null);
  const [focus, setFocus] = useState(false);
  const [held, setHeld] = useState(false);
  const drag = useRef<number | null>(null);
  const time = clamp(value, 0, total);
  const at = (s: number) => parts.reduce((current, c, i) => (c.start <= s ? i : current), 0);
  const index = at(time);
  const peek = clamp(hover ?? time, 0, total);
  const peekIndex = at(peek);
  const visible = hover !== null || focus;
  const follow = useSpring(0, { stiffness: 580, damping: 39, mass: 0.72 });
  const left = useTransform(follow, v => `clamp(var(--cr-half), ${v}%, 100% - var(--cr-half))`);
  const previewAt = (seconds: number) => {
    const percent = (100 * seconds) / total;
    if (!active || hover === null) follow.jump(percent);
    else follow.set(percent);
    setHover(seconds);
  };
  const seek = (seconds: number) => {
    if (seconds !== time) onChange(seconds);
  };
  const locate = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = clamp((event.clientX - rect.left) / rect.width, 0, 1) * total;
    const near = parts.find(c => (Math.abs(x - c.start) * rect.width) / total < 5);
    return near ? near.start : Math.round(x);
  };
  const keyDown = (event: KeyboardEvent) => {
    const keys: Record<string, number> = {
      ArrowLeft: time - 5,
      ArrowRight: time + 5,
      ArrowUp: time + 5,
      ArrowDown: time - 5,
      Home: 0,
      End: total,
      PageUp: parts[index + 1]?.start ?? total,
      PageDown: parts[Math.max(index - 1, 0)]?.start ?? 0,
    };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    setHover(null);
    setFocus(true);
    seek(clamp(keys[event.key], 0, total));
  };
  const smooth = active && glide && !held ? `${glide}ms linear` : "0s";
  return (
    <div className="cr-root" style={{ "--cr-glide": smooth } as CSSProperties}>
      <div className="cr-head">
        <span className="cr-number">{index + 1}</span>
        <motion.b
          key={index}
          initial={active ? { opacity: 0.4, y: 6 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
        >
          {parts[index]?.title}
        </motion.b>
        <span className="cr-time">
          {format(Math.round(time))} <small>de {format(Math.round(total))}</small>
        </span>
      </div>
      <div
        className="cr-track"
        role="slider"
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={Math.round(total)}
        aria-valuenow={Math.round(time)}
        aria-valuetext={`${parts[index]?.title ?? ""}, ${format(Math.round(time))} de ${format(Math.round(total))}`}
        tabIndex={0}
        onKeyDown={keyDown}
        onFocus={e => setFocus(e.currentTarget.matches(":focus-visible"))}
        onBlur={() => setFocus(false)}
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0) return;
          drag.current = e.pointerId;
          setHeld(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          const next = locate(e);
          previewAt(next);
          seek(next);
        }}
        onPointerMove={e => {
          if (!e.isPrimary) return;
          const next = locate(e);
          if (e.pointerType !== "touch" || drag.current === e.pointerId) previewAt(next);
          if (drag.current === e.pointerId) seek(next);
        }}
        onPointerLeave={() => drag.current === null && setHover(null)}
        onLostPointerCapture={e => {
          drag.current = null;
          setHeld(false);
          if (e.pointerType !== "mouse") setHover(null);
        }}
      >
        <AnimatePresence>
          {visible && parts[peekIndex] && (
            <motion.span
              key="preview"
              aria-hidden="true"
              className="cr-preview"
              initial={{ opacity: 0, y: active ? 6 : 0, x: "-50%" }}
              animate={{ opacity: 1, y: 0, x: "-50%" }}
              exit={{ opacity: 0, x: "-50%" }}
              transition={{ duration: active ? 0.15 : 0 }}
              style={{
                left:
                  hover === null
                    ? `clamp(var(--cr-half), ${(100 * time) / total}%, 100% - var(--cr-half))`
                    : left,
              }}
            >
              <b>{parts[peekIndex].title}</b>
              {format(Math.round(peek))}
            </motion.span>
          )}
        </AnimatePresence>
        {parts.map((part, i) => {
          const span = (parts[i + 1]?.start ?? total) - part.start;
          return (
            <span
              key={part.start}
              className="cr-part"
              data-hot={visible && peekIndex === i ? "" : undefined}
              style={{
                left: `${(100 * part.start) / total}%`,
                width: `calc(${(100 * span) / total}% - ${i === parts.length - 1 ? 0 : 3}px)`,
              }}
            >
              <span
                style={{ transform: `scaleX(${clamp((time - part.start) / Math.max(0.001, span), 0, 1)})` }}
              />
            </span>
          );
        })}
        <span
          className="cr-thumb"
          data-on={visible ? "" : undefined}
          style={{ left: `${(100 * time) / total}%` }}
        />
      </div>
    </div>
  );
}
