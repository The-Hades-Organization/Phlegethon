'use client';
// React Bits AnimatedList, adapted to wrap markup that already has its own semantics (a table, buttons) instead of a
// role=listbox of tiles. Kept: the pop/slide/fade poses, the staggered entrance and the spring ring that glides to the
// current item. Changed: items are the descendants marked with data-item, only items that were not on screen before
// animate, motion runs on the Web Animations API (nothing left inline, no loop at rest) and no listener is global.

import { useLayoutEffect, useRef, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';

type Animation = 'pop' | 'slide' | 'fade';

interface AnimatedListProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  animation?: Animation;
  /** Animate the items of the first render too, not only the ones added later. */
  entrance?: boolean;
  /** Seconds between items; the whole cascade is capped so it stays short on long lists. */
  stagger?: number;
  duration?: number;
  initialOpacity?: number;
  /** Ring that glides to the hovered or focused item. */
  ring?: boolean;
  /** Arrow keys, Home and End move the focus between items. */
  enableArrowNavigation?: boolean;
}

const HIDDEN: Record<Animation, string> = {
  pop: 'translate3d(0, 12px, 0) scale(0.8)',
  slide: 'translate3d(0, 14px, 0)',
  fade: 'translate3d(0, 4px, 0)'
};
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const SPRING =
  'linear(0, 0.0603, 0.2033, 0.3821, 0.5633, 0.7258, 0.8584, 0.9574, 1.0242, 1.0634, 1.0809, 1.0828, 1.0747, 1.0613, 1.046, 1.0313, 1.0186, 1.0085, 1.0012, 0.9965, 0.994, 0.9931, 0.9933, 0.9941, 0.9953, 0.9966, 0.9978, 0.9988, 1)';
const MAX_CASCADE = 180;
const FOCUSABLE = 'a[href], button:not([disabled])';

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const AnimatedList = ({
  children,
  animation = 'slide',
  entrance = true,
  stagger = 0.03,
  duration = 260,
  initialOpacity = 0.4,
  ring = false,
  enableArrowNavigation = false,
  className = '',
  ...props
}: AnimatedListProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLSpanElement>(null);
  const seen = useRef<Set<string> | null>(null);

  const items = () => Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[data-item]') ?? []);

  useLayoutEffect(() => {
    const all = items();
    const before = seen.current;
    seen.current = new Set(all.map(item => item.dataset.item!));
    const changed = before?.size !== all.length || all.some(item => !before.has(item.dataset.item!));
    if (changed && ringRef.current) ringRef.current.style.opacity = '0';
    if ((!before && !entrance) || calm()) return;
    const added = all.filter(item => {
      if (before?.has(item.dataset.item!)) return false;
      const box = item.getBoundingClientRect();
      return box.height > 0 && box.top < window.innerHeight && box.bottom > 0;
    });
    const step = Math.min(stagger * 1000, MAX_CASCADE / Math.max(1, added.length - 1));
    added.forEach((item, order) =>
      item.animate([{ opacity: initialOpacity, transform: HIDDEN[animation] }, {}], {
        duration,
        delay: order * step,
        easing: EASE,
        fill: 'backwards'
      })
    );
  });

  const glide = (target: EventTarget | null) => {
    const root = rootRef.current;
    const mark = ringRef.current;
    const item = target instanceof Element ? target.closest<HTMLElement>('[data-item]') : null;
    if (!root || !mark) return;
    if (!item || !root.contains(item)) {
      mark.style.opacity = '0';
      return;
    }
    const from = mark.getBoundingClientRect();
    const base = root.getBoundingClientRect();
    const box = item.getBoundingClientRect();
    const visible = mark.style.opacity === '1';
    mark.style.transform = `translate3d(${box.left - base.left}px, ${box.top - base.top}px, 0)`;
    mark.style.width = `${box.width}px`;
    mark.style.height = `${box.height}px`;
    mark.style.opacity = '1';
    mark.getAnimations().forEach(running => running.cancel());
    if (!visible || calm() || Math.abs(from.top - box.top) < 1) return;
    mark.animate(
      [
        {
          transform: `translate3d(${from.left - base.left}px, ${from.top - base.top}px, 0)`,
          width: `${from.width}px`,
          height: `${from.height}px`
        },
        {}
      ],
      { duration: 320, easing: CSS.supports('transition-timing-function', 'linear(0, 1)') ? SPRING : EASE }
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!enableArrowNavigation || event.altKey || event.ctrlKey || event.metaKey) return;
    const list = items();
    const at = list.findIndex(item => item.contains(document.activeElement));
    if (at < 0) return;
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    list[Math.min(list.length - 1, Math.max(0, next))].querySelector<HTMLElement>(FOCUSABLE)?.focus();
  };

  return (
    <div
      ref={rootRef}
      className={`relative ${className}`.trim()}
      onKeyDown={enableArrowNavigation ? onKeyDown : undefined}
      onPointerOver={ring ? event => event.pointerType !== 'touch' && glide(event.target) : undefined}
      onPointerLeave={ring ? () => glide(document.activeElement) : undefined}
      onFocus={ring ? event => event.target.matches(':focus-visible') && glide(event.target) : undefined}
      onBlur={ring ? () => glide(null) : undefined}
      {...props}
    >
      {children}
      {ring && <span ref={ringRef} data-ring="" className="pointer-events-none absolute top-0 left-0 opacity-0" aria-hidden="true" />}
    </div>
  );
};

export default AnimatedList;
