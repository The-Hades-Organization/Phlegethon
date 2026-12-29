// React Bits ScrollReveal in its `enter` mode with the `rise` effect: the words of a heading rise out of a mask when it
// comes into view. Changed: the Web Animations API and an IntersectionObserver replace GSAP and ScrollTrigger (nothing
// left inline, no scroll listener) and the text sits in its final place from the first paint.
import { Fragment, useLayoutEffect, useRef } from "react";
import { enter } from "@/panel/motion";

const DURATION = 420;
/** Milliseconds between words; the whole heading always fits in 600 ms. */
const STAGGER = 45;

export default function ScrollReveal({ children: text }: { children: string }) {
  const ref = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const el = ref.current!;
    const pieces = [...el.querySelectorAll(".sr-piece")];
    let stop: (() => void) | undefined;
    const play = () => {
      stop = enter(
        pieces,
        { transform: "translateY(105%) rotate(4deg)", opacity: 0.2 },
        { duration: DURATION, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        Math.min(STAGGER, (600 - DURATION) / Math.max(1, pieces.length - 1)),
      );
    };
    const box = el.getBoundingClientRect();
    if (box.top < innerHeight && box.bottom > 0) {
      play();
      return stop;
    }
    const seen = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      seen.disconnect();
      play();
    });
    seen.observe(el);
    return () => {
      seen.disconnect();
      stop?.();
    };
  }, [text]);

  return (
    <h2 ref={ref} aria-label={text}>
      <span aria-hidden="true">
        {text.split(/ +/).map((word, i) => (
          <Fragment key={i}>
            {i > 0 && " "}
            <span className="sr-word">
              <span className="sr-piece">{word}</span>
            </span>
          </Fragment>
        ))}
      </span>
    </h2>
  );
}
