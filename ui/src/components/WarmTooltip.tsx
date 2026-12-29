// React Bits WarmTooltip: once one tooltip is open, the next one opens at once and the same bubble glides to it. Changed:
// always above its trigger, the text wraps, the colours are the ones of the popovers, and the shortcut, the countdown
// bar and the settings are gone. It follows the panel's motion setting.
import {
  createContext,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, animate, motion, useMotionValue, useSpring, useTransform } from "motion/react";
import { useMotion } from "@/panel/motion";

type Mode = "cold" | "warm" | "instant" | "move";
type Timer = ReturnType<typeof setTimeout> | undefined;
interface Tip {
  id: string;
  trigger: HTMLElement;
  content: ReactNode;
}
interface GroupApi {
  id: string;
  activeId: string | null;
  isWarm: () => boolean;
  show: (tip: Tip, mode: Mode) => void;
  hide: (tipId: string, instant?: boolean) => void;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
/** Milliseconds. */
const OPEN_DELAY = 250;
const LONG_PRESS = 250;
const WARM_WINDOW = 300;
const POP = 160;
const GRACE = 80;
/** Pixels. */
const PAD_X = 11;
const PAD_Y = 7;
const GAP = 8;
const MARGIN = 8;
const HOLD_SLOP = 10;
const LEAN = 8;
const GLIDE = { type: "spring" as const, stiffness: 18.75 ** 2, damping: 1.76 * 18.75 };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const anchorOf = (trigger: HTMLElement): [number, number] => {
  const rect = trigger.getBoundingClientRect();
  return [rect.left + rect.width / 2, rect.top - GAP];
};
const leftOf = (x: number, width: number) =>
  clamp(x - width / 2, MARGIN, Math.max(MARGIN, innerWidth - MARGIN - width));

/** The text that leaves goes against the glide; `direction` 0 = nothing to swap. */
const LAYER = {
  enter: (direction: number) => ({
    opacity: direction ? 0 : 1,
    x: 10 * direction,
    filter: direction ? "blur(3px)" : "blur(0px)",
  }),
  show: { opacity: 1, x: 0, filter: "blur(0px)" },
  exit: (direction: number) => ({ opacity: 0, x: -10 * direction, filter: "blur(3px)" }),
};

const GroupContext = createContext<GroupApi>(null!);

export function WarmTooltipGroup({ children }: { children: ReactNode }) {
  const reduce = !useMotion().active;
  const id = useId();
  const [current, setCurrent] = useState<Tip | null>(null);
  const live = useRef({
    tip: null as Tip | null,
    closing: false,
    mode: "cold" as Mode,
    warmUntil: -Infinity,
    direction: 0,
    closeTimer: undefined as Timer,
    leaveTimer: undefined as Timer,
  }).current;
  const textRef = useRef<HTMLSpanElement | null>(null);

  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const width = useMotionValue(0);
  const height = useMotionValue(0);
  const presence = useMotionValue(0);
  const destination = useMotionValue(0);
  const tilt = useTransform(() => (reduce ? 0 : Math.tanh((x.get() - destination.get()) / 46)));
  const lean = useSpring(tilt, { stiffness: 320, damping: 22, mass: 0.62 });
  const place = useTransform(
    () => `translate(${leftOf(x.get(), width.get())}px, ${y.get() - height.get()}px)`,
  );
  const arrowAt = useTransform(() => clamp(x.get() - leftOf(x.get(), width.get()), 10, width.get() - 10));
  const pop = useTransform(() => {
    const p = presence.get();
    return reduce
      ? "none"
      : `translate(0px, ${(1 - p) * 4}px) scale(${0.94 + 0.06 * p}) rotate(${lean.get() * LEAN}deg)`;
  });
  const blur = useTransform(presence, p => (reduce ? "none" : `blur(${4 * (1 - p)}px)`));

  const finishClose = () => {
    live.tip = null;
    live.closing = false;
    setCurrent(null);
  };
  const close = (instant: boolean) => {
    if (!live.tip || live.closing) return;
    live.closing = true;
    live.warmUntil = performance.now() + WARM_WINDOW;
    if (instant) {
      presence.jump(0);
      finishClose();
      return;
    }
    animate(presence, 0, { duration: (POP * 0.8) / 1000, ease: EASE_OUT });
    live.closeTimer = setTimeout(finishClose, POP * 0.8);
  };
  const show = (tip: Tip, mode: Mode) => {
    clearTimeout(live.closeTimer);
    clearTimeout(live.leaveTimer);
    const before = live.tip;
    live.direction =
      before && before.id !== tip.id && mode !== "instant" && !reduce
        ? Math.sign(anchorOf(tip.trigger)[0] - anchorOf(before.trigger)[0]) || 1
        : 0;
    live.mode = before && mode !== "instant" ? "move" : mode;
    live.closing = false;
    live.tip = tip;
    setCurrent(tip);
  };
  const hide = (tipId: string, instant = false) => {
    if (live.tip?.id !== tipId || live.closing) return;
    clearTimeout(live.leaveTimer);
    if (instant || reduce || live.mode === "instant") close(true);
    else live.leaveTimer = setTimeout(close, GRACE, false);
  };
  const api = useRef({ show, hide });
  api.current = { show, hide };
  const group = useMemo<GroupApi>(
    () => ({
      id,
      activeId: current && current.id,
      isWarm: () => !!live.tip || performance.now() < live.warmUntil,
      show: (tip, mode) => api.current.show(tip, mode),
      hide: (tipId, instant) => api.current.hide(tipId, instant),
    }),
    [id, current],
  );

  useLayoutEffect(() => {
    if (!current) return;
    const [toX, toY] = anchorOf(current.trigger);
    const toWidth = textRef.current!.offsetWidth + PAD_X * 2;
    const toHeight = textRef.current!.offsetHeight + PAD_Y * 2;
    destination.set(toX);
    if (live.mode === "move" && !reduce) {
      animate(x, toX, GLIDE);
      animate(y, toY, GLIDE);
      animate(width, toWidth, GLIDE);
      animate(height, toHeight, GLIDE);
      animate(presence, 1, { duration: 0.12, ease: EASE_OUT });
      return;
    }
    lean.jump(0);
    x.jump(toX);
    y.jump(toY);
    width.jump(toWidth);
    height.jump(toHeight);
    if (live.mode === "cold" && !reduce) {
      presence.jump(0);
      animate(presence, 1, { duration: POP / 1000, ease: EASE_OUT });
    } else {
      presence.jump(1);
    }
  }, [current]);

  const open = current != null;
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!live.tip) return;
        const [toX, toY] = anchorOf(live.tip.trigger);
        destination.jump(toX);
        lean.jump(0);
        x.jump(toX);
        y.jump(toY);
      });
    };
    const onHidden = () => {
      if (document.hidden && live.tip) api.current.hide(live.tip.id, true);
    };
    addEventListener("scroll", follow, { capture: true, passive: true });
    addEventListener("resize", follow);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", follow, { capture: true });
      removeEventListener("resize", follow);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [open]);

  useEffect(
    () => () => {
      clearTimeout(live.closeTimer);
      clearTimeout(live.leaveTimer);
    },
    [],
  );

  return (
    <GroupContext.Provider value={group}>
      {children}
      {current &&
        createPortal(
          <motion.span
            id={id}
            role="tooltip"
            className="pn wt-root"
            style={{ transform: place, width, height }}
          >
            <motion.span className="wt-bubble" style={{ transform: pop, opacity: presence, filter: blur }}>
              <AnimatePresence initial={false} custom={live.direction}>
                <motion.span
                  key={current.id}
                  className="wt-layer"
                  custom={live.direction}
                  variants={LAYER}
                  initial="enter"
                  animate="show"
                  exit="exit"
                  transition={{ duration: reduce || live.mode === "instant" ? 0 : 0.14, ease: EASE_OUT }}
                >
                  <span
                    ref={el => {
                      if (el) textRef.current = el;
                    }}
                    className="wt-text"
                  >
                    {current.content}
                  </span>
                </motion.span>
              </AnimatePresence>
              <motion.span className="wt-arrow" style={{ left: arrowAt }} aria-hidden />
            </motion.span>
          </motion.span>,
          document.body,
        )}
    </GroupContext.Provider>
  );
}

export default function WarmTooltip({
  content,
  className,
  children,
}: {
  content: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const group = useContext(GroupContext);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const [pressing, setPressing] = useState(false);
  const touch = useRef({
    open: undefined as Timer,
    press: undefined as Timer,
    start: null as { x: number; y: number; id: number } | null,
    suppressClick: false,
  }).current;
  const active = group.activeId === id;

  const show = (mode: Mode) => group.show({ id, trigger: ref.current!, content }, mode);
  const hide = (instant?: boolean) => {
    clearTimeout(touch.open);
    group.hide(id, instant);
  };
  const cancelPress = () => {
    clearTimeout(touch.press);
    if (!touch.start) return;
    touch.start = null;
    setPressing(false);
  };

  useEffect(() => {
    if (!active) return;
    const onOutside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) hide();
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide(true);
    };
    document.addEventListener("keydown", onEscape);
    document.addEventListener("pointerdown", onOutside, true);
    return () => {
      document.removeEventListener("keydown", onEscape);
      document.removeEventListener("pointerdown", onOutside, true);
    };
  }, [active]);

  useEffect(
    () => () => {
      clearTimeout(touch.open);
      clearTimeout(touch.press);
    },
    [],
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (e.pointerType === "mouse") return hide();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // the pointer is already gone
    }
    touch.start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    setPressing(true);
    touch.press = setTimeout(() => {
      touch.suppressClick = true;
      touch.start = null;
      setPressing(false);
      show("cold");
    }, LONG_PRESS);
  };

  return (
    <span
      ref={ref}
      className="wt-trigger"
      data-pressing={pressing || undefined}
      onPointerEnter={e => {
        if (e.pointerType === "touch" || e.buttons) return;
        if (group.isWarm()) show("warm");
        else touch.open = setTimeout(show, OPEN_DELAY, "cold");
      }}
      onPointerLeave={e => {
        if (e.pointerType !== "touch") hide();
      }}
      onPointerDown={onPointerDown}
      onPointerMove={e => {
        const { start } = touch;
        if (start?.id === e.pointerId && Math.hypot(e.clientX - start.x, e.clientY - start.y) > HOLD_SLOP)
          cancelPress();
      }}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onContextMenu={e => {
        if (touch.start) e.preventDefault();
      }}
      onClickCapture={e => {
        if (!touch.suppressClick) return;
        touch.suppressClick = false;
        e.preventDefault();
        e.stopPropagation();
      }}
      onFocus={e => {
        if (!e.target.matches(":focus-visible")) return;
        clearTimeout(touch.open);
        show("instant");
      }}
      onBlur={() => hide(true)}
    >
      <span className={className} tabIndex={0} aria-describedby={active ? group.id : undefined}>
        {children}
      </span>
    </span>
  );
}
