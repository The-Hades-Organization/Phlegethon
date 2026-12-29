// React Bits ShinyText, reduced to one band that sweeps from left to right in a loop. It rests while the text is off
// screen, when `disabled` and when the panel's motion is off.
import { useEffect, useRef } from "react";

interface ShinyTextProps {
  text: string;
  /** Both as #rrggbb. */
  color: string;
  shineColor: string;
  disabled: boolean;
}

/** Seconds of a sweep, and between two of them. */
const SWEEP = 1.6;
const PAUSE = 3.5;
/** Half of the band in % of the text, the part of it at full strength, and how far off the text it starts and ends. */
const HALF = 30;
const CORE = 6;
const EDGE = HALF + 2;
const FALLOFF = [0, 0.2, 0.4, 0.6, 0.8, 1];

const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
/** Mixes in linear light, so the middle of the band is not darker than its ends. */
const blend = (from: number[], to: number[], amount: number) =>
  `rgb(${from
    .map((a, i) =>
      Math.round(((a / 255) ** 2.2 * (1 - amount) + (to[i] / 255) ** 2.2 * amount) ** (1 / 2.2) * 255),
    )
    .join(", ")})`;

export default function ShinyText({ text, color, shineColor, disabled }: ShinyTextProps) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current!;
    const flat = `linear-gradient(${color}, ${color})`;
    el.style.backgroundImage = flat;
    if (disabled) return;

    const stops = [-1, 1]
      .flatMap(side =>
        FALLOFF.map(f => ({ at: side * (CORE + (HALF - CORE) * (1 - f)), amount: f * f * (3 - 2 * f) })),
      )
      .sort((a, b) => a.at - b.at)
      .map(({ at, amount }) => ({ at, color: blend(channels(color), channels(shineColor), amount) }));
    const draw = (center: number) => {
      const band = stops.map(stop => `${stop.color} ${(center + stop.at).toFixed(2)}%`);
      el.style.backgroundImage = `linear-gradient(120deg, ${color} 0%, ${band.join(", ")}, ${color} 100%)`;
    };

    let visible = true;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let start = 0;
    const tick = (now: number) => {
      start ||= now;
      const t = Math.min(1, (now - start) / 1000 / SWEEP);
      draw(-EDGE + (100 + 2 * EDGE) * (0.5 - Math.cos(Math.PI * t) / 2));
      if (t < 1) {
        frame = requestAnimationFrame(tick);
        return;
      }
      start = 0;
      frame = 0;
      timer = setTimeout(() => {
        timer = undefined;
        sweep();
      }, PAUSE * 1000);
    };
    const sweep = () => {
      if (visible && !frame && !timer) frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(entries => {
      visible = entries.at(-1)!.isIntersecting;
      sweep();
    });
    observer.observe(el);
    sweep();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [color, shineColor, disabled]);

  return (
    <span
      ref={ref}
      className="relative inline-block bg-no-repeat [background-size:100%_100%] bg-clip-text [-webkit-background-clip:text] [-webkit-text-fill-color:transparent]"
      style={{ backgroundImage: `linear-gradient(${color}, ${color})` }}
    >
      {text}
    </span>
  );
}
