import { type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowLeft, ChevronLeft, ChevronRight, GitCompareArrows } from "lucide-react";
import AnimatedContent from "@/components/AnimatedContent";
import AnimatedList from "@/components/AnimatedList";
import BorderGlow from "@/components/BorderGlow";
import SplitFlapText from "@/components/SplitFlapText";
import { Button } from "@/components/ui/button";
import { type Day, type DayChange, type DayDetail, DEMO, type Part, type Row, type Run } from "@/lib/api";
import type { Range } from "./axes";
import { dayReport, daysReport, ExportButton } from "./export";
import { type Against, FilterBar } from "./filters";
import { curveOf, framesOf } from "./frames";
import { calm } from "./motion";
import { Peaks } from "./peaks";
import {
  ChartOrTable,
  FrameCharts,
  Head,
  Missing,
  outdoorValue,
  PeakValue,
  ReadingsTable,
  Retry,
  Seal,
  Section,
  Simulated,
  UsageName,
  value,
  Waiting,
} from "./pieces";
import {
  allUsages,
  averages,
  byMargin,
  byWeight,
  changesPhrase,
  conclude,
  concludeDay,
  CORRECTED_NOTE,
  correctedErrors,
  type DayMeasure,
  dayMeasures,
  dayPower,
  type DayPair,
  dayPhrases,
  dayQuestions,
  endOf,
  hasUsage,
  HOT,
  HOT_NOTE,
  isGame,
  KERNEL_NOTE,
  kernelErrors,
  kernelPhrases,
  kernelSeal,
  loggedAt,
  makePair,
  MINUTES_NOTE,
  OTHER_POWER,
  otherPower,
  type Peak,
  peakOf,
  type PeaksBox,
  peaksBox,
  peaksOf,
  periodRange,
  periodWatts,
  POWER_RULE,
  previousWith,
  recordsOf,
  REPEATS_NOTE,
  runsOf,
  sharesOf,
  summarizeDay,
  summarizePeriod,
  type Tone,
  usageOf,
  usageTime,
  wattsOf,
  where,
} from "./rules";
import { Opening, OpenQuestions, Page, Phrases, UsageSeries } from "./shared";
import { Direction, urlOf, useNav, useRequest, useRequests } from "./state";
import {
  appName,
  clock,
  ddmm,
  ddmmaaaa,
  hhmm,
  list,
  minuteOf,
  minutesText,
  NAME,
  NB,
  num,
  phaseOf,
  plural,
  secondsText,
  type Sensor,
  SENSORS,
  sensorsOf,
  shortDay,
  today,
  usageName,
} from "./text";
import { DetailTimeline, Hours, ShortTimeline, TimelineLegend } from "./timeline";
import { Brief, UsageVersus } from "./versus";
import "./days.css";

type Shell = { days: Day[]; runs: Run[]; plan: string[] };

/* ---------- where it came from: list <-> day and day <-> day ---------- */
let lastSeen = "";
type Step = { from: string; to: string; side: "before" | "after" };
let step: Step | null = null;
/** The date clicked in the list becomes the one of the header, and goes back to its row. Without support, just swaps. */
function carryDate(swap: () => void) {
  if (!document.startViewTransition || calm()) return swap();
  document.documentElement.dataset.opensDay = "";
  document
    .startViewTransition(() => flushSync(swap))
    .finished.finally(() => delete document.documentElement.dataset.opensDay);
}

/* ---------- a day against an earlier one ---------- */
const comparisonOf = (from: string, to: string) => `/api/compare-days?from=${from}&to=${to}`;
/** Fills each pair with what the API says about its usage. */
function useDayPairs(pairs: { day: Day; previous: Day; usage: string }[]): DayPair[] {
  const urls = pairs.map(({ previous, day }) => comparisonOf(previous.date, day.date));
  const read = useRequests<DayChange[]>(urls);
  return pairs.map(({ usage, previous }, i) => {
    const changes = read(urls[i]);
    return { usage, previous, items: changes && changes.filter(change => usageOf(change) === usage) };
  });
}
/** The usage that tells if a day got better: the filtered one, or the heaviest that had shown up before. */
function targetOf(days: Day[], day: Day, filtered: string) {
  for (const usage of filtered ? [filtered] : [...byWeight(day).map(u => u.app), "idle"]) {
    const previous = averages(day, usage) && previousWith(days, day, usage);
    if (previous) return { day, usage, previous };
  }
  return null;
}
/** Each usage of the day against the last day that had it, or against the chosen day. */
function useCompared(day: Day, days: Day[]) {
  const { state } = useNav();
  const usages = (state.usage ? [state.usage] : ["idle", ...byWeight(day).map(u => u.app)])
    .filter(usage => averages(day, usage))
    .slice(0, 4);
  const fixed = days.find(d => d.date === state.with && d.date < day.date);
  const pairs = useDayPairs(
    usages.flatMap(usage => {
      const previous = fixed ?? previousWith(days, day, usage);
      return previous && averages(previous, usage) && makePair(previous, day, usage)
        ? [{ day, previous, usage }]
        : [];
    }),
  );
  // only the power source keeps these from having a pair
  const apart = usages.filter(usage =>
    fixed
      ? !!averages(fixed, usage) && !makePair(fixed, day, usage)
      : otherPower(days, day, usage),
  );
  return { fixed, usages, pairs, apart };
}

/* ---------- period ---------- */
const measureTitle = ({ brief, unit, peak }: DayMeasure) => `${brief},${peak ? NB : " "}${unit}`;
const measureValue = ({ read, peak, decimals }: DayMeasure, day: Day) =>
  peak ? <PeakValue sensor={peak} v={read(day)} /> : value(read(day), decimals);

function PairCell({
  pair,
  sensors,
  days,
  fallback,
}: {
  pair?: DayPair;
  sensors: Sensor[];
  days: Day[];
  fallback: string;
}) {
  if (!pair) return <Missing>{fallback}</Missing>;
  if (pair.items === undefined) return <Missing>comparando…</Missing>;
  if (!pair.items?.length) return <Missing>não deu para comparar</Missing>;
  const measured = pair.items.filter(change => sensors.includes(change.sensor));
  if (!measured.length) return <Missing>sem leitura para comparar</Missing>;
  return (
    <>
      <Brief items={measured} />
      <small>
        {where(pair.usage, isGame(days, pair.usage))}, em relação a {ddmm(pair.previous.date)}
      </small>
    </>
  );
}
/** The errors of the kernel on a day whose seal says something else. */
const AlsoKernel = ({ day, tone }: { day: Day; tone: Tone }) =>
  kernelSeal(day) && tone !== "kernel" ? <Seal tone="kernel">{kernelSeal(day)}</Seal> : null;
/** The days of a month behind a line with its totals. */
function Month({
  month,
  days,
  runs,
  open,
  children,
}: {
  month: string;
  days: Day[];
  runs: Run[];
  open: boolean;
  children: ReactNode;
}) {
  const tones = days.map(day => concludeDay(day, runsOf(day.date, runs)).tone);
  const name = new Date(`${month}-15T12:00:00Z`).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
  });
  const stopped = tones.filter(tone => tone === "outage").length;
  const hot = tones.filter(tone => tone === "high" || tone === "limit").length;
  const logged = days.filter(kernelSeal).length;
  return (
    <details open={open} className="pn-month">
      <summary>
        <b>{name}</b>
        <span>{plural(days.length, "dia", "dias")}</span>
        <span>{plural(stopped, "dia com parada inesperada", "dias com parada inesperada")}</span>
        <span>{plural(hot, "dia com temperatura alta", "dias com temperatura alta")}</span>
        {logged > 0 && <span>{plural(logged, "dia com erro do kernel", "dias com erro do kernel")}</span>}
      </summary>
      {children}
    </details>
  );
}
export function DayList({ days, runs, plan }: Shell) {
  const { state, open, filter } = useNav();
  const list = useRef<HTMLDivElement>(null);
  const [back] = useState(lastSeen);
  const [fromAnotherTab] = useState(useContext(Direction) !== 0);
  // coming back from a day, the focus returns to its row
  useEffect(() => {
    lastSeen = "";
    if (back && (!document.activeElement || document.activeElement === document.body))
      list.current?.querySelector<HTMLElement>(`[data-item="${back}"] a`)?.focus({ preventScroll: true });
  }, []);

  const { usage, sensor } = state;
  const [from, to] = periodRange(state.period, DEMO ? days.at(-1)!.date : today(), days[0].date);
  const shown = days.filter(day => day.date >= from && day.date <= to);
  const newest = shown.toReversed();
  const last = newest.at(0);
  const sensors = sensorsOf(sensor);
  const measures = dayMeasures(sensor);
  const withUsage = usage ? shown.filter(day => hasUsage(day, usage)) : shown;

  const comparedDays = newest.slice(0, 31);
  const targets = comparedDays.flatMap(day => targetOf(days, day, usage) ?? []);
  const pairs = useDayPairs(targets);
  const pairOf = (day: Day) => pairs[targets.findIndex(target => target.day === day)];
  const fallback = (day: Day) => {
    if (usage && !hasUsage(day, usage)) return "sem este uso";
    const heaviest = usage || byWeight(day).at(0)?.app;
    if (comparedDays.includes(day) && heaviest && otherPower(days, day, heaviest)) return OTHER_POWER;
    return comparedDays.includes(day) ? "primeiro dia para comparar" : "abra o dia para ver";
  };

  const peak = (read: (day: Day) => number | null): Peak => {
    const [top] = shown
      .map(day => ({ v: read(day), day }))
      .filter(x => x.v != null)
      .sort((a, b) => b.v! - a.v!);
    return { v: top?.v ?? null, when: top && shown.length > 1 ? `em ${ddmm(top.day.date)}` : undefined };
  };
  const box: PeaksBox | null = last
    ? {
        title: shown.length > 1 ? "Máximas do período" : `Máximas de ${ddmm(last.date)}`,
        sensors,
        peaks: {
          cpu: peak(day => peakOf(day, "cpu")),
          gpu: peak(day => peakOf(day, "gpu")),
          ssd: peak(day => peakOf(day, "ssd")),
        },
        watts: periodWatts(shown),
      }
    : null;

  const summary = last ? summarizePeriod(shown, runs) : null;
  const title = summary?.title ?? "Nenhum dia medido neste período.";
  const newestPair = last && pairOf(last);
  const changes = newestPair?.items?.filter(change => sensors.includes(change.sensor));
  const support = [summary?.weighed];
  if (last && newestPair && changes?.length) {
    const phrase = changesPhrase(where(newestPair.usage, isGame(days, newestPair.usage)), changes);
    support.push(
      `Último dia, ${ddmm(last.date)}, em relação a ${ddmm(newestPair.previous.date)}: ${phrase[0].toLowerCase()}${phrase.slice(1)}`,
    );
  }
  const supportTexts = support.filter(text => !!text) as string[];

  const reference = last ?? days.at(-1)!;
  const heaviest = byWeight(reference).find(u => averages(reference, u.app))?.app ?? "idle";
  const series = usage || (shown.filter(day => day.idle).length > 1 ? "idle" : heaviest);
  const seriesTitle = `${where(series, isGame(days, series))}, ao longo dos dias`;
  let seriesNote = "É o uso que mais pesou no último dia. Escolha outro no filtro Uso.";
  if (usage)
    seriesNote = isGame(days, usage)
      ? "A comparação entre dias usa só os minutos jogando."
      : "O mesmo uso em cada dia.";
  else if (series === "idle")
    seriesNote =
      "Em repouso quase nada está rodando, então é a comparação mais justa entre dias. Escolha outro no filtro Uso.";

  let effect = plural(shown.length, "dia medido", "dias medidos");
  if (!last) effect = "Nenhum dia medido neste período";
  else if (usage)
    effect = withUsage.length
      ? `${withUsage.length} de ${plural(shown.length, "dia", "dias")} com ${usageName(usage)}`
      : "";
  let reason = null;
  if (!last) reason = "Nenhum dia medido neste período.";
  else if (pairs.some(pair => pair.items === undefined))
    reason = "Ainda comparando os dias. Tente de novo em instantes.";
  const wholePeriod = () => filter({ period: "all" });

  const table = (listed: Day[]) => (
    <table className="pn-days">
      <thead>
        <tr>
          <th scope="col">Dia</th>
          <th scope="col" className="lin">
            <span className="sr-only">Linha do dia, de 0 a 24 horas</span>
            <Hours />
          </th>
          <th scope="col">O que mais pesou</th>
          {measures.map(measure => (
            <th key={measure.key} scope="col" data-num="">
              {measureTitle(measure)}
            </th>
          ))}
          <th scope="col" data-num="">
            Ar de fora,{NB}°C
          </th>
          <th scope="col">Melhorou ou piorou?</th>
          <th aria-hidden />
        </tr>
      </thead>
      <tbody>
        {listed.map(day => {
          const ownRuns = runsOf(day.date, runs);
          const conclusion = concludeDay(day, ownRuns);
          const top = byWeight(day)[0];
          return (
            <tr
              key={day.date}
              data-item={day.date}
              data-faded={usage && !hasUsage(day, usage) ? "" : undefined}
            >
              <th scope="row">
                <a
                  className="pn-open-day"
                  href={urlOf({ ...state, day: day.date })}
                  onClick={e => {
                    if (e.ctrlKey || e.metaKey) return;
                    e.preventDefault();
                    list.current?.querySelectorAll<HTMLElement>(".pn-open-day > span").forEach(date => {
                      date.style.viewTransitionName = date.parentElement === e.currentTarget ? "day" : "";
                    });
                    carryDate(() => open({ day: day.date }));
                  }}
                >
                  <span style={back === day.date ? { viewTransitionName: "day" } : undefined}>
                    {shortDay(day.date)}
                  </span>
                </a>
                <Seal tone={conclusion.tone}>{conclusion.seal}</Seal>
                <span className="pn-also">
                  <AlsoKernel day={day} tone={conclusion.tone} />
                </span>
              </th>
              <td className="lin">
                <ShortTimeline day={day} runs={ownRuns} usage={usage} />
              </td>
              <td data-label="Pesou">
                {top ? (
                  <UsageName usage={top.app} category={top.category}>
                    <span>
                      {appName(top.app)}
                      <small>
                        {top.detection === "process" ? "aberto " : ""}
                        {minutesText(top.minutes)}
                      </small>
                    </span>
                  </UsageName>
                ) : (
                  <Missing />
                )}
              </td>
              {measures.map(measure => (
                <td key={measure.key} data-num="" data-label={measureTitle(measure)}>
                  {measureValue(measure, day)}
                </td>
              ))}
              <td data-num="" data-label="Ar de fora, °C">
                {outdoorValue(day.weather?.mean)}
              </td>
              <td data-label="Mudou?" className="change">
                <PairCell pair={pairOf(day)} sensors={sensors} days={days} fallback={fallback(day)} />
              </td>
              <td className="arrow" aria-hidden>
                <ChevronRight />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
  const months =
    shown.length > 31 &&
    [...Map.groupBy(newest, day => day.date.slice(0, 7))].map(([month, own], i) => (
      <Month key={month} month={month} days={own} runs={runs} open={!i}>
        {table(own)}
      </Month>
    ));

  return (
    <>
      <FilterBar fields={["period", "usage", "sensor"]} days={days} plan={plan} effect={effect} memory>
        <ExportButton
          reason={reason}
          report={() =>
            daysReport({
              state,
              days,
              shown,
              runs,
              from,
              to,
              sensors,
              series,
              seriesTitle,
              pairOf,
              comparedDays,
              title,
              support: supportTexts,
              box,
            })
          }
        />
      </FilterBar>
      <Opening
        title={title}
        summary={
          last ? (
            supportTexts.map(text => <p key={text}>{text}</p>)
          ) : (
            <p>
              <Button onClick={wholePeriod}>Ver todo o período</Button>
            </p>
          )
        }
        side={box && <Peaks {...box} />}
      />
      {last && (
        <Page>
          <Section
            title="Dia a dia"
            aside={
              <>
                <Simulated />
                <TimelineLegend />
              </>
            }
          >
            {days.length < 2 && (
              <p className="pn-support">
                Medição desde {ddmmaaaa(days[0].date)}. Ainda não há outro dia para comparar.{" "}
                {!DEMO && <a href="?demo=1">Ver exemplo com dados simulados</a>}
              </p>
            )}
            {withUsage.length ? (
              <div ref={list}>
                <AnimatedList className="pn-day-list" entrance={!back && !fromAnotherTab} navigable>
                  {months || table(newest)}
                </AnimatedList>
              </div>
            ) : (
              <div className="pn-empty">
                <p>
                  Nenhum dos {plural(shown.length, "dia", "dias")} teve {usageName(usage)}.
                </p>
                <Button variant="outline" onClick={wholePeriod}>
                  Ver todo o período
                </Button>
                <Button variant="ghost" onClick={() => filter({ usage: "" })}>
                  Mostrar todos os usos
                </Button>
              </div>
            )}
            <p className="pn-note">
              {HOT_NOTE} Espaço vazio na linha: nenhum jogo ou app na tela, ou máquina sem medição.
            </p>
          </Section>
          <Section
            title={seriesTitle}
            aside={
              shown.filter(day => averages(day, series)).length > 1 && (
                <Button
                  variant="outline"
                  onClick={() =>
                    open({ view: "compare", mode: "usage", usage: series, day: "", with: "", to: "" })
                  }
                >
                  <GitCompareArrows aria-hidden />
                  Comparar dois dias
                </Button>
              )
            }
          >
            <p className="pn-support">{seriesNote}</p>
            <UsageSeries
              days={days}
              from={from < days[0].date ? days[0].date : from}
              to={to}
              usage={series}
              game={isGame(days, series)}
              sensors={sensors}
            />
          </Section>
        </Page>
      )}
    </>
  );
}

/* ---------- one day ---------- */
function PartCells({ part }: { part: Part | null }) {
  if (!part || part.measured < 5)
    return (
      <td colSpan={4} className="pn-missing">
        {part?.measured
          ? `só ${plural(part.measured, "minuto medido", "minutos medidos")}: pouco para uma média`
          : "sem medição"}
      </td>
    );
  return (
    <>
      {SENSORS.map(sensor => (
        <td key={sensor} data-num="">
          {value(part[sensor]?.mean)}
        </td>
      ))}
      <td data-num="">{value(part.gpuW?.mean, 0)}</td>
    </>
  );
}
const FEW = 4;
function Weighed({ day, selected, pick }: { day: Day; selected: string; pick: (usage: string) => void }) {
  const usages = allUsages(day);
  const [all, setAll] = useState(false);
  return (
    <section>
      <Head title="O que pesou" />
      <AnimatedList
        className="pn-scroll pn-weighed"
        tabIndex={0}
        role="region"
        aria-label="Jogos e apps do dia"
      >
        <table>
          <thead>
            <tr>
              <th scope="col">Uso</th>
              {SENSORS.map(sensor => (
                <th key={sensor} scope="col" data-num="">
                  {NAME[sensor]}, °C
                </th>
              ))}
              <th scope="col" data-num="">
                GPU, W
              </th>
            </tr>
          </thead>
          {(all ? usages : usages.slice(0, FEW)).map(usage => {
            const { app, minutes } = usage;
            const isSelected = selected === app;
            const split = usage.detection === "process";
            const shares = sharesOf(usage);
            return (
              <tbody key={app} data-item={app} data-sel={isSelected || undefined}>
                <tr>
                  <th scope="row" colSpan={split ? 5 : 1}>
                    <button
                      type="button"
                      className="pn-usage-block"
                      aria-pressed={isSelected}
                      onClick={() => pick(isSelected ? "" : app)}
                    >
                      <UsageName usage={app} category={usage.category}>
                        <b>{appName(app)}</b>
                      </UsageName>
                      <small>
                        {split ? "aberto " : ""}
                        {minutesText(minutes)}
                      </small>
                    </button>
                    {split && (
                      <span className="pn-prop" title={usageTime(usage)}>
                        <i style={{ width: `${(shares[0].minutes / Math.max(1, minutes)) * 100}%` }} />
                      </span>
                    )}
                  </th>
                  {!split && <PartCells part={usage} />}
                </tr>
                {split &&
                  shares.map(share => (
                    <tr key={share.how} className="sub">
                      <th scope="row">
                        {share.how} <small>{minutesText(share.minutes)}</small>
                      </th>
                      <PartCells part={share.part} />
                    </tr>
                  ))}
                {split && shares.length < 2 && (
                  <tr className="sub">
                    <th scope="row">
                      em segundo plano <small>{minutesText(0)}</small>
                    </th>
                    <td colSpan={4} className="pn-missing">
                      sempre jogando
                    </td>
                  </tr>
                )}
              </tbody>
            );
          })}
        </table>
      </AnimatedList>
      {usages.length > FEW && (
        <Button variant="ghost" size="sm" onClick={() => setAll(!all)}>
          {all ? "Mostrar menos" : `Mais ${plural(usages.length - FEW, "app", "apps")}`}
        </Button>
      )}
      <p className="pn-note">
        Temperaturas médias. Com um jogo aberto, o minuto conta para o jogo, mesmo em segundo plano. Sem jogo
        aberto, conta para o app que ficou mais tempo na tela. Nomes e tempos na tela são medidos pelo próprio
        Phlegethon.
      </p>
    </section>
  );
}
function Compared({
  day,
  days,
  sensors,
  usages,
  pairs,
  fixed,
  apart,
}: { day: Day; days: Day[]; sensors: Sensor[] } & ReturnType<typeof useCompared>) {
  const { state, open } = useNav();
  let empty = "Nenhum dia anterior tem pelo menos 5 minutos do mesmo uso.";
  if (!usages.length)
    empty = `${state.usage ? `${usageName(state.usage)} não tem` : "Nenhum uso tem"} 5 minutos medidos em ${ddmm(day.date)}.`;
  else if (fixed)
    empty = `${ddmm(fixed.date)} e ${ddmm(day.date)} não têm uso em comum com pelo menos 5 minutos medidos.`;
  const separate =
    apart.length > 0 &&
    `${list(apart.map(usageName))}: ${fixed ? `sem a mesma fonte de energia em ${ddmm(fixed.date)}` : OTHER_POWER}. ${POWER_RULE}`;
  return (
    <Section
      title={fixed ? `Comparado com ${ddmm(fixed.date)}` : "Comparado com dias de mesmo uso"}
      aside={
        pairs.length > 0 && (
          <Button
            variant="outline"
            onClick={() =>
              open({
                view: "compare",
                mode: "day",
                to: day.date,
                with: fixed?.date ?? (pairs[1] ?? pairs[0]).previous.date,
                day: "",
              })
            }
          >
            <GitCompareArrows aria-hidden />
            Abrir comparação
          </Button>
        )
      }
    >
      {pairs.length ? (
        <div className="pn-versus-list">
          {pairs.map(({ usage, previous, items }) => {
            if (items === undefined)
              return <Waiting key={usage} text="Comparando os dois dias…" height={10} />;
            if (!items)
              return (
                <p key={usage} className="pn-empty">
                  Não deu para comparar {usageName(usage)} agora.
                </p>
              );
            return (
              <UsageVersus
                key={usage}
                brief={pairs.length > 1}
                usage={usage}
                items={items}
                a={previous}
                b={day}
                sensors={sensors}
                game={isGame(days, usage)}
              />
            );
          })}
        </div>
      ) : (
        <p className="pn-empty">{separate || empty}</p>
      )}
      {pairs.length > 0 && separate && <p className="pn-note">{separate}</p>}
    </Section>
  );
}
/** Neighbouring minutes as spans, half a minute to each side. */
const joined = (minutes: number[]) =>
  minutes.reduce<{ from: number; to: number }[]>((spans, t) => {
    const last = spans.at(-1);
    if (last && t - last.to <= 1.5) last.to = t + 0.5;
    else spans.push({ from: t - 0.5, to: t + 0.5 });
    return spans;
  }, []);
/** Whole hours around everything that happened in the day. */
function hoursOf(day: Day, runs: Run[], measured: Range[]): Range {
  const moments = [
    ...measured.flat(),
    ...day.usages.flatMap(usage => usage.intervals.flatMap(i => [minuteOf(i.start), endOf(i)])),
    ...runs.flatMap(run => [minuteOf(run.start), minuteOf(run.end)]),
    ...kernelErrors(day).flatMap(error => error.intervals.flatMap(i => [minuteOf(i.start), endOf(i)])),
  ].filter(t => t >= 0);
  if (!moments.length) return [0, 1440];
  return [
    Math.floor(Math.min(...moments) / 60) * 60,
    Math.min(1440, Math.ceil(Math.max(...moments) / 60) * 60),
  ];
}
/** Previous day, date, next day. */
function DaySteps({ days, day, came }: { days: Day[]; day: Day; came: Step | null }) {
  const { open } = useNav();
  const at = days.indexOf(day);
  const ref = useRef<HTMLSpanElement>(null);
  const go = (index: number, side: Step["side"]) => {
    step = { from: day.date, to: days[index].date, side };
    open({ day: step.to });
  };
  const [label, setLabel] = useState(shortDay(came?.from ?? day.date));
  useEffect(() => setLabel(shortDay(day.date)), []);
  // each day is a new screen: without this, whoever uses the keyboard loses the button at every step
  useLayoutEffect(() => {
    if (!came || document.activeElement !== document.body) return;
    const button =
      ref.current!.querySelector<HTMLElement>(`[data-step=${came.side}]:not(:disabled)`) ??
      ref.current!.querySelector<HTMLElement>("[data-step]:not(:disabled)");
    button?.focus({ preventScroll: true });
  }, []);
  return (
    <span className="pn-steps" ref={ref}>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Dia anterior"
        data-step="before"
        disabled={at <= 0}
        onClick={() => go(at - 1, "before")}
      >
        <ChevronLeft aria-hidden />
      </Button>
      <b className="pn-day-name">
        <SplitFlapText text={label} start={came?.side === "before" ? "right" : "left"} />
      </b>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Dia seguinte"
        data-step="after"
        disabled={at >= days.length - 1}
        onClick={() => go(at + 1, "after")}
      >
        <ChevronRight aria-hidden />
      </Button>
    </span>
  );
}
function DayRuns({ runs }: { runs: Run[] }) {
  const { open } = useNav();
  if (!runs.length) return null;
  return (
    <ul className="pn-day-runs">
      {runs.map(run => {
        const conclusion = conclude(run);
        return (
          <li key={run.id}>
            <b>Teste às {clock(run.start)}</b>
            <Seal tone={conclusion.tone}>{conclusion.seal}</Seal>
            <small>
              {secondsText(run.duration)}, última fase: {phaseOf(run.lastPhase).name}
            </small>
            <Button variant="outline" size="sm" onClick={() => open({ view: "tests", run: run.id, day: "" })}>
              Ver resultado
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
/** What the kernel logged, as it logged it. Each error points at its moments on the chart. */
function KernelErrors({
  day,
  selected,
  pick,
}: {
  day: Day;
  selected: string;
  pick: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const phrases = kernelPhrases(day);
  const corrected = correctedErrors(day);
  if (!phrases.length && !corrected.length) return null;
  const repeated = kernelErrors(day).some(error => error.varies);
  return (
    <section className="pn-kernel">
      <Head title="Erros do kernel">
        <Simulated />
      </Head>
      {phrases.length > 0 && (
        <>
          <Phrases items={all ? phrases : phrases.slice(0, FEW)} sel={selected} pick={pick} />
          {phrases.length > FEW && (
            <Button variant="ghost" size="sm" onClick={() => setAll(!all)}>
              {all ? "Mostrar menos" : `Mais ${plural(phrases.length - FEW, "erro", "erros")}`}
            </Button>
          )}
          <p className="pn-note">
            {KERNEL_NOTE} {repeated && REPEATS_NOTE}
          </p>
        </>
      )}
      {corrected.length > 0 && (
        <details className="pn-corrected">
          <summary>
            {`Avisos PCIe corrigidos: ${plural(recordsOf(corrected), "registro antigo", "registros antigos")}`}
          </summary>
          <p className="pn-note">{CORRECTED_NOTE}</p>
          <ul>
            {corrected.map(error => (
              <li key={error.text}>
                <span className="pn-text" data-raw lang="en">
                  {error.text}
                </span>
                <span className="pn-support">{loggedAt(error)}.</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
/** The minute with the highest reading of the sensor that got closest to its limit. */
function peakPoint(sensor: Sensor, minutes: Row[], timeOf: (row: Row) => number) {
  const column = `max_${sensor}_c`;
  const top = minutes.reduce<Row | null>((a, m) => ((m[column] ?? -1) > (a?.[column] ?? -1) ? m : a), null);
  if (!top) return null;
  const t = timeOf(top);
  const v = top[column]!;
  return { t, v, name: `${num(v)}${NB}°C às ${hhmm(t)}`, color: `var(--${sensor})` };
}
export function DayPage({ days, runs: allRuns, plan, day }: Shell & { day: Day }) {
  const { state, open, filter } = useNav();
  const runs = runsOf(day.date, allRuns);
  const sensors = sensorsOf(state.sensor);
  const request = useRequest<DayDetail>(
    `/api/day?date=${day.date}`,
    !DEMO && day.date === today() ? 60000 : undefined,
  );
  const { start = 0, minutes = [] } = request.data ?? {};
  const midnight = start / 60;
  const timeOf = (row: Row) => Math.round(row.ts / 60 - midnight);
  const curve = useMemo(() => (request.data ? curveOf(minutes, day, midnight) : null), [request.data, day]);
  const x = useMemo(() => hoursOf(day, runs, curve?.measured ?? []), [curve, day, runs.length]);
  const [selected, select] = useState("");
  const [cursor, setCursor] = useState<number | null>(null);

  const conclusion = concludeDay(day, runs);
  const phrases = dayPhrases(day, runs);
  const picked = day.usages.find(usage => usage.app === state.usage);
  const phrase = [...phrases, ...kernelPhrases(day)].find(p => p.id === selected);
  let highlights = picked?.intervals.map(i => ({ from: minuteOf(i.start), to: endOf(i) })) ?? [];
  if (phrase) highlights = phrase.highlight?.spans ?? [];
  if (phrase?.id === "high") {
    const hot = minutes.filter(row => sensors.some(sensor => (row[`max_${sensor}_c`] ?? 0) >= HOT[sensor]));
    highlights = joined(hot.map(timeOf));
  }
  const closest = byMargin(peaksOf(day), sensors)[0];
  const peak = closest && state.sensor !== "ram" ? peakPoint(closest, minutes, timeOf) : null;

  const frames = framesOf(state.sensor, curve?.rows ?? []);
  const rows = curve?.rows.filter(row => row.cpu !== undefined) ?? [];
  const every = Math.max(1, Math.ceil(rows.length / 150));
  const outside = runs.filter(
    run => !curve?.measured.some(([a, b]) => a <= minuteOf(run.end) && b >= minuteOf(run.start)),
  );
  const compared = useCompared(day, days);
  const didCompare = [...day.usages.map(usage => usage.app), "idle"].some(
    usage => averages(day, usage) && previousWith(days, day, usage),
  );
  const questions = dayQuestions(day, didCompare, days[0]);
  const support = [summarizeDay(day), dayPower(day)].filter(text => text != null);
  const box = peaksBox("Máximas do dia", sensors, { ...peaksOf(day), ...wattsOf(day.gpuPower) });

  const [came] = useState(step?.to === day.date ? step : null);
  useEffect(
    () => () => {
      lastSeen = day.date;
      step = null;
    },
    [],
  );
  const against: Against = {
    fallback: "Último dia com o mesmo uso",
    items: days
      .filter(d => d.date < day.date)
      .slice(-60)
      .reverse()
      .map(d => ({
        value: d.date,
        name: shortDay(d.date),
        extra: concludeDay(d, runsOf(d.date, allRuns)).seal,
      })),
  };
  const pickPhrase = (id: string) => {
    select(id);
    if (id && matchMedia("(max-width: 1079px)").matches)
      document.getElementById("pn-curve")?.scrollIntoView({ block: "start" });
  };
  const pickUsage = (usage: string) => {
    select("");
    filter({ usage });
  };
  let effect;
  if (picked) effect = usageTime(picked);
  else if (state.usage === "idle")
    effect = day.idle
      ? `${minutesText(day.idle.minutes)} em repouso`
      : "Menos de 5 minutos em repouso neste dia";
  else if (state.usage) effect = `${usageName(state.usage)} não apareceu neste dia`;
  let reason = null;
  if (!curve)
    reason = request.error
      ? "Não deu para carregar as leituras deste dia."
      : "Ainda carregando as leituras deste dia.";
  else if (compared.pairs.some(pair => pair.items === undefined))
    reason = "Ainda comparando os dias. Tente de novo em instantes.";

  const body = (
    <>
      <div className="pn-two">
        <div className="pn-left">
          <section>
            <Head title="Como foi o dia" />
            <Phrases items={phrases} sel={selected} pick={pickPhrase} />
            <DayRuns runs={runs} />
          </section>
          <KernelErrors day={day} selected={selected} pick={pickPhrase} />
          <Weighed day={day} selected={state.usage} pick={pickUsage} />
        </div>
        <BorderGlow
          as="section"
          className="pn-card pn-right"
          id="pn-curve"
          aria-label="Medições do dia"
          sweep={day.date}
        >
          <Head title="Minuto a minuto" />
          {!curve && request.error && (
            <Retry onClick={request.retry}>Não deu para carregar as temperaturas deste dia. </Retry>
          )}
          {!curve && !request.error && <Waiting text={`Carregando o dia ${ddmm(day.date)}…`} height={20} />}
          {curve && (
            <ChartOrTable
              chart={
                <FrameCharts
                  frames={frames}
                  rows={curve.rows}
                  x={x}
                  syncId="day"
                  label={` por minuto em ${ddmm(day.date)}`}
                  titled={frames.length > 1 || !!state.sensor}
                  peak={peak}
                  highlights={highlights}
                  onHover={setCursor}
                />
              }
              table={
                <>
                  <ReadingsTable
                    frames={frames}
                    rows={rows.filter((_, i) => i % every === 0)}
                    label={`Tabela de leituras de ${ddmm(day.date)}`}
                    time={row => hhmm(row.t)}
                  />
                  {every > 1 && <p className="pn-note">Mostra um minuto a cada {every}.</p>}
                </>
              }
            />
          )}
          <DetailTimeline
            day={day}
            runs={runs}
            x={x}
            measured={curve?.measured ?? []}
            cursor={cursor}
            usage={state.usage}
            pick={pickUsage}
          />
          <TimelineLegend detail />
          {curve && outside.length > 0 && (
            <p className="pn-note">
              Sem medição contínua durante {outside.length === 1 ? "o teste" : "os testes"} das{" "}
              {outside.map(run => clock(run.start)).join(" e ")}. As leituras estão em Ver resultado.
            </p>
          )}
          <p className="pn-note">{MINUTES_NOTE}</p>
        </BorderGlow>
      </div>
      <Compared day={day} days={days} sensors={sensors} {...compared} />
      <OpenQuestions items={questions} />
    </>
  );
  return (
    <>
      <FilterBar
        fields={["usage", "sensor", "with"]}
        days={days}
        plan={plan}
        against={against}
        memory
        effect={effect}
      >
        <ExportButton
          reason={reason}
          report={() =>
            dayReport({
              state,
              day,
              days,
              runs,
              sensors,
              frames,
              rows,
              x,
              peak,
              pairs: compared.pairs,
              apart: compared.apart,
              fixed: compared.fixed,
              phrases,
              questions,
              seal: conclusion.seal,
              title: conclusion.title,
              support,
              box,
            })
          }
        />
      </FilterBar>
      <Opening
        title={conclusion.title}
        summary={support.map(text => (
          <p key={text}>{text}</p>
        ))}
        top={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                lastSeen = day.date;
                carryDate(() => open({ day: "" }));
              }}
            >
              <ArrowLeft aria-hidden />
              Dias
            </Button>
            <DaySteps days={days} day={day} came={came} />
            <Seal tone={conclusion.tone}>{conclusion.seal}</Seal>
            <AlsoKernel day={day} tone={conclusion.tone} />
          </>
        }
        side={<Peaks {...box} />}
      />
      {came ? (
        <AnimatedContent className="pn-page" opacity={0.35} duration={280}>
          {body}
        </AnimatedContent>
      ) : (
        <Page>{body}</Page>
      )}
    </>
  );
}
