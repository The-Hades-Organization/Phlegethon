// React Bits CountUp, reduced to its `count` mode in whole numbers, played on load. When `to` changes it goes on from the
// number on screen.
import { animate } from "motion/react";
import { useLayoutEffect, useRef } from "react";
import { calm } from "@/panel/motion";

interface CountUpProps {
  from: number;
  to: number;
  prefix?: string;
  suffix?: string;
  /** Seconds. */
  duration: number;
}

export default function CountUp({ from, to, prefix = "", suffix = "", duration }: CountUpProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(from);
  const write = useRef((_: number) => {});

  useLayoutEffect(() => {
    write.current = value => {
      shown.current = value;
      ref.current!.textContent = `${prefix}${Math.round(value)}${suffix}`;
    };
    write.current(shown.current);
  }, [prefix, suffix]);

  useLayoutEffect(() => {
    if (calm()) {
      write.current(to);
      return;
    }
    const running = animate(shown.current, to, {
      duration,
      ease: [0.33, 1, 0.68, 1],
      onUpdate: value => write.current(value),
    });
    return () => running.stop();
  }, [to]);

  return <span ref={ref} className="tabular-nums" />;
}
