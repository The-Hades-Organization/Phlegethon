// React Bits SplitFlapText in its `minimal` style: when the text changes, the characters that differ flip one after the
// other. Changed: each tile takes the width of its own character, so it also works with a proportional typeface; one
// flip goes straight to the new character; no word list, boards, shades or intro; the styles are in components.css.
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useMotion } from "@/panel/motion";

type Tile = { from: string; to: string; flipping: boolean };

/** Milliseconds: one flip, and from one character to the next one. */
const FLIP = 260;
const STAGGER = 20;

const still = (text: string): Tile[] => [...text].map(char => ({ from: char, to: char, flipping: false }));

interface SplitFlapTextProps {
  text: string;
  /** The end where the flips start. */
  start: "left" | "right";
}

export default function SplitFlapText({ text, start }: SplitFlapTextProps) {
  const { active } = useMotion();
  const shown = useRef(text);
  const [tiles, setTiles] = useState(() => still(text));

  useEffect(() => {
    const before = shown.current.padEnd(text.length).slice(0, text.length);
    shown.current = text;
    if (!active || before === text) {
      setTiles(still(text));
      return;
    }
    setTiles(still(before));
    const timers: ReturnType<typeof setTimeout>[] = [];
    [...text].forEach((to, i) => {
      const from = before[i];
      if (from === to) return;
      const wait = STAGGER * (start === "right" ? text.length - 1 - i : i);
      const set = (tile: Tile) => setTiles(tiles => tiles.with(i, tile));
      timers.push(setTimeout(set, wait, { from, to, flipping: true }));
      timers.push(setTimeout(set, wait + FLIP, { from: to, to, flipping: false }));
    });
    return () => timers.forEach(clearTimeout);
  }, [text, active]);

  return (
    <div className="split-flap" style={{ "--flip": `${FLIP}ms` } as CSSProperties}>
      <span className="sr-only">{text}</span>
      {tiles.map(({ from, to, flipping }, i) => (
        <span key={`${i}-${tiles.length}`} className="tile" data-flipping={flipping || undefined} aria-hidden>
          <span className="size">{to}</span>
          <span key={`top-${flipping}`} className="half top">
            <span>{to}</span>
          </span>
          <span key={`bottom-${flipping}`} className="half bottom">
            <span>{from}</span>
          </span>
          {flipping && (
            <>
              <span className="flap top">
                <span>{from}</span>
              </span>
              <span className="flap bottom">
                <span>{to}</span>
              </span>
            </>
          )}
        </span>
      ))}
    </div>
  );
}
