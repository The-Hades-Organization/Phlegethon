// React Bits Counter: the digits of a live number roll to the next value, digits and signs come and go in width.
// Changed: only pt-BR without grouping, tabular digits and a critically damped spring; the intro spin, the motion blur
// and the prefix and suffix are gone.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { calm } from "@/panel/motion";

interface Slot {
  key: string;
  char: string;
  /** null = comma or minus sign. */
  digit: number | null;
  /** From left to right. */
  rank: number;
}

interface Item {
  digit: boolean;
  rank: number;
  /** Position of the strip of digits, in digits. */
  pos: number;
  vel: number;
  target: number;
  /** 0 = gone, 1 = in full width. */
  shown: number;
  shownVel: number;
  shownTarget: number;
  wait: number;
  exiting: boolean;
  natural: number;
  el: HTMLElement | null;
}

const DIGITS = [...Array(10).keys()];
/** Seconds: one roll, and from one digit to the next one. */
const DURATION = 0.32;
const STAGGER = 0.02;
const OMEGA = (Math.PI * 2) / DURATION;
const PRESENCE = OMEGA / 0.85;
/** Height that fades above and below the digits, in em. */
const FADE = 0.12;
const FALLOFF = [0, 0.0355, 0.2099, 0.5, 0.7901, 0.9645, 1];
const side = (edge: string) =>
  FALLOFF.map((alpha, i) => `rgb(0 0 0 / ${alpha}) calc(${edge} ${FADE * (i / 6)}em)`);
const MASK = `linear-gradient(to bottom, ${[...side("0% +"), ...side("100% -").reverse()].join(", ")})`;

const SHOWN = "opacity-[var(--counter-shown,1)]";
const SYMBOL = `relative inline-flex justify-center ${SHOWN} [clip-path:inset(-0.5em_0)]`;
const DIGIT = `relative box-content inline-block ${SHOWN} text-center leading-none`;
const WINDOW = "pointer-events-none absolute top-[-0.12em] right-0 bottom-[-0.12em] left-0 overflow-hidden";
const NUMERAL = "absolute inset-0 flex items-center justify-center";
const MEASURE =
  "pointer-events-none invisible absolute top-0 left-0 h-0 overflow-hidden whitespace-nowrap *:inline-block";

const mod = (value: number, base: number) => ((value % base) + base) % base;
const offsetOf = (numeral: number, pos: number) =>
  `translateY(${((mod(numeral - pos + 5, 10) - 5) * 100).toFixed(3)}%)`;
/** How far to roll: along with the value, or by the shorter side when only the sign changed. */
const stepBetween = (from: number, to: number, trend: number) => {
  const up = mod(to - from, 10);
  if (trend > 0) return up;
  if (trend < 0) return up && up - 10;
  return up > 5 ? up - 10 : up;
};

const slotsOf = (label: string): Slot[] => {
  const comma = label.indexOf(",");
  const units = comma < 0 ? label.length : comma;
  return [...label].map((char, i) => {
    if (char === ",") return { key: "comma", char, digit: null, rank: 0.5 };
    if (!/\d/.test(char)) return { key: "sign", char, digit: null, rank: -1e4 };
    const place = units - 1 - i;
    return place >= 0
      ? { key: `i${place}`, char, digit: +char, rank: -2 * place }
      : { key: `f${-place}`, char, digit: +char, rank: -place - 1 };
  });
};
const itemOf = (slot: Slot, shown: number): Item => ({
  digit: slot.digit != null,
  rank: slot.rank,
  pos: shown ? (slot.digit ?? 0) : 0,
  vel: 0,
  target: shown ? (slot.digit ?? 0) : 0,
  shown,
  shownVel: 0,
  shownTarget: shown,
  wait: 0,
  exiting: false,
  natural: 0,
  el: null,
});

export default function Counter({ value, decimals }: { value: number; decimals: number }) {
  const rowRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const label = value.toLocaleString("pt-BR", {
    useGrouping: false,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const slots = useMemo(() => slotsOf(label), [label]);
  const [list, setList] = useState(slots);
  const [engine] = useState(() => ({
    items: new Map(slots.map(slot => [slot.key, itemOf(slot, 1)])),
    raf: 0,
    last: 0,
    value,
    widths: [] as number[],
  }));

  const paint = (item: Item) => {
    const { el } = item;
    if (!el) return;
    const shown = Math.min(1, Math.max(0, item.shown));
    let width = item.natural;
    if (item.digit) {
      el.querySelectorAll<HTMLElement>("[data-numeral]").forEach((numeral, n) => {
        numeral.style.transform = offsetOf(n, item.pos);
      });
      const at = mod(item.pos, 10);
      const low = Math.floor(at);
      const from = engine.widths[low] ?? 0;
      width = from + ((engine.widths[(low + 1) % 10] ?? from) - from) * (at - low);
    }
    el.style.width = shown >= 1 ? "" : `${(width * shown).toFixed(2)}px`;
    el.style.setProperty("--counter-shown", shown >= 1 ? "" : shown.toFixed(3));
  };

  const move = (item: Item, elapsed: number) => {
    const waited = Math.min(item.wait, elapsed);
    item.wait -= waited;
    const time = elapsed - waited;
    if (time <= 0) return;
    const steps = Math.ceil(time * 240);
    const dt = time / steps;
    for (let i = 0; i < steps; i++) {
      item.vel += (-OMEGA * OMEGA * (item.pos - item.target) - 2 * OMEGA * item.vel) * dt;
      item.pos += item.vel * dt;
      item.shownVel +=
        (-PRESENCE * PRESENCE * (item.shown - item.shownTarget) - 2 * PRESENCE * item.shownVel) * dt;
      item.shown += item.shownVel * dt;
    }
  };

  const frame = (now: number) => {
    const elapsed = Math.min(1 / 20, Math.max(0, (now - engine.last) / 1000));
    engine.raf = 0;
    engine.last = now;
    const still = calm();
    const gone = new Set<string>();
    let busy = false;
    for (const [key, item] of engine.items) {
      if (!still) move(item, elapsed);
      const settled =
        still ||
        (item.wait <= 0 &&
          Math.abs(item.pos - item.target) < 0.002 &&
          Math.abs(item.vel) < 0.02 &&
          Math.abs(item.shown - item.shownTarget) < 0.002 &&
          Math.abs(item.shownVel) < 0.02);
      if (settled) {
        item.target = mod(Math.round(item.target), 10);
        item.pos = item.target;
        item.shown = item.shownTarget;
        item.vel = item.shownVel = item.wait = 0;
        if (item.exiting) gone.add(key);
      }
      busy ||= !settled;
      paint(item);
    }
    if (gone.size) {
      gone.forEach(key => engine.items.delete(key));
      setList(previous => previous.filter(slot => !gone.has(slot.key)));
    }
    if (busy) engine.raf = requestAnimationFrame(frame);
  };

  useLayoutEffect(() => {
    if (engine.value === value && list === slots) return;
    const { items } = engine;
    const trend = Math.sign(Math.abs(value) - Math.abs(engine.value));
    engine.value = value;
    const next = new Set(slots.map(slot => slot.key));
    const moving: Item[] = [];
    const roll = (item: Item, digit: number) => {
      const step = stepBetween(mod(Math.round(item.target), 10), digit, trend);
      item.target += step;
      if (step || item.shown < 1 || item.exiting) moving.push(item);
    };
    for (const slot of slots) {
      const item = items.get(slot.key) ?? itemOf(slot, 0);
      items.set(slot.key, item);
      item.exiting = false;
      item.shownTarget = 1;
      if (slot.digit != null) roll(item, slot.digit);
    }
    for (const [key, item] of items) {
      if (next.has(key) || item.exiting) continue;
      item.exiting = true;
      item.shownTarget = 0;
      if (item.digit) roll(item, 0);
    }
    moving.sort((a, b) => b.rank - a.rank).forEach((item, order) => (item.wait = order * STAGGER));
    setList(previous =>
      [...slots, ...previous.filter(slot => !next.has(slot.key))].sort((a, b) => a.rank - b.rank),
    );
    if (!engine.raf) {
      engine.last = performance.now();
      engine.raf = requestAnimationFrame(frame);
    }
  }, [slots]);

  useLayoutEffect(() => {
    rowRef.current!.querySelectorAll<HTMLElement>("[data-slot]").forEach(el => {
      const item = engine.items.get(el.dataset.slot!);
      if (!item) return;
      item.el = el;
      if (!item.digit) item.natural = el.firstElementChild!.getBoundingClientRect().width;
      paint(item);
    });
  }, [list]);

  useLayoutEffect(() => {
    const row = measureRef.current!;
    const measure = () => {
      engine.widths = [...row.children].map(child => child.getBoundingClientRect().width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => cancelAnimationFrame(engine.raf), []);

  return (
    <span className="relative inline-flex items-baseline leading-none whitespace-nowrap tabular-nums [direction:ltr] [unicode-bidi:isolate]">
      <span className="sr-only">{label}</span>
      <span ref={rowRef} className="inline-flex items-baseline select-none" aria-hidden>
        {list.map(slot =>
          slot.digit == null ? (
            <span key={slot.key} data-slot={slot.key} className={SYMBOL}>
              <span className="inline-block whitespace-pre">{slot.char}</span>
            </span>
          ) : (
            <span key={slot.key} data-slot={slot.key} className={DIGIT}>
              <span className="invisible">{slot.char}</span>
              <span className={WINDOW} style={{ maskImage: MASK }}>
                {DIGITS.map(n => (
                  <span key={n} className={NUMERAL} data-numeral="">
                    {n}
                  </span>
                ))}
              </span>
            </span>
          ),
        )}
      </span>
      <span ref={measureRef} className={MEASURE} aria-hidden>
        {DIGITS.map(n => (
          <span key={n}>{n}</span>
        ))}
      </span>
    </span>
  );
}
