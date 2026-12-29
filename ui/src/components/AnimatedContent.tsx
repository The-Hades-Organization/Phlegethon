// React Bits AnimatedContent, reduced to one entrance on mount: a shift, a fade or both. Changed: the Web Animations API
// replaces GSAP and ScrollTrigger, so nothing stays inline and there is no scroll listener.
import { type HTMLAttributes, useLayoutEffect, useRef } from "react";
import { enter } from "@/panel/motion";

interface AnimatedContentProps extends HTMLAttributes<HTMLDivElement> {
  /** Where it comes from, in px. */
  x?: number;
  y?: number;
  opacity?: number;
  /** Milliseconds. */
  duration: number;
  delay?: number;
}

/** The entrance is the one of the first render: later changes of these props do not replay it. */
export default function AnimatedContent({
  x = 0,
  y = 0,
  opacity = 1,
  duration,
  delay = 0,
  ...props
}: AnimatedContentProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!x && !y && opacity === 1) return;
    return enter(
      [ref.current!],
      { transform: `translate(${x}px, ${y}px)`, opacity },
      { duration, delay, easing: "cubic-bezier(0.215, 0.61, 0.355, 1)" },
    );
  }, []);
  return <div ref={ref} {...props} />;
}
