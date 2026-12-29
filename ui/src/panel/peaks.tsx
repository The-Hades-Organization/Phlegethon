// Readings against the limit. The ring shows the proportion; the number and the sentence say the exact value.
import { OctagonAlert, Zap } from "lucide-react";
import ContextMeter from "@/components/ContextMeter";
import Counter from "@/components/Counter";
import CountUp from "@/components/CountUp";
import { Missing, SENSOR_ICON, Simulated } from "./pieces";
import { peakLines, type PeaksBox } from "./rules";
import { useNarrow } from "./state";
import { NB, num } from "./text";

/** Counts up to the peak when it shows up; screen readers get only the final value. */
function Counted({ v, decimals }: { v: number; decimals: number }) {
  const text = num(v, decimals);
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden>
        <CountUp
          from={Math.max(0, Math.round(v) - 12)}
          to={decimals ? Math.trunc(v) : Math.round(v)}
          suffix={decimals ? num(v, 1).slice(-2) : ""}
          duration={0.5}
        />
      </span>
    </>
  );
}
/** The digits of a live reading roll when it changes. */
export function Peaks(box: PeaksBox) {
  const size = useNarrow() ? 46 : 60;
  return (
    <section className="pn-peaks" aria-label={box.title}>
      <h2>
        {box.title}
        <Simulated />
      </h2>
      <ul>
        {peakLines(box).map(l => {
          const color = `var(--${l.sensor})`;
          const I = l.watt ? Zap : SENSOR_ICON[l.sensor];
          const icon = <I aria-hidden style={{ color }} />;
          return (
            <li key={l.name} data-over={l.over || undefined}>
              {l.limit != null && (
                <ContextMeter
                  value={l.v}
                  limit={l.limit}
                  color={l.over ? "var(--bad-strong)" : color}
                  size={size}
                >
                  {icon}
                </ContextMeter>
              )}
              <span className="n">
                {l.limit == null && icon}
                {l.name}
              </span>
              <span className="v">
                {l.v == null ? (
                  <Missing />
                ) : (
                  <>
                    {box.live ? (
                      <Counter value={l.v} decimals={l.decimals} />
                    ) : (
                      <Counted v={l.v} decimals={l.decimals} />
                    )}
                    {NB}
                    {l.unit}
                  </>
                )}
              </span>
              <span className="of">
                {l.over && <OctagonAlert aria-hidden />}
                {[l.text, l.v != null && l.when].filter(Boolean).join(" · ")}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
