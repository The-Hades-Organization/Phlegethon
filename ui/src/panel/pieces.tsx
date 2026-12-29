import { type ComponentProps, lazy, type ReactNode, Suspense, useState } from "react";
import {
  AppWindow,
  BatteryMedium,
  ChartLine,
  Check,
  CircleQuestionMark,
  CloudSun,
  CodeXml,
  Cpu,
  Dices,
  Equal,
  Flame,
  Gamepad2,
  Globe,
  Gpu,
  HardDrive,
  LoaderCircle,
  type LucideIcon,
  MemoryStick,
  Moon,
  OctagonAlert,
  Plug,
  SquareTerminal,
  Table2,
  TrendingDown,
  TrendingUp,
  X,
  ZapOff,
} from "lucide-react";
import LatticeLoader from "@/components/LatticeLoader";
import RubberSegment from "@/components/RubberSegment";
import ScrollReveal from "@/components/ScrollReveal";
import StatusMark from "@/components/StatusMark";
import WarmTooltip from "@/components/WarmTooltip";
import { Button } from "@/components/ui/button";
import { DEMO, type Power, type Verdict } from "@/lib/api";
import type { Range } from "./axes";
import { type ChartRow, columnsOf, type Frame, rangeOf, type Series } from "./frames";
import type { Tone } from "./rules";
import { EXPLANATION, LIMIT, NAME, num, phaseOf, POWER_NAME, type Sensor, VERDICT_NAME } from "./text";
import "./components.css";

/* ---------- icons: one concept, one icon ---------- */
export const SENSOR_ICON: Record<Sensor | "ram", LucideIcon> = {
  cpu: Cpu,
  gpu: Gpu,
  ssd: HardDrive,
  ram: MemoryStick,
};
const TONE_ICON: Record<Tone, LucideIcon> = {
  ok: Check,
  high: Flame,
  limit: OctagonAlert,
  failure: X,
  outage: ZapOff,
  kernel: SquareTerminal,
  doubt: CircleQuestionMark,
  progress: LoaderCircle,
};
export const usageIcon = (usage: string, category?: string | null): LucideIcon =>
  usage === "idle"
    ? Moon
    : category === "game"
      ? Gamepad2
      : category === "browser"
        ? Globe
        : category === "dev"
          ? CodeXml
          : AppWindow;
export function SensorName({ sensor }: { sensor: Sensor }) {
  const I = SENSOR_ICON[sensor];
  return (
    <span className="pn-ic">
      <I aria-hidden style={{ color: `var(--${sensor})` }} />
      {NAME[sensor]}
    </span>
  );
}
export function UsageName({
  usage,
  category,
  children,
}: {
  usage: string;
  category?: string | null;
  children: ReactNode;
}) {
  const I = usageIcon(usage, category);
  return (
    <span className="pn-ic">
      <I aria-hidden />
      {children}
    </span>
  );
}
export function Seal({ tone, children }: { tone: Tone; children: ReactNode }) {
  const I = TONE_ICON[tone];
  return (
    <span className="pn-seal" data-tone={tone}>
      <I aria-hidden strokeWidth={2.5} />
      {children}
    </span>
  );
}
/** Right and wrong draw themselves when they show up; the other tones have no stroke of their own and keep the icon. */
export function Mark({ tone }: { tone: Tone }) {
  const I = TONE_ICON[tone];
  if (tone === "ok" || tone === "failure")
    return <StatusMark status={tone === "ok" ? "done" : "failed"} draw />;
  return (
    <span className="pn-mark" data-tone={tone} aria-hidden>
      <I strokeWidth={2.25} />
    </span>
  );
}
/** Firm = filled; probable = dashed outline, plus the word. */
export function VerdictTag({ verdict }: { verdict: Verdict }) {
  const I = verdict.endsWith("better") ? TrendingDown : verdict.endsWith("worse") ? TrendingUp : Equal;
  return (
    <Hint text={EXPLANATION[verdict]}>
      <span className="pn-verdict" data-verdict={verdict}>
        <I aria-hidden />
        {VERDICT_NAME[verdict]}
      </span>
    </Hint>
  );
}
export function Hint({ text, children }: { text: string; children: ReactNode }) {
  return (
    <WarmTooltip content={text} className="pn-term">
      {children}
    </WarmTooltip>
  );
}
/** Heading of a section: the words rise when it enters the screen. For texts that do not change at every reading. */
export const Title = ({ children }: { children: string }) => <ScrollReveal>{children}</ScrollReveal>;
export const Head = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="pn-head">
    <Title>{title}</Title>
    {children}
  </div>
);
export const Section = ({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) => (
  <section className="pn-section">
    <Head title={title}>{aside}</Head>
    {children}
  </section>
);
export const Retry = ({ onClick, children }: { onClick: () => void; children?: ReactNode }) => (
  <p className="pn-empty">
    {children}
    <Button variant="outline" onClick={onClick}>
      Tentar de novo
    </Button>
  </p>
);
/** Tabs of the panel. Tapping the open tab goes back to its start. */
export function TabBar({
  tabs,
  value,
  change,
  label,
}: {
  tabs: { v: string; name: string; icon: LucideIcon; dot?: string }[];
  value: string;
  change: (v: string) => void;
  label: string;
}) {
  return (
    <RubberSegment
      kind="tablist"
      size="lg"
      className="pn-tabs"
      aria-label={label}
      value={value}
      onChange={change}
      onReselect={change}
      items={tabs.map(a => ({
        value: a.v,
        icon: <a.icon aria-hidden />,
        label: (
          <>
            {a.name}
            {a.dot && <i className="pn-dot" role="img" aria-label={a.dot} />}
          </>
        ),
      }))}
    />
  );
}
export const OutdoorAir = ({ children }: { children: ReactNode }) => (
  <span className="pn-ic pn-air">
    <CloudSun aria-hidden />
    {children}
  </span>
);
/** Nothing on a machine without a battery. */
export function PowerMark({ power }: { power: Power | null }) {
  if (!power) return null;
  const I = power === "ac" ? Plug : power === "battery" ? BatteryMedium : CircleQuestionMark;
  return (
    <span className="pn-ic pn-power">
      <I aria-hidden />
      {POWER_NAME[power]}
    </span>
  );
}
export const Simulated = () =>
  DEMO ? (
    <span className="pn-simulated">
      <Dices aria-hidden />
      Simulado
    </span>
  ) : null;
export const Waiting = ({ text, height = 14 }: { text: string; height?: number }) => (
  <div className="pn-waiting pn-quiet" style={{ minHeight: `${height}rem` }}>
    <LatticeLoader label={text} />
  </div>
);

/** Numbers go to the right, with the unit in the header; `texts` = indexes of the other columns. */
export function Table({
  columns,
  rows,
  texts = [0],
  label,
  tall,
}: {
  columns: ReactNode[];
  rows: ReactNode[][];
  texts?: number[];
  label: string;
  tall?: boolean;
}) {
  const n = (i: number) => (texts.includes(i) ? undefined : "");
  return (
    <div className="pn-scroll" data-tall={tall || undefined} tabIndex={0} role="region" aria-label={label}>
      <table className="pn-table">
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} data-num={n(i)}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((l, i) => (
            <tr key={i}>
              {l.map((c, j) => (
                <td key={j} data-num={n(j)}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export const Missing = ({ children = "sem leitura" }: { children?: ReactNode }) => (
  <span className="pn-missing">{children}</span>
);
export const value = (x: number | null | undefined, decimals = 1): ReactNode =>
  x == null ? <Missing /> : num(x, decimals);
export const outdoorValue = (x: number | null | undefined): ReactNode =>
  x == null ? <Missing>sem dado</Missing> : num(x);
/** A peak at the limit or above it gets weight, colour and an icon. */
export function PeakValue({
  sensor,
  v,
  decimals = 1,
}: {
  sensor: Sensor;
  v: number | null;
  decimals?: number;
}) {
  if (v == null) return <Missing />;
  return v >= LIMIT[sensor] ? (
    <b className="pn-over">
      <OctagonAlert aria-hidden />
      {num(v, decimals)}
      <span className="sr-only"> no limite ou acima dele</span>
    </b>
  ) : (
    <>{num(v, decimals)}</>
  );
}
export function ChartOrTable({ chart, table }: { chart: ReactNode; table: ReactNode }) {
  const [v, set] = useState("chart");
  return (
    <div className="pn-switch">
      <div className="pn-switch-top">
        <Simulated />
        <RubberSegment
          aria-label="Ver como"
          value={v}
          onChange={set}
          items={[
            { value: "chart", label: "Gráfico", icon: <ChartLine aria-hidden /> },
            { value: "table", label: "Tabela", icon: <Table2 aria-hidden /> },
          ]}
        />
      </div>
      {v === "chart" ? <div>{chart}</div> : <div>{table}</div>}
    </div>
  );
}

/* ---------- charts ---------- */
// every tab has charts: the library is fetched next to the panel, not when the first chart shows up
const chart = import("./chart");
const LazyChart = lazy(() => chart);
/** Until the library arrives, the place of the chart keeps its height. */
export const Chart = (props: ComponentProps<typeof LazyChart>) => (
  <Suspense fallback={<div className="pn-chart" style={{ height: props.height ?? 260 }} />}>
    <LazyChart {...props} />
  </Suspense>
);
/** One chart per frame, all on the same clock. */
export function FrameCharts({
  frames,
  rows,
  x,
  syncId,
  label,
  titled,
  peak,
  ...rest
}: Pick<ComponentProps<typeof LazyChart>, "syncId" | "peak" | "highlights" | "onHover"> & {
  frames: Frame[];
  rows: ChartRow[];
  x: Range;
  /** How the label of each chart ends. */
  label: string;
  titled: boolean;
}) {
  return frames.map((frame, n) => (
    <figure key={frame.title} className="pn-frame">
      <figcaption>
        {titled && <h3>{frame.title}</h3>}
        {(frame.series.length > 1 || !titled) && <Legend series={frame.series} />}
      </figcaption>
      <Chart
        {...rest}
        data={rows}
        series={frame.series}
        y={rangeOf(frame, rows)}
        unit={frame.unit}
        x={x}
        axis="clock"
        limits={frame.limits}
        height={n ? 170 : 300}
        peak={n ? null : peak}
        syncId={syncId}
        label={`${frame.title}${label}`}
      />
    </figure>
  ));
}
/** The same readings as a table, after the column with the time. */
export function ReadingsTable({
  frames,
  rows,
  label,
  time,
}: {
  frames: Frame[];
  rows: ChartRow[];
  label: string;
  time: (row: ChartRow, index: number) => string;
}) {
  const columns = columnsOf(frames);
  return (
    <Table
      tall
      label={label}
      columns={["Hora", ...columns.map(c => `${c.name}, ${c.unit}`)]}
      rows={rows.map((row, i) => [
        time(row, i),
        ...columns.map(c => value(row[c.key] as number | null, c.decimals)),
      ])}
    />
  );
}
export const Legend = ({ series }: { series: Series[] }) => (
  <ul className="pn-legend">
    {series.map(line => (
      <li key={line.key}>
        <i style={{ borderTop: `3px ${line.dashed ? "dashed" : "solid"} ${line.color}` }} aria-hidden />
        {line.name}
      </li>
    ))}
  </ul>
);
export const PhaseLegend = ({ phases }: { phases: { phase: string }[] }) => (
  <ol className="pn-legend pn-phase-legend">
    {phases.map((f, i) => (
      <li key={f.phase}>
        <b>{i + 1}</b>
        {phaseOf(f.phase).name}
      </li>
    ))}
  </ol>
);
