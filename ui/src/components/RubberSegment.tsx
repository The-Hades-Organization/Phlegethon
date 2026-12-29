// React Bits RubberSegment: the thumb stretches between options and can be dragged. Changed: it can be a tablist, tells
// when the current option is pressed again, takes its colours from CSS variables, moves (instead of jumping) when the
// value changes from outside, has 40 px targets and follows the panel's motion setting. Only controlled use was kept.
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { animate, motion, type MotionValue, useMotionValue } from "motion/react";
import { useMotion } from "@/panel/motion";

interface RubberSegmentProps {
  items: { value: string; label: ReactNode; icon?: ReactNode }[];
  value: string;
  onChange: (value: string) => void;
  /** The current option was activated again. */
  onReselect?: (value: string) => void;
  kind?: "radiogroup" | "tablist";
  size?: "md" | "lg";
  className?: string;
  "aria-label": string;
}

type Slot = { left: number; right: number };
type Drag = {
  id: number;
  from: number;
  slot: number;
  onThumb: boolean;
  live: boolean;
  /** Where in the thumb the pointer holds it, and the width of the thumb. */
  offset: number;
  width: number;
  history: [time: number, x: number][];
};

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const SPRING = { type: "spring" as const, duration: 0.3, bounce: 0 };
const MOMENTUM = { type: "spring" as const, duration: 0.4, bounce: 0.2 };
const RELAX = { type: "spring" as const, duration: 0.16, bounce: 0 };
/** Seconds: the stretch between two options, and when the thumb starts to land. */
const DILATE = 0.19;
const HANDOFF = 0.105;
/** Pixels, or pixels per second. */
const SQUASH = 3;
const FLICK = 110;
const MAX_VELOCITY = 2000;
const DEADZONE = 4;
const SLOP = 10;
/** Padding of .rs-root and corners of .rs-item, as in components.css. */
const INSET = 3;
const RADIUS = 7;
/** How much of the velocity of a flick is left after each ms. */
const DECAY = 1 - 0.1 * 0.05 ** 0.75;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const rubber = (over: number, size: number) => (over * size * 0.55) / (size + 0.55 * Math.abs(over));
const velocityOf = (history: Drag["history"], now: number) => {
  const recent = history.filter(([time]) => now - time <= 100);
  if (recent.length < 2) return 0;
  const [t0, x0] = recent[0];
  const [t1, x1] = recent.at(-1)!;
  return t1 - t0 >= 8 ? ((x1 - x0) / (t1 - t0)) * 1000 : 0;
};

export default function RubberSegment({
  items,
  value,
  onChange,
  onReselect,
  kind = "radiogroup",
  size = "md",
  className = "",
  "aria-label": label,
}: RubberSegmentProps) {
  const index = Math.max(
    0,
    items.findIndex(item => item.value === value),
  );
  const reduce = !useMotion().active;
  const tabs = kind === "tablist";

  const trackRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const live = useRef({
    slots: [] as Slot[],
    /** Left edge of the track on the screen. */
    origin: 0,
    committed: index,
    handoff: undefined as ReturnType<typeof setTimeout> | undefined,
    drag: null as Drag | null,
    /** Grows at every move, so that an older one does not finish over a newer one. */
    move: 0,
  }).current;

  const edgeLeft = useMotionValue(0);
  const edgeRight = useMotionValue(0);
  const inner = useMotionValue(0);
  // Painted by hand: a derived value misses edges set before it subscribes and leaves the whole track lit.
  const clipPath = useMotionValue("inset(0 100% 0 0)");
  useLayoutEffect(() => {
    const paint = () => {
      const right = Math.max(0, inner.get() - edgeRight.get());
      clipPath.set(`inset(0 ${right}px 0 ${Math.max(0, edgeLeft.get())}px round ${RADIUS}px)`);
    };
    const stops = [edgeLeft, edgeRight, inner].map(edge => edge.on("change", paint));
    return () => stops.forEach(stop => stop());
  }, []);

  const startMove = () => {
    clearTimeout(live.handoff);
    return ++live.move;
  };
  const jumpTo = (i: number) => {
    const slot = live.slots[i];
    if (!slot) return;
    startMove();
    edgeLeft.jump(slot.left);
    edgeRight.jump(slot.right);
  };

  const keys = items.map(item => item.value).join("|");
  useLayoutEffect(() => {
    const measure = () => {
      const track = trackRef.current;
      if (!track) return;
      const box = track.getBoundingClientRect();
      live.origin = box.left + INSET;
      live.slots = items.map((_, i) => {
        const r = itemRefs.current[i]!.getBoundingClientRect();
        return { left: r.left - live.origin, right: r.right - live.origin };
      });
      inner.set(box.width - INSET * 2);
      jumpTo(live.committed);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(trackRef.current!);
    document.fonts.ready.then(measure);
    return () => observer.disconnect();
  }, [keys]);

  const land = (to: number, velocity: number | null, flick: boolean, squash: boolean) => {
    const slot = live.slots[to];
    if (!slot) return;
    const move = ++live.move;
    const direction = Math.sign((slot.left + slot.right) / 2 - (edgeLeft.get() + edgeRight.get()) / 2) || 1;
    const [lead, leadTo, trail, trailTo] =
      direction > 0
        ? [edgeRight, slot.right, edgeLeft, slot.left]
        : [edgeLeft, slot.left, edgeRight, slot.right];
    const velocityFor = (edge: MotionValue<number>) =>
      clamp(velocity ?? edge.getVelocity(), -MAX_VELOCITY, MAX_VELOCITY);
    const trailVelocity = velocityFor(trail);
    animate(lead, leadTo, { ...(flick ? MOMENTUM : SPRING), velocity: velocityFor(lead) });
    animate(trail, trailTo + (squash ? direction * SQUASH : 0), { ...SPRING, velocity: trailVelocity }).then(
      () => {
        if (squash && live.move === move) animate(trail, trailTo, RELAX);
      },
    );
  };
  const travel = (from: number, to: number) => {
    const a = live.slots[from];
    const b = live.slots[to];
    if (!a || !b) return;
    if (reduce) return jumpTo(to);
    startMove();
    const reach = 1 / Math.sqrt(Math.abs(to - from) || 1);
    const tween = { duration: DILATE, ease: EASE_OUT };
    animate(edgeLeft, b.left + (Math.min(a.left, b.left) - b.left) * reach, tween);
    animate(edgeRight, b.right + (Math.max(a.right, b.right) - b.right) * reach, tween);
    live.handoff = setTimeout(land, HANDOFF * 1000, to, null, false, true);
  };
  const settle = () => (reduce ? jumpTo(live.committed) : land(live.committed, null, false, false));

  useEffect(() => {
    if (live.drag || live.committed === index) return;
    const from = live.committed;
    live.committed = index;
    travel(from, index);
  });
  useEffect(
    () => () => {
      clearTimeout(live.handoff);
      edgeLeft.stop();
      edgeRight.stop();
    },
    [],
  );

  const commit = (i: number) => {
    live.committed = i;
    if (i === index) onReselect?.(value);
    else onChange(items[i].value);
  };
  const choose = (i: number) => {
    const from = live.committed;
    commit(i);
    if (i !== from) travel(from, i);
  };

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, slot: number) => {
    if (live.drag || e.button !== 0) return;
    live.origin = trackRef.current!.getBoundingClientRect().left + INSET;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // the pointer is already gone
    }
    const x = e.clientX - live.origin;
    const onThumb = x >= edgeLeft.get() && x <= edgeRight.get();
    const history: Drag["history"] = [[e.timeStamp, x]];
    live.drag = { id: e.pointerId, from: x, slot, onThumb, live: false, offset: 0, width: 0, history };
    if (onThumb) {
      startMove();
      edgeLeft.stop();
      edgeRight.stop();
    } else if (!reduce) {
      e.currentTarget.dataset.pressed = "";
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    const { drag } = live;
    if (!drag?.onThumb || e.pointerId !== drag.id) return;
    const x = e.clientX - live.origin;
    drag.history.push([e.timeStamp, x]);
    if (drag.history.length > 8) drag.history.shift();
    if (!drag.live) {
      if (Math.abs(x - drag.from) < DEADZONE) return;
      drag.live = true;
      drag.offset = drag.from - edgeLeft.get();
      drag.width = edgeRight.get() - edgeLeft.get();
      trackRef.current!.dataset.held = "";
    }
    const last = inner.get() - drag.width;
    const left = x - drag.offset;
    const inside = clamp(left, 0, last);
    // past an end the thumb stays there and shrinks
    const over = reduce ? 0 : left - inside;
    edgeLeft.set(inside + (over > 0 ? rubber(over, drag.width) : 0));
    edgeRight.set(inside + drag.width - (over < 0 ? rubber(-over, drag.width) : 0));
  };
  const release = (e: PointerEvent) => {
    const { drag } = live;
    if (!drag || e.pointerId !== drag.id) return null;
    live.drag = null;
    delete trackRef.current!.dataset.held;
    delete itemRefs.current[drag.slot]?.dataset.pressed;
    return drag;
  };
  const onPointerUp = (e: PointerEvent) => {
    const drag = release(e);
    if (!drag) return;
    if (!drag.live) {
      const tapped = Math.abs(e.clientX - live.origin - drag.from) <= SLOP;
      if (tapped && drag.slot === index) onReselect?.(value);
      if (tapped && drag.slot !== live.committed) choose(drag.slot);
      else if (drag.onThumb) settle();
      return;
    }
    const velocity = velocityOf(drag.history, e.timeStamp);
    const flick = Math.abs(velocity) > FLICK;
    const target = (edgeLeft.get() + edgeRight.get()) / 2 + ((velocity / 1000) * DECAY) / (1 - DECAY);
    const distance = (slot: Slot) => Math.abs((slot.left + slot.right) / 2 - target);
    let to = live.slots.reduce(
      (best, slot, i) => (distance(slot) < distance(live.slots[best]) ? i : best),
      0,
    );
    if (flick && to === live.committed) to = clamp(to + Math.sign(velocity), 0, items.length - 1);
    if (to !== index) commit(to);
    if (reduce) jumpTo(to);
    else land(to, velocity, flick, flick);
  };
  const onPointerCancel = (e: PointerEvent) => {
    if (release(e)?.onThumb) settle();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const last = items.length - 1;
    const next: Record<string, number> = {
      ArrowRight: Math.min(last, index + 1),
      ArrowDown: Math.min(last, index + 1),
      ArrowLeft: Math.max(0, index - 1),
      ArrowUp: Math.max(0, index - 1),
      Home: 0,
      End: last,
    };
    const to = next[e.key];
    if (to == null) return;
    e.preventDefault();
    if (to === index) return;
    choose(to);
    itemRefs.current[to]?.focus();
  };

  return (
    <div
      ref={trackRef}
      role={kind}
      data-slot="rubber-segment"
      aria-label={label}
      data-size={size}
      className={`rs-root ${className}`}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onPointerCancel}
    >
      {items.map((item, i) => {
        const on = i === index;
        return (
          <button
            key={item.value}
            ref={el => {
              itemRefs.current[i] = el;
            }}
            type="button"
            role={tabs ? "tab" : "radio"}
            aria-checked={tabs ? undefined : on}
            aria-selected={tabs ? on : undefined}
            data-on={on || undefined}
            className="rs-item"
            tabIndex={on ? 0 : -1}
            onPointerDown={e => onPointerDown(e, i)}
            onKeyDown={onKeyDown}
            onClick={e => {
              // a click without a pointer: keyboard or screen reader
              if (e.detail === 0) choose(i);
            }}
          >
            {item.icon}
            {item.label}
          </button>
        );
      })}
      <motion.div className="rs-lit" aria-hidden style={{ clipPath }}>
        {items.map(item => (
          <span key={item.value} className="rs-item">
            {item.icon}
            {item.label}
          </span>
        ))}
      </motion.div>
    </div>
  );
}
