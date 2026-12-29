import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  type Axis,
  type LimitLine,
  type Range,
  ticks,
  TIME_FORMAT,
  TIME_STEPS,
  valueTicks,
  withUnit,
} from "./axes";
import type { ChartRow, Series } from "./frames";
import { useNarrow } from "./state";
import { brief, decimalsOf, NB, phaseOf, secondsText } from "./text";

type ChartPeak = { t: number; v: number; name: string; color: string };
/** Lines over time: one Y axis, dashed limits, a hole where nothing was measured. */
export default function Chart({
  data,
  series,
  y,
  unit,
  x,
  axis,
  label,
  limits = [],
  phases = [],
  highlights = [],
  peak,
  marks = [],
  height = 260,
  syncId,
  onHover,
  onPick,
}: {
  data: ChartRow[];
  series: Series[];
  y: Range;
  unit: string;
  x: Range;
  axis: Axis;
  label: string;
  height?: number;
  syncId?: string;
  limits?: LimitLine[];
  phases?: { phase: string; from: number; to: number }[];
  highlights?: { from: number; to: number }[];
  peak?: ChartPeak | null;
  marks?: { t: number; name: string }[];
  onHover?: (t: number | null) => void;
  onPick?: (t: number) => void;
}) {
  const narrow = useNarrow();
  const steps = TIME_STEPS[axis];
  const step = steps.find(s => (x[1] - x[0]) / s <= 7) ?? steps.at(-1)!;
  const span = y[1] - y[0];
  const yTicks = valueTicks(y);
  const yDecimals = decimalsOf(yTicks);
  const decimals = decimalsOf(data.flatMap(d => series.map(line => d[line.key] as number | null)));
  const dots = axis === "date";
  const crowded = data.length > 45;
  const visible = limits.filter(l => l.y >= y[0] && l.y <= y[1]);
  const right = dots ? 24 : 12;
  let top = 12;
  if (phases.length || marks.length || visible.some(l => l.y > y[1] - span * 0.08)) top = 24;
  if (marks.length && visible.some(l => l.y === y[1])) top = 40;
  const dotOf = (line: Series) => (p: any) => {
    const alone = data[p.index - 1]?.[line.key] == null && data[p.index + 1]?.[line.key] == null;
    if (p.cy == null || p.value == null || (crowded && !alone)) return <g key={p.key} />;
    const { hollow } = p.payload;
    return (
      <circle
        key={p.key}
        cx={p.cx}
        cy={p.cy}
        r={4}
        fill={hollow ? "var(--card)" : line.color}
        stroke={hollow ? line.color : "var(--card)"}
        strokeWidth={hollow ? 2 : 1.5}
      />
    );
  };
  // the click computes the position instead of using the active point of recharts, which does not exist yet on a first touch
  return (
    <div
      role="img"
      aria-label={label}
      data-clickable={onPick ? "" : undefined}
      onClick={
        onPick &&
        (ev => {
          const r = ev.currentTarget.getBoundingClientRect();
          onPick(x[0] + ((ev.clientX - r.left - 64) / (r.width - 64 - right)) * (x[1] - x[0]));
        })
      }
    >
      <div className="pn-chart" style={{ height }}>
        <ResponsiveContainer initialDimension={{ width: 320, height: 200 }}>
          <LineChart
            data={data}
            margin={{ top, right, bottom: 0, left: 0 }}
            syncId={syncId}
            syncMethod="value"
            accessibilityLayer={false}
            onMouseMove={s => onHover?.(s.activeLabel == null ? null : Number(s.activeLabel))}
            onMouseLeave={() => onHover?.(null)}
          >
            {phases.map((f, i) => (
              <ReferenceArea
                key={f.phase}
                x1={f.from}
                x2={f.to}
                fill="var(--band)"
                fillOpacity={i % 2}
                stroke="none"
                ifOverflow="hidden"
                label={({ viewBox: b }: any) => {
                  const t = `${i + 1} ${phaseOf(f.phase).brief}`;
                  return b?.width > 9 ? (
                    <text
                      x={b.x + b.width / 2}
                      y={b.y - 8}
                      textAnchor="middle"
                      fill="var(--muted-foreground)"
                      fontSize={13}
                    >
                      {b.width > t.length * 7.4 ? t : i + 1}
                    </text>
                  ) : (
                    <g />
                  );
                }}
              />
            ))}
            {highlights.map((r, i) => (
              <ReferenceArea
                key={`r${i}`}
                x1={Math.max(x[0], r.from)}
                x2={Math.min(x[1], r.to)}
                fill="var(--highlight)"
                fillOpacity={0.32}
                stroke="var(--highlight)"
                strokeOpacity={0.7}
                ifOverflow="hidden"
              />
            ))}
            <CartesianGrid vertical={false} syncWithTicks stroke="var(--grid)" />
            <XAxis
              dataKey="t"
              type="number"
              domain={x}
              ticks={ticks(x, step)}
              tickFormatter={TIME_FORMAT[axis]}
              tick={{ fill: "var(--muted-foreground)" }}
              tickLine={false}
              axisLine={{ stroke: "var(--axis)" }}
              tickMargin={6}
              interval="preserveStartEnd"
              minTickGap={10}
              allowDataOverflow
            />
            <YAxis
              domain={y}
              ticks={yTicks}
              width={64}
              tick={{ fill: "var(--muted-foreground)" }}
              tickLine={false}
              axisLine={false}
              tickFormatter={v => withUnit(v, unit, yDecimals)}
              allowDataOverflow
            />
            {/* the name goes above the line, or below it when another line runs just above */}
            {visible.map(l => (
              <ReferenceLine
                key={l.name}
                y={l.y}
                stroke="var(--muted-foreground)"
                strokeWidth={1.5}
                strokeDasharray="6 4"
                label={{
                  value: `${l.name}: ${brief(l.y)}${NB}${unit}`,
                  position: "insideTopLeft",
                  fill: "var(--foreground)",
                  fontSize: 13,
                  dy: visible.some(o => o.y > l.y && o.y - l.y < (span * 24) / height) ? 0 : -22,
                }}
              />
            ))}
            {marks.map(m => (
              <ReferenceLine
                key={m.name}
                x={m.t}
                stroke="var(--foreground)"
                strokeWidth={1.5}
                label={{ value: m.name, position: "top", fill: "var(--foreground)", fontSize: 13 }}
              />
            ))}
            <Tooltip
              isAnimationActive={false}
              cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
              content={({ active, payload, label }) => {
                const d = payload?.[0]?.payload as ChartRow | undefined;
                return active && d ? (
                  <div className="pn-tip">
                    <p>
                      {axis === "test" ? secondsText(Number(label)) : TIME_FORMAT[axis](Number(label))}
                      {d.phase ? ` · ${phaseOf(String(d.phase)).name}` : ""}
                      {d.note ? ` · ${d.note}` : ""}
                    </p>
                    {series.map(line => {
                      const v = d[line.key];
                      return (
                        <div key={line.key}>
                          <i style={{ background: line.color }} />
                          <b>
                            {v == null
                              ? line.key === "outdoor"
                                ? "sem dado"
                                : "sem leitura"
                              : withUnit(Number(v), unit, decimals)}
                          </b>
                          <span>{line.name}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : null;
              }}
            />
            {series.map(line => (
              <Line
                key={line.key}
                dataKey={line.key}
                type="linear"
                stroke={line.color}
                strokeWidth={2}
                strokeDasharray={line.dashed ? "5 4" : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
                isAnimationActive={false}
                connectNulls={false}
                activeDot={{ r: 4.5, stroke: "var(--card)", strokeWidth: 2 }}
                dot={dots && dotOf(line)}
              />
            ))}
            {peak && peak.v <= y[1] && (
              <ReferenceDot
                x={peak.t}
                y={peak.v}
                r={5}
                fill={peak.color}
                stroke="var(--foreground)"
                strokeWidth={2}
                label={{
                  value: narrow ? peak.name.split(" às")[0] : peak.name,
                  position: peak.t > (x[0] + x[1]) / 2 ? "left" : "right",
                  fill: "var(--foreground)",
                  fontSize: 13,
                  fontWeight: 600,
                  stroke: "var(--card)",
                  strokeWidth: 4,
                  paintOrder: "stroke",
                }}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
