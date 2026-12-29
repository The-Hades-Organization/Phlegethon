// The line of a day. Outline = game open; full = playing; hatch = in the background. Neutral colour: blue, orange and green
// belong to the sensors.
import { useState } from "react";
import { FlaskConical, ZapOff } from "lucide-react";
import AnimatedList from "@/components/AnimatedList";
import { Button } from "@/components/ui/button";
import type { Day, Interval, Run, Usage } from "@/lib/api";
import type { Range } from "./axes";
import { usageIcon } from "./pieces";
import { conclude, endOf, kernelErrors, kernelSeal, loggedAt, outages } from "./rules";
import { fromTo, minutesText, clock, list, minuteOf, appName, plural } from "./text";

const readable = (l: Interval[]) =>
  `${list(l.slice(0, 4).map(i => fromTo(clock(i.start), clock(i.end))))}${l.length > 4 ? ` e mais ${l.length - 4}` : ""}`;
const usageLabel = (usage: Usage) =>
  usage.detection === "process"
    ? `${appName(usage.app)}, aberto ${readable(usage.intervals)}, ${minutesText(usage.focusMinutes)} jogando, ${minutesText(Math.max(0, usage.minutes - usage.focusMinutes))} em segundo plano`
    : `${appName(usage.app)}, em uso ${readable(usage.intervals)}, ${minutesText(usage.minutes)}`;
function scale([from, to]: Range) {
  const percent = (m: number) => Math.min(100, Math.max(0, ((m - from) / (to - from)) * 100));
  return (a: number, b: number) => ({
    left: `${percent(a)}%`,
    width: `max(${(percent(b) - percent(a)).toFixed(3)}%, 2px)`,
  });
}
/** Bars of a usage. For games found by their process, the spans of play go inside the outline. */
function Bars({ usage, x, name }: { usage: Usage; x: Range; name?: boolean }) {
  const pos = scale(x);
  const game = usage.category === "game";
  return (
    <>
      {usage.intervals.map((i, n) => {
        const a = minuteOf(i.start);
        const b = endOf(i);
        if (b < x[0] || a > x[1]) return null;
        return usage.detection === "process" ? (
          <span key={n} className="pn-open" style={pos(a, b)} title={usageLabel(usage)}>
            {usage.focusIntervals
              .filter(f => minuteOf(f.start) < b && endOf(f) > a)
              .map((f, k) => (
                <i key={k} style={scale([a, b])(Math.max(a, minuteOf(f.start)), Math.min(b, endOf(f)))} />
              ))}
            {name && <em>{appName(usage.app)}</em>}
          </span>
        ) : (
          <span
            key={n}
            className="pn-usage"
            data-game={game || undefined}
            style={pos(a, b)}
            title={usageLabel(usage)}
          />
        );
      })}
    </>
  );
}
function Events({ day, runs, x }: { day: Day; runs: Run[]; x: Range }) {
  const pos = scale(x);
  return (
    <>
      {runs.map(t => (
        <span
          key={t.id}
          className="pn-ev"
          style={{ left: pos(minuteOf(t.start), 0).left }}
          title={`Teste às ${clock(t.start)}: ${conclude(t).seal.toLowerCase()}`}
        >
          <FlaskConical aria-hidden />
        </span>
      ))}
      {outages(day, runs).map(p => (
        <span
          key={p.time}
          className="pn-ev"
          data-outage=""
          style={{ left: pos(minuteOf(p.time), 0).left }}
          title={`Parada inesperada às ${clock(p.time)}`}
        >
          <ZapOff aria-hidden />
        </span>
      ))}
    </>
  );
}
/** A row of its own: an error right before a stop would hide behind the icon of the stop. */
const KernelMarks = ({ day, x }: { day: Day; x: Range }) => (
  <span className="pn-track-kernel">
    {kernelErrors(day).flatMap((error, n) =>
      error.intervals.map(i => (
        <span
          key={`${n}-${i.start}`}
          style={scale(x)(minuteOf(i.start), endOf(i))}
          title={`${error.text}\n${loggedAt(error)}`}
        />
      )),
    )}
  </span>
);
/** Games open at the same time share the height, so that none hides the other. */
function lanes(usages: Usage[]) {
  const ends: number[] = [];
  const laneOf = new Map<Usage, number>();
  const spans = usages
    .flatMap(usage => usage.intervals.map(i => ({ usage, start: minuteOf(i.start), end: endOf(i) })))
    .sort((a, b) => a.start - b.start);
  for (const { usage, start, end } of spans) {
    let lane = laneOf.get(usage) ?? ends.findIndex(free => free <= start);
    if (lane < 0) lane = ends.length;
    laneOf.set(usage, lane);
    ends[lane] = Math.max(ends[lane] ?? 0, end);
  }
  return { laneOf: (usage: Usage) => laneOf.get(usage) ?? 0, total: Math.max(1, ends.length) };
}
const WHOLE_DAY: Range = [0, 1440];
export function ShortTimeline({ day, runs, usage }: { day: Day; runs: Run[]; usage: string }) {
  const games = day.usages.filter(usage => usage.category === "game");
  const apps = day.usages.filter(usage => usage.category !== "game");
  const { laneOf, total } = lanes(games);
  const faded = (u: Usage) => (usage && usage !== u.app ? "" : undefined);
  return (
    <span
      className="pn-timeline"
      role="img"
      aria-label={[
        [...games, ...apps.slice(0, 3)].map(usageLabel).join(". ") || "Nenhum app registrado",
        ...kernelErrors(day).map(error => `Erro do kernel: ${loggedAt(error).toLowerCase()}`),
      ].join(". ")}
    >
      {kernelSeal(day) && <KernelMarks day={day} x={WHOLE_DAY} />}
      <span className="pn-track">
        {games.map(usage => (
          <span
            key={usage.app}
            data-faded={faded(usage)}
            className="pn-lane"
            style={{ top: `${(laneOf(usage) / total) * 100}%`, height: `${100 / total}%` }}
          >
            <Bars usage={usage} x={WHOLE_DAY} name={total === 1} />
          </span>
        ))}
        <Events day={day} runs={runs} x={WHOLE_DAY} />
      </span>
      <span className="pn-track-apps">
        {apps.map(usage => (
          <span key={usage.app} data-faded={faded(usage)} className="pn-lane">
            <Bars usage={usage} x={WHOLE_DAY} />
          </span>
        ))}
      </span>
    </span>
  );
}
export const Hours = () => (
  <span className="pn-hours" aria-hidden>
    {[0, 6, 12, 18, 24].map(h => (
      <i key={h} style={{ left: `${(h / 24) * 100}%` }}>
        {h}
        {h === 24 ? " h" : ""}
      </i>
    ))}
  </span>
);
export const TimelineLegend = ({ detail }: { detail?: boolean }) => (
  <ul className="pn-legend">
    <li>
      <i className="pn-l-full" aria-hidden />
      jogando
    </li>
    <li>
      <i className="pn-l-hatch" aria-hidden />
      jogo aberto em segundo plano
    </li>
    <li>
      <i className="pn-l-app" aria-hidden />
      outro app na tela
    </li>
    {detail && (
      <li>
        <i className="pn-l-measured" aria-hidden />
        ligada e medida
      </li>
    )}
    <li>
      <FlaskConical aria-hidden />
      teste
    </li>
    <li>
      <ZapOff aria-hidden />
      parada inesperada
    </li>
    <li>
      <i className="pn-l-kernel" aria-hidden />
      erro do kernel
    </li>
  </ul>
);

/** One lane per usage, on the same axis as the temperature chart right above. */
export function DetailTimeline({
  day,
  runs,
  x,
  measured,
  cursor,
  usage,
  pick,
}: {
  day: Day;
  runs: Run[];
  x: Range;
  measured: Range[];
  cursor: number | null;
  usage: string;
  pick: (u: string) => void;
}) {
  const [all, set] = useState(false);
  const usages = [...day.usages].sort(
    (a, b) => Number(b.category === "game") - Number(a.category === "game") || b.minutes - a.minutes,
  );
  const visible = all ? usages : usages.slice(0, 5);
  const pos = scale(x);
  return (
    <div className="pn-detail">
      <AnimatedList className="pn-detail-axis">
        {cursor != null && <span className="pn-cursor" style={{ left: pos(cursor, 0).left }} aria-hidden />}
        <div className="pn-band">
          <span className="n">Ligada e medida</span>
          <span className="pn-measured">
            {measured.map(([a, b]) => (
              <span key={a} style={pos(a, b)} />
            ))}
            <Events day={day} runs={runs} x={x} />
          </span>
        </div>
        {kernelSeal(day) && (
          <div className="pn-band">
            <span className="n">Erros do kernel</span>
            <KernelMarks day={day} x={x} />
          </div>
        )}
        {visible.map(u => {
          const I = usageIcon(u.app, u.category);
          return (
            <button
              type="button"
              key={u.app}
              data-item={u.app}
              className="pn-band"
              aria-pressed={usage === u.app}
              aria-label={`${usageLabel(u)}. Destacar no gráfico`}
              data-faded={usage && usage !== u.app ? "" : undefined}
              onClick={() => pick(usage === u.app ? "" : u.app)}
            >
              <span className="n">
                <I aria-hidden />
                {appName(u.app)}
                <small>
                  {u.detection === "process" ? "aberto " : ""}
                  {minutesText(u.minutes)}
                </small>
              </span>
              <span className="pn-track">
                <Bars usage={u} x={x} />
              </span>
            </button>
          );
        })}
      </AnimatedList>
      {usages.length > 5 && (
        <Button variant="ghost" size="sm" onClick={() => set(!all)}>
          {all ? "Mostrar menos" : `Mais ${plural(usages.length - 5, "app", "apps")}`}
        </Button>
      )}
    </div>
  );
}
