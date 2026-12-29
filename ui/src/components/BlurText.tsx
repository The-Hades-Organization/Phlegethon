// React Bits BlurText, reduced to its `words` mode played on load: each word comes into focus after the one before.
// Changed: the Web Animations API replaces motion, and a new `text` does not replay it.
import { useLayoutEffect, useRef } from "react";
import { enter } from "@/panel/motion";

export default function BlurText({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(
    () =>
      enter(
        [...ref.current!.querySelectorAll("[aria-hidden]")],
        { filter: "blur(1.5px)", opacity: 0.75, transform: "translateY(-4px)" },
        { duration: 280, easing: "ease-out" },
        7,
      ),
    [],
  );
  const words = text.split(" ");
  return (
    <p ref={ref} className="flex flex-wrap">
      <span className="sr-only select-none">{text}</span>
      {words.map((word, i) => (
        <span key={i} className="inline-block" aria-hidden>
          {word}
          {i < words.length - 1 && "\u00a0"}
        </span>
      ))}
    </p>
  );
}
