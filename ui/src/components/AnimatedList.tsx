// React Bits AnimatedList, adapted to wrap markup that already has its own semantics (a table, buttons) instead of a
// role=listbox of tiles. Kept: the staggered slide of the items and the spring ring that glides to the current one.
// Changed: items are the descendants marked with data-item, only items that were not on screen before animate, motion
// runs on the Web Animations API (nothing left inline, no loop at rest) and no listener is global.
import { type HTMLAttributes, type KeyboardEvent, useLayoutEffect, useRef } from "react";
import { calm, enter } from "@/panel/motion";

interface AnimatedListProps extends HTMLAttributes<HTMLDivElement> {
  /** Animate the items of the first render too, not only the ones added later. */
  entrance?: boolean;
  /** A ring glides to the hovered or focused item; the arrow keys, Home and End move the focus between items. */
  navigable?: boolean;
}

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const SPRING =
  "linear(0, 0.0603, 0.2033, 0.3821, 0.5633, 0.7258, 0.8584, 0.9574, 1.0242, 1.0634, 1.0809, 1.0828, 1.0747, 1.0613, 1.046, 1.0313, 1.0186, 1.0085, 1.0012, 0.9965, 0.994, 0.9931, 0.9933, 0.9941, 0.9953, 0.9966, 0.9978, 0.9988, 1)";
/** Milliseconds between items, and the longest cascade. */
const STAGGER = 30;
const MAX_CASCADE = 240;

export default function AnimatedList({
  children,
  entrance = false,
  navigable = false,
  className = "",
  ...props
}: AnimatedListProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLSpanElement>(null);
  const seen = useRef<Set<string>>(undefined);

  const items = () => [...rootRef.current!.querySelectorAll<HTMLElement>("[data-item]")];

  useLayoutEffect(() => {
    const all = items();
    const before = seen.current;
    seen.current = new Set(all.map(item => item.dataset.item!));
    const changed = before?.size !== all.length || all.some(item => !before.has(item.dataset.item!));
    if (changed && ringRef.current) ringRef.current.style.opacity = "0";
    if (!before && !entrance) return;
    const added = all.filter(item => {
      if (before?.has(item.dataset.item!)) return false;
      const box = item.getBoundingClientRect();
      return box.height > 0 && box.top < innerHeight && box.bottom > 0;
    });
    enter(
      added,
      { opacity: 0.15, transform: "translateY(26px)" },
      { duration: 340, easing: EASE },
      Math.min(STAGGER, MAX_CASCADE / Math.max(1, added.length - 1)),
    );
  });

  const glide = (target: EventTarget | null) => {
    const root = rootRef.current!;
    const ring = ringRef.current!;
    const item = target instanceof Element ? target.closest<HTMLElement>("[data-item]") : null;
    if (!item || !root.contains(item)) {
      ring.style.opacity = "0";
      return;
    }
    const base = root.getBoundingClientRect();
    const place = (box: DOMRect) => ({
      transform: `translate(${box.left - base.left}px, ${box.top - base.top}px)`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    const from = ring.getBoundingClientRect();
    const box = item.getBoundingClientRect();
    const visible = ring.style.opacity === "1";
    Object.assign(ring.style, place(box), { opacity: "1" });
    ring.getAnimations().forEach(running => running.cancel());
    if (!visible || calm() || Math.abs(from.top - box.top) < 1) return;
    ring.animate([place(from), {}], {
      duration: 320,
      easing: CSS.supports("transition-timing-function", "linear(0, 1)") ? SPRING : EASE,
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const list = items();
    const at = list.findIndex(item => item.contains(document.activeElement));
    if (at < 0) return;
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    list[Math.min(list.length - 1, Math.max(0, next))]
      .querySelector<HTMLElement>("a[href], button:not([disabled])")
      ?.focus();
  };

  const navigation: HTMLAttributes<HTMLDivElement> = {
    onKeyDown,
    onPointerOver: e => {
      if (e.pointerType !== "touch") glide(e.target);
    },
    onPointerLeave: () => glide(document.activeElement),
    onFocus: e => {
      if (e.target.matches(":focus-visible")) glide(e.target);
    },
    onBlur: () => glide(null),
  };

  return (
    <div ref={rootRef} className={`relative ${className}`} {...(navigable && navigation)} {...props}>
      {children}
      {navigable && (
        <span
          ref={ringRef}
          data-ring=""
          className="pointer-events-none absolute top-0 left-0 opacity-0"
          aria-hidden
        />
      )}
    </div>
  );
}
