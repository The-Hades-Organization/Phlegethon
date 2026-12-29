// What the tabs have in common: the opening with the verdict, the phrases and the averages of a usage over the days.
import { type HTMLAttributes, type ReactNode, useContext, useMemo, useState } from "react";
import AnimatedContent from "@/components/AnimatedContent";
import BlurText from "@/components/BlurText";
import ShinyText from "@/components/ShinyText";
import type { Day } from "@/lib/api";
import { dayNumber, limitLines, numberDay, valueRange } from "./axes";
import { BackgroundSlot } from "./backgrounds";
import { AIR, temperatures } from "./frames";
import { useMotion } from "./motion";
import { Chart, ChartOrTable, Legend, Mark, outdoorValue, Section, Table, value } from "./pieces";
import { averages, type Phrase, seriesPower, usagePower, where } from "./rules";
import { Direction, useAttention, useMedia } from "./state";
import { addDays, AIR_SOURCE, degrees, NAME, type Sensor, shortDay } from "./text";

/** Comes in from the side the navigation went to, already readable. Keeps the direction it was born with. */
function Enter(props: HTMLAttributes<HTMLDivElement>) {
  const [direction] = useState(useContext(Direction));
  return <AnimatedContent x={direction * 28} opacity={direction ? 0.75 : 1} duration={320} {...props} />;
}
/** Body of a tab, below the header. */
export const Page = ({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) => (
  <Enter className={`pn-page ${className}`} {...props} />
);
/** A line that has just arrived. `order` staggers the reading and only counts at the start, not when the list grows. */
export function Arrive({
  children,
  order = 0,
  still,
  className,
}: {
  children: ReactNode;
  order?: number;
  still?: boolean;
  className?: string;
}) {
  const [first] = useState(
    still ? { y: 0, opacity: 1, delay: 0 } : { y: 10, opacity: 0.75, delay: Math.min(order, 4) * 40 },
  );
  return (
    <AnimatedContent className={className} duration={280} {...first}>
      {children}
    </AnimatedContent>
  );
}
/** A shine that crosses the text of what is happening now. */
export function Shine({ children }: { children: string }) {
  const dark = useMedia("(prefers-color-scheme: dark)");
  const attentive = useAttention();
  const { active } = useMotion();
  return (
    <ShinyText
      text={children}
      color={dark ? "#f8e9e5" : "#2d1712"}
      shineColor={dark ? "#f48d79" : "#a83320"}
      disabled={!attentive || !active}
    />
  );
}
/** With `live` the title follows the reading: it animates when it shows up and then only changes the text. */
export function Opening({
  top,
  title,
  summary,
  side,
  noBackground,
  waiting,
  low,
  live,
}: {
  top?: ReactNode;
  title?: string;
  summary?: ReactNode;
  side?: ReactNode;
  noBackground?: boolean;
  waiting?: string;
  low?: boolean;
  live?: boolean;
}) {
  const { active } = useMotion();
  return (
    <header className="pn-hero" data-low={low || undefined}>
      <BackgroundSlot still={noBackground} />
      <Enter className="pn-opening" data-side={side ? "" : undefined}>
        <div className="pn-thesis">
          {top && <div className="pn-top">{top}</div>}
          {title ? (
            <div role="heading" aria-level={1} className="pn-headline">
              {active && !noBackground ? <BlurText key={live ? "live" : title} text={title} /> : title}
            </div>
          ) : (
            <div role="status">
              <span className="sr-only">{waiting ?? "Carregando os dados da máquina…"}</span>
              <div className="h-20 w-full max-w-2xl animate-pulse rounded-md bg-muted" />
            </div>
          )}
          {summary && <div className="pn-summary">{summary}</div>}
        </div>
        {side}
      </Enter>
    </header>
  );
}
/** Phrases that lead to the evidence. With `pick`, the ones that point at the chart become buttons. */
export function Phrases({
  items,
  sel,
  pick,
  enters,
}: {
  items: Phrase[];
  sel?: string;
  pick?: (id: string) => void;
  enters?: boolean;
}) {
  return (
    <ul className="pn-phrases">
      {items.map((phrase, n) => {
        const content = (
          <>
            <Mark tone={phrase.tone} />
            <span>
              <span className="pn-text" data-raw={phrase.raw || undefined} lang={phrase.raw ? "en" : undefined}>
                {phrase.text}
              </span>
              {phrase.support && <span className="pn-support">{phrase.support}</span>}
            </span>
          </>
        );
        const selected = sel === phrase.id;
        const line =
          phrase.highlight && pick ? (
            <button
              type="button"
              className="pn-phrase"
              aria-pressed={selected}
              onClick={() => pick(selected ? "" : phrase.id)}
            >
              {content}
              <span className="see">{selected ? "No gráfico" : "Ver no gráfico"}</span>
            </button>
          ) : (
            <div className="pn-phrase">{content}</div>
          );
        return <li key={phrase.id}>{enters ? <Arrive order={n}>{line}</Arrive> : line}</li>;
      })}
    </ul>
  );
}
export const OpenQuestions = ({ items }: { items: Phrase[] }) => (
  <Section title="O que ainda não dá para afirmar">
    <div className="pn-questions">
      <Phrases items={items} />
    </div>
  </Section>
);

/** Average of a usage on each day of the period. Days without it stay empty: the line does not cross them. */
export function UsageSeries({
  days,
  from,
  to,
  usage,
  game,
  sensors,
  marks,
  onPick,
}: {
  days: Day[];
  from: string;
  to: string;
  usage: string;
  game: boolean;
  sensors: Sensor[];
  marks?: { t: number; name: string }[];
  onPick?: (day: string) => void;
}) {
  const data = useMemo(() => {
    const byDate = new Map(days.map(day => [day.date, day]));
    const rows = [];
    for (let date = from; date <= to && rows.length < 4000; date = addDays(date, 1)) {
      const day = byDate.get(date);
      const point = day ? averages(day, usage) : null;
      rows.push({
        t: dayNumber(date),
        cpu: point?.cpu ?? null,
        gpu: point?.gpu ?? null,
        ssd: point?.ssd ?? null,
        outdoor: point?.outdoor ?? null,
        note: point ? usagePower(day!, usage) : day ? "sem este uso" : "sem medição",
      });
    }
    return rows;
  }, [days, from, to, usage]);
  const withData = data.filter(row => sensors.some(sensor => row[sensor] != null));
  const name = where(usage, game);
  const series = [AIR, ...temperatures(sensors)];
  if (!withData.length)
    return (
      <p className="pn-empty">
        Nenhum dia do período tem 5 minutos{" "}
        {usage === "idle" ? "em repouso" : `${game ? "jogando" : "usando"} este ${game ? "jogo" : "app"}`}.
      </p>
    );
  const otherPower = seriesPower(
    days.filter(day => day.date >= from && day.date <= to),
    usage,
  );
  const note = (
    <p className="pn-note">
      Média de cada dia neste uso{game ? ", só nos minutos jogando" : ""}. O ar de fora é {AIR_SOURCE} para as
      horas do uso, não é a temperatura do quarto. {otherPower}
    </p>
  );
  if (withData.length === 1) {
    const [only] = withData;
    return (
      <>
        <p className="pn-empty">
          Só {shortDay(numberDay(only.t))} tem este uso:{" "}
          {sensors
            .filter(sensor => only[sensor] != null)
            .map(sensor => `${NAME[sensor]} ${degrees(only[sensor]!)}`)
            .join(", ")}
          {only.outdoor == null ? "" : `, ar de fora ${degrees(only.outdoor)}`}. O gráfico aparece com dois
          dias ou mais.
        </p>
        {note}
      </>
    );
  }
  return (
    <>
      <ChartOrTable
        chart={
          <>
            <Legend series={series} />
            <Chart
              data={data}
              series={series}
              y={valueRange(withData.flatMap(row => [row.outdoor, ...sensors.map(sensor => row[sensor])]))}
              unit="°C"
              x={[dayNumber(from) - 0.35, dayNumber(to) + 0.35]}
              axis="date"
              height={280}
              limits={limitLines(sensors)}
              marks={marks}
              onPick={onPick && (t => onPick(numberDay(Math.round(t))))}
              label={`${name}: temperatura média por dia e ar de fora`}
            />
          </>
        }
        table={
          <Table
            label={`${name}, por dia`}
            columns={["Dia", ...sensors.map(sensor => `${NAME[sensor]}, °C`), "Ar de fora, °C"]}
            rows={withData
              .toReversed()
              .map(row => [
                shortDay(numberDay(row.t)),
                ...sensors.map(sensor => value(row[sensor])),
                outdoorValue(row.outdoor),
              ])}
          />
        }
      />
      {note}
    </>
  );
}
