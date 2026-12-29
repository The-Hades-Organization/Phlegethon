import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  GitCompareArrows,
  History,
  Minus,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import BorderGlow from "@/components/BorderGlow";
import ChapterRail from "@/components/ChapterRail";
import RubberSegment from "@/components/RubberSegment";
import StatusMark from "@/components/StatusMark";
import SwipeToast from "@/components/SwipeToast";
import { Button } from "@/components/ui/button";
import {
  type Comparison,
  type Day,
  DEMO,
  type PlanPhase,
  type Run,
  type RunDetail,
  type Sample,
} from "@/lib/api";
import { dayNumber, limitLines, type Range, valueRange, withUnit } from "./axes";
import { ExportButton, runReport, runsReport } from "./export";
import { type Against, FilterBar } from "./filters";
import { AIR, gpuPowerFrame, rangeOf, type Series, temperatureFrame, temperatures } from "./frames";
import { Peaks } from "./peaks";
import {
  Chart,
  ChartOrTable,
  Head,
  Legend,
  Mark,
  Missing,
  outdoorValue,
  PeakValue,
  PowerMark,
  PhaseLegend,
  Retry,
  Seal,
  Section,
  Simulated,
  Table,
  value,
  Waiting,
} from "./pieces";
import {
  conclude,
  countVerdicts,
  type Highlight,
  matching,
  peaksBox,
  periodRange,
  phaseIn,
  phaseLine,
  phasesLeft,
  NO_SAME_POWER,
  phaseSpans,
  powerMismatch,
  runBefore,
  RUNS_NOTE,
  runPhrases,
  runsIntro,
  runsPower,
  summarizeRun,
  summarizeRuns,
  wattsOf,
} from "./rules";
import { Arrive, Opening, OpenQuestions, Page, Phrases, Shine } from "./shared";
import { useNav, useRequest, useRequests } from "./state";
import {
  AIR_SOURCE,
  degrees,
  minuteOf,
  NAME,
  NB,
  phaseOf,
  plural,
  secondsText,
  type Sensor,
  sensorsOf,
  today,
  when,
} from "./text";
import { RunVersus } from "./versus";

type Shell = { days: Day[]; runs: Run[]; plan: PlanPhase[] };
const comparisonOf = (a: Run, b: Run) => `/api/compare?from=${a.id}&to=${b.id}`;
const finishedOf = (runs: Run[]) => runs.filter(run => run.status !== "running");
const dateOf = (run: Run) => run.start.slice(0, 10);

/* ---------- list ---------- */
/** The table compares only the newest ones. */
const COMPARED = 40;
export function RunTable({ runs, days, plan, action }: Shell & { action: ReactNode }) {
  const { state, open, filter } = useNav();
  const ids = plan.map(([id]) => id);
  const finished = finishedOf(runs);
  const newest = finished.at(-1);
  const reference = DEMO && newest ? dateOf(newest) : today();
  const [from, to] = periodRange(state.period, reference, finished[0] ? dateOf(finished[0]) : reference);
  const shown = finished.filter(run => dateOf(run) >= from && dateOf(run) <= to);
  const sensors = sensorsOf(state.sensor);
  const previous = (run: Run) => runBefore(finished.slice(0, finished.indexOf(run)), run);
  const read = useRequests<Comparison>(
    shown.slice(-COMPARED).flatMap(run => {
      const before = previous(run);
      return before ? [comparisonOf(before, run)] : [];
    }),
  );
  const comparisonTo = (before: Run, run: Run) => read(comparisonOf(before, run));
  if (!newest)
    return (
      <>
        <FilterBar fields={[]} days={days} plan={ids}>
          {action}
        </FilterBar>
        <Opening
          title="Ainda não há nenhum teste."
          summary={
            <p>O teste força CPU, GPU, RAM e SSD por cerca de 24 minutos e mostra se a máquina aguenta.</p>
          }
        />
      </>
    );

  const { phase } = state;
  const last = shown.at(-1);
  const title = last ? summarizeRuns(shown) : "Nenhum teste neste período.";
  const support: string[] = [];
  if (last) {
    const before = previous(last);
    const comparison = before && comparisonTo(before, last);
    let change = "";
    if (!before) change = " É o primeiro teste, então ainda não há com o que comparar.";
    else if (comparison) change = ` ${summarizeRun(last, before, comparison, sensors, phase)}`;
    support.push(`O último foi em ${when(last)}: ${conclude(last).seal.toLowerCase()}.${change}`);
  }
  let reason = null;
  if (!last) reason = title;
  else if (
    shown.slice(-COMPARED).some(run => {
      const before = previous(run);
      return before && comparisonTo(before, run) === undefined;
    })
  )
    reason = "Ainda comparando os testes. Tente de novo em instantes.";
  const charted = phase || "cpu+gpu";
  const seriesTitle = `${phaseOf(charted).name}: temperatura em cada teste`;
  const total = plural(finished.length, "teste", "testes");
  return (
    <>
      <FilterBar
        fields={["period", "phase", "sensor"]}
        days={days}
        plan={ids}
        effect={shown.length < finished.length ? `${shown.length} de ${total}` : total}
      >
        <ExportButton
          reason={reason}
          report={() =>
            runsReport({
              state,
              shown,
              sensors,
              charted,
              seriesTitle,
              from,
              to,
              previous,
              comparisonTo,
              title,
              support,
            })
          }
        />
        {action}
      </FilterBar>
      <Opening
        title={title}
        summary={
          <p>{support[0] ?? <Button onClick={() => filter({ period: "all" })}>Ver todo o período</Button>}</p>
        }
      />
      {last && (
        <Page>
          <Section title="Todos os testes" aside={<Simulated />}>
            <p className="pn-support">{runsIntro(phase, shown.some(run => run.power))}</p>
            <table className="pn-days pn-run-table">
              <thead>
                <tr>
                  <th scope="col">Teste</th>
                  <th scope="col">Duração</th>
                  {sensors.map(sensor => (
                    <th key={sensor} scope="col" data-num="">
                      {phase ? "" : "Máxima "}
                      {NAME[sensor]}, °C
                    </th>
                  ))}
                  <th scope="col" data-num="">
                    Ar de fora, °C
                  </th>
                  <th scope="col">Em relação ao anterior</th>
                  <th aria-hidden />
                </tr>
              </thead>
              <tbody>
                {shown.toReversed().map(run => {
                  const conclusion = conclude(run);
                  const before = previous(run);
                  const comparison = before && comparisonTo(before, run);
                  const changes = comparison ? matching(comparison, sensors, phase) : [];
                  const summary = phaseIn(run, phase);
                  let change = <Missing>nada para comparar</Missing>;
                  if (!before) change = <Missing>primeiro teste</Missing>;
                  else if (powerMismatch(before, run)) change = <Missing>{NO_SAME_POWER}</Missing>;
                  else if (comparison === undefined) change = <Missing>comparando…</Missing>;
                  else if (changes.length)
                    change = (
                      <span>
                        {countVerdicts(changes)}
                        <small>em relação a {when(before)}</small>
                      </span>
                    );
                  const temperature = (sensor: Sensor) => {
                    if (!phase) return <PeakValue sensor={sensor} v={run.peaks[sensor]} decimals={0} />;
                    return summary ? value(summary[sensor]) : <Missing>fase não feita</Missing>;
                  };
                  return (
                    <tr key={run.id}>
                      <th scope="row">
                        <button type="button" className="pn-open-day" onClick={() => open({ run: run.id })}>
                          {when(run)}
                        </button>
                        <Seal tone={conclusion.tone}>{conclusion.seal}</Seal>
                        <PowerMark power={run.power} />
                      </th>
                      <td data-label="Duração">{secondsText(run.duration)}</td>
                      {sensors.map(sensor => (
                        <td
                          key={sensor}
                          data-num=""
                          data-label={`${phase ? "" : "Máxima "}${NAME[sensor]}, °C`}
                        >
                          {temperature(sensor)}
                        </td>
                      ))}
                      <td data-num="" data-label="Ar de fora, °C">
                        {outdoorValue(run.weather?.temp)}
                      </td>
                      <td data-label="Mudou?" className="change">
                        {change}
                      </td>
                      <td className="arrow" aria-hidden>
                        <ChevronRight />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Section>
          <Section title={seriesTitle}>
            {!phase && (
              <p className="pn-support">
                É a fase mais longa e mais exigente. Escolha outra em Fase do teste.
              </p>
            )}
            <PhaseSeries runs={shown} phase={charted} sensors={sensors} />
            <p className="pn-note">
              {RUNS_NOTE} {runsPower(shown)} O ar de fora é {AIR_SOURCE}, não é a temperatura do quarto.
            </p>
          </Section>
        </Page>
      )}
    </>
  );
}
/** One phase in each run of the period. */
function PhaseSeries({ runs, phase, sensors }: { runs: Run[]; phase: string; sensors: Sensor[] }) {
  const series: Series[] = [AIR, ...temperatures(sensors)];
  const data = runs.map(run => {
    const summary = phaseIn(run, phase);
    let note = "fase não feita";
    if (summary) note = summary.complete ? when(run).slice(6) : "fase incompleta";
    return {
      t: dayNumber(run.start) + minuteOf(run.start) / 1440,
      cpu: summary?.cpu ?? null,
      gpu: summary?.gpu ?? null,
      ssd: summary?.ssd ?? null,
      outdoor: summary ? (run.weather?.temp ?? null) : null,
      hollow: !!summary && !summary.complete,
      note,
    };
  });
  const measured = data.filter(row => sensors.some(sensor => row[sensor] != null));
  if (!measured.length) return <p className="pn-empty">Nenhum teste do período fez esta fase.</p>;
  return (
    <ChartOrTable
      chart={
        <>
          <Legend series={series} />
          <Chart
            data={data}
            series={series}
            y={valueRange(measured.flatMap(row => [row.outdoor, ...sensors.map(sensor => row[sensor])]))}
            unit="°C"
            x={[dayNumber(runs[0].start), dayNumber(runs.at(-1)!.start) + 1]}
            axis="date"
            height={280}
            limits={limitLines(sensors)}
            label={`Temperatura no fim da fase ${phaseOf(phase).name} e ar de fora, em cada teste`}
          />
        </>
      }
      table={
        <Table
          label="Temperaturas da fase em cada teste"
          columns={["Teste", ...sensors.map(sensor => `${NAME[sensor]}, °C`), "Ar de fora, °C"]}
          rows={runs.toReversed().map(run => {
            const summary = phaseIn(run, phase);
            return [
              when(run),
              ...sensors.map(sensor => (summary ? value(summary[sensor]) : "fase não feita")),
              outdoorValue(run.weather?.temp),
            ];
          })}
        />
      }
    />
  );
}

/* ---------- result of a run ---------- */
function Curve({
  samples,
  sensors,
  only,
  highlight,
}: {
  samples: Sample[];
  sensors: Sensor[];
  /** The phase of the filter. */
  only: string;
  highlight?: Highlight;
}) {
  const spans = phaseSpans(samples);
  const zoom = spans.find(span => span.phase === only);
  const data = zoom ? samples.filter(sample => sample.t >= zoom.from && sample.t <= zoom.to) : samples;
  const x: Range = zoom ? [zoom.from, zoom.to] : [0, samples.at(-1)?.t ?? 1];
  const marked = zoom ? undefined : spans.find(span => span.phase === highlight?.phase);
  const sensor = highlight?.peak;
  const top =
    sensor && data.reduce<Sample | null>((a, b) => ((b[sensor] ?? -1) > (a?.[sensor] ?? -1) ? b : a), null);
  const temperature = temperatureFrame(sensors);
  const power = gpuPowerFrame(samples);
  return (
    <ChartOrTable
      key={highlight ? "highlighted" : "plain"}
      chart={
        <>
          <figure className="pn-frame">
            <figcaption>
              <Legend series={temperature.series} />
            </figcaption>
            <Chart
              data={data}
              series={temperature.series}
              y={rangeOf(temperature, data)}
              unit="°C"
              x={x}
              axis="test"
              limits={temperature.limits}
              phases={zoom ? [] : spans}
              height={320}
              syncId="test"
              highlights={marked && [marked]}
              peak={
                top && {
                  t: top.t,
                  v: top[sensor]!,
                  name: degrees(top[sensor]!, 0),
                  color: `var(--${sensor})`,
                }
              }
              label="Temperaturas ao longo do teste, com os limites"
            />
          </figure>
          {sensors.includes("gpu") && (
            <figure className="pn-frame" data-focus={highlight?.power || undefined}>
              <figcaption>
                <h3>{power.title}</h3>
                {power.series.length > 1 && <Legend series={power.series} />}
              </figcaption>
              <Chart
                data={data}
                series={power.series}
                y={rangeOf(power, samples)}
                unit="W"
                x={x}
                axis="test"
                limits={power.limits}
                height={180}
                syncId="test"
                label="Consumo da GPU em watts ao longo do teste"
              />
            </figure>
          )}
          {!zoom && <PhaseLegend phases={spans} />}
        </>
      }
      table={
        <>
          <Table
            tall
            label="Tabela de leituras"
            columns={["Hora", "Fase", ...sensors.map(sensor => `${NAME[sensor]}, °C`), "GPU, W", "CPU, W"]}
            texts={[0, 1]}
            rows={data
              .filter((_, i) => i % 10 === 0)
              .map(sample => [
                sample.time.slice(11),
                phaseOf(sample.phase).name,
                ...sensors.map(sensor => value(sample[sensor], 0)),
                value(sample.gpuW),
                value(sample.apuW),
              ])}
          />
          <p className="pn-note">Mostra uma leitura a cada dez.</p>
        </>
      }
    />
  );
}
function Situation({ run, phase }: { run: Run; phase: string }) {
  const summary = phaseIn(run, phase);
  const skipped = run.skipped.find(p => p.phase === phase);
  if (!summary)
    return (
      <span className="pn-ic pn-missing">
        <Minus aria-hidden />
        {skipped ? "Pulada" : "Não feita"}
        {skipped && <small>{skipped.reason}</small>}
      </span>
    );
  return (
    <span className="pn-ic">
      <StatusMark status={summary.complete ? "done" : "failed"} size={20} draw />
      {summary.complete ? "Completa" : "Parou aqui"} <small>{plural(summary.n, "leitura", "leituras")}</small>
    </span>
  );
}
export function RunResult({ runs, days, plan, run }: Shell & { run: Run }) {
  const { state, open } = useNav();
  const finished = finishedOf(runs);
  const sensors = sensorsOf(state.sensor);
  const earlier = finished.filter(other => other.id < run.id);
  const base = earlier.find(other => other.id === state.withRun) ?? runBefore(earlier, run);
  const conclusion = conclude(run);
  const [selected, select] = useState("");
  const detail = useRequest<RunDetail>(`/api/run?id=${run.id}`);
  const compared = useRequest<Comparison>(base && comparisonOf(base, run));
  const comparison = compared.data ?? null;
  const samples = detail.data?.samples ?? null;
  const { result, open: questions } = runPhrases(run, base, comparison, samples, finished);
  const highlight = result.find(phrase => phrase.id === selected)?.highlight;
  const against: Against | undefined = earlier.length
    ? {
        fallback: "Teste anterior",
        items: earlier
          .toReversed()
          .map(other => ({ value: other.id, name: when(other), extra: conclude(other).seal })),
      }
    : undefined;
  const { phase } = state;
  const phases = plan.filter(([id]) => !phase || id === phase);
  const { title } = conclusion;
  const support = [
    compared.error ? "Não deu para comparar agora." : summarizeRun(run, base, comparison, sensors, phase),
  ];
  const box = peaksBox("Máximas do teste", sensors, { ...run.peaks, ...wattsOf(run.gpuPower) });
  let reason = null;
  if (!samples)
    reason = detail.error
      ? "Não deu para carregar as leituras deste teste."
      : "Ainda carregando as leituras deste teste.";
  else if (base && !comparison && !compared.error) reason = "Ainda comparando os testes.";
  let curve;
  if (!samples)
    curve = detail.error ? (
      <Retry onClick={detail.retry}>Não deu para carregar as leituras deste teste. </Retry>
    ) : (
      <Waiting text="Carregando as leituras…" height={22} />
    );
  else if (phase && !samples.some(sample => sample.phase === phase))
    curve = <p className="pn-empty">Este teste não fez a fase {phaseOf(phase).name}.</p>;
  else curve = <Curve samples={samples} sensors={sensors} only={phase} highlight={highlight} />;
  return (
    <>
      <FilterBar
        fields={["phase", "sensor", "withRun"]}
        days={days}
        plan={plan.map(([id]) => id)}
        against={against}
      >
        <ExportButton
          reason={reason}
          report={() =>
            runReport({
              state,
              run,
              base,
              comparison,
              samples: samples!,
              phases,
              sensors,
              result,
              questions,
              title,
              support,
              box,
            })
          }
        />
      </FilterBar>
      <Opening
        title={title}
        summary={<p>{support[0]}</p>}
        top={
          <>
            <Button variant="ghost" onClick={() => open({ run: "" })}>
              <ArrowLeft aria-hidden />
              Testes
            </Button>
            <b>{when(run)}</b>
            <Seal tone={conclusion.tone}>{conclusion.seal}</Seal>
            <PowerMark power={run.power} />
            <Button variant="outline" onClick={() => open({ replay: "1" })}>
              <History aria-hidden />
              Rever o teste
            </Button>
          </>
        }
        side={<Peaks {...box} />}
      />
      <Page>
        <div className="pn-two">
          <div className="pn-left">
            <section>
              <Head title="Resultado do teste" />
              <Phrases enters items={result} sel={selected} pick={select} />
            </section>
            <section className="pn-phase-table">
              <Head title="Fases do teste" />
              <Table
                label="Fases do teste"
                columns={["Fase", "Previsto", "Situação", ...sensors.map(sensor => `${NAME[sensor]}, °C`)]}
                texts={[0, 2]}
                rows={phases.map(([id, seconds]) => {
                  const summary = phaseIn(run, id);
                  return [
                    phaseOf(id).name,
                    secondsText(seconds),
                    <Situation run={run} phase={id} />,
                    ...sensors.map(sensor => (summary ? value(summary[sensor]) : "–")),
                  ];
                })}
              />
              <p className="pn-note">Temperaturas no fim da fase: média das últimas 20 leituras.</p>
            </section>
          </div>
          <BorderGlow as="section" className="pn-card pn-right" id="pn-curve" sweep={run.id}>
            <Head title={phase ? `${phaseOf(phase).name}, a cada segundo` : "Do início ao fim"} />
            {curve}
          </BorderGlow>
        </div>
        {base && (
          <Section
            title="O que mudou"
            aside={
              <Button
                variant="outline"
                onClick={() =>
                  open({ view: "compare", mode: "test", toRun: run.id, withRun: base.id, run: "" })
                }
              >
                <GitCompareArrows aria-hidden />
                Abrir comparação
              </Button>
            }
          >
            {comparison && (
              <RunVersus a={base} b={run} comparison={comparison} sensors={sensors} only={phase} />
            )}
            {!comparison && compared.error && (
              <Retry onClick={compared.retry}>Não deu para comparar agora. </Retry>
            )}
            {!comparison && !compared.error && <Waiting text="Comparando os testes…" />}
          </Section>
        )}
        <OpenQuestions items={questions} />
      </Page>
    </>
  );
}

/* ---------- running test and replay: the same screen ---------- */
export function Progressing({
  samples,
  run,
  plan,
  sensors,
  ended,
  live,
}: {
  samples: Sample[];
  run: Run;
  plan: PlanPhase[];
  sensors: Sensor[];
  ended?: boolean;
  live?: boolean;
}) {
  const spans = useMemo(() => phaseSpans(samples), [samples]);
  const data = useMemo(() => samples.filter((_, i) => i % 4 === 0 || i === samples.length - 1), [samples]);
  const last = samples.at(-1);
  const seconds = last?.t ?? 0;
  const finished = ended ? spans : spans.slice(0, -1);
  const current = ended ? undefined : spans.at(-1);
  const [alreadyDone] = useState(() => new Set(finished.map(span => span.phase)));
  const remaining = plan.filter(([id]) => !spans.some(span => span.phase === id));
  const planned = plan.find(([id]) => id === current?.phase)?.[1] ?? 0;
  const elapsed = seconds - (current?.from ?? 0);
  const progress = elapsed / Math.max(1, planned);
  const percent = Math.min(100, progress * 100);
  const x: Range = [
    0,
    Math.max(
      plan.reduce((sum, [, s]) => sum + s, 0),
      seconds,
    ),
  ];
  const temperature = temperatureFrame(sensors);
  const power = gpuPowerFrame(samples);
  const readings: [string, number | null | undefined, string][] = [
    ["Uso da GPU", last?.gpuUse, "%"],
    ["Consumo da GPU", last?.gpuW, "W"],
    ["Consumo da CPU", last?.apuW, "W"],
    ["Consumo total (na fonte)", null, "W"],
  ];
  return (
    <div className="pn-two">
      <section>
        <Head title="Fases do teste" />
        <ol className="pn-phrases">
          {finished.map(({ phase }) => {
            const line = phaseLine(run, phase);
            return (
              <li key={phase}>
                <Arrive className="pn-phrase" still={alreadyDone.has(phase)}>
                  <Mark tone={line.tone} />
                  <span>
                    <span className="pn-text">{line.text}</span>
                    <span className="pn-support">{line.support}</span>
                  </span>
                </Arrive>
              </li>
            );
          })}
          {current && (
            <BorderGlow as="li" key={current.phase} className="pn-phase-now" running={live}>
              <div className="pn-phrase">
                <StatusMark status="running" progress={progress} />
                <span>
                  <span className="pn-text">
                    {live ? <Shine>{phaseOf(current.phase).name}</Shine> : phaseOf(current.phase).name}
                  </span>
                  <span
                    className="pn-progress"
                    role="progressbar"
                    aria-label="Andamento da fase"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                    aria-valuetext={`${Math.round(percent)}%`}
                  >
                    <i style={{ width: `${percent}%` }} />
                  </span>
                  <span className="pn-support">
                    {secondsText(elapsed)} de {secondsText(planned)}. O resumo aparece quando a fase terminar.
                  </span>
                </span>
              </div>
            </BorderGlow>
          )}
          {remaining.map(([id, s]) => (
            <li key={id} className="pn-phase-left">
              <div className="pn-phrase">
                <StatusMark status="pending" />
                <span>
                  {phaseOf(id).name}
                  {NB}
                  <small>{secondsText(s)}</small>
                </span>
              </div>
            </li>
          ))}
        </ol>
      </section>
      <section className="pn-card pn-right">
        <div className="pn-head">
          <h2>Temperaturas até {secondsText(seconds)}</h2>
          <Simulated />
        </div>
        <Legend series={temperature.series} />
        <Chart
          data={data}
          series={temperature.series}
          y={rangeOf(temperature, data)}
          unit="°C"
          x={x}
          axis="test"
          limits={temperature.limits}
          phases={spans}
          height={310}
          label="Temperaturas lidas até agora, com os limites"
        />
        {sensors.includes("gpu") && (
          <figure className="pn-frame">
            <figcaption>
              <h3>{power.title}</h3>
              {power.series.length > 1 && <Legend series={power.series} />}
            </figcaption>
            <Chart
              data={data}
              series={power.series}
              y={rangeOf(power, data)}
              unit="W"
              x={x}
              axis="test"
              limits={power.limits}
              height={180}
              label="Consumo da GPU até agora, em watts"
            />
          </figure>
        )}
        <PhaseLegend phases={spans} />
        <dl className="pn-values">
          {readings.map(([name, v, unit]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{v == null ? <Missing /> : withUnit(v, unit, 0)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
export function Replay({ run, plan, days }: Shell & { run: Run }) {
  const { state, open } = useNav();
  const { data: detail, error } = useRequest<RunDetail>(`/api/run?id=${run.id}`);
  const sensors = sensorsOf(state.sensor);
  const end = detail?.samples.at(-1)?.t ?? 0;
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(30);
  const lastTick = useRef(0);
  const ended = end > 0 && t >= end;
  useEffect(() => {
    if (!playing || !end) return;
    lastTick.current = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const seconds = Math.min(1.5, (now - lastTick.current) / 1000);
      lastTick.current = now;
      if (!document.hidden) setT(x => Math.min(end, x + seconds * speed));
    }, 500);
    return () => clearInterval(timer);
  }, [playing, speed, end]);
  const chapters = useMemo(
    () =>
      phaseSpans(detail?.samples ?? []).map(span => ({ title: phaseOf(span.phase).name, start: span.from })),
    [detail],
  );
  const samples = useMemo(() => detail?.samples.filter(sample => sample.t <= t) ?? [], [detail, t]);
  const last = samples.at(-1);
  let title = "Esperando a primeira leitura.";
  if (error) title = "Não deu para carregar este teste.";
  else if (ended) title = "A reprodução terminou.";
  else if (last) title = `Reprodução: ${phaseOf(last.phase).name}. ${phasesLeft(plan, samples)}`;
  let [I, action] = [Play, "Continuar"];
  if (ended) [I, action] = [RotateCcw, "Repetir"];
  else if (playing) [I, action] = [Pause, "Pausar"];
  return (
    <>
      <FilterBar fields={["sensor"]} days={days} plan={[]} />
      <Opening
        noBackground
        top={
          <>
            <Button variant="ghost" onClick={() => open({ replay: "" })}>
              <ArrowLeft aria-hidden />
              Resultado
            </Button>
            <span className="pn-seal-replay">
              <History aria-hidden />
              Reprodução
            </span>
          </>
        }
        title={title}
        summary={
          <>
            <p>
              Teste de {when(run)}, {speed === 1 ? "em velocidade real" : `${speed} vezes mais rápido`}. Não
              está acontecendo agora.
            </p>
            <div className="pn-controls">
              <Button
                onClick={() => {
                  if (ended) setT(0);
                  setPlaying(ended || !playing);
                }}
              >
                <I aria-hidden />
                {action}
              </Button>
              <RubberSegment
                aria-label="Velocidade da reprodução"
                value={String(speed)}
                onChange={v => setSpeed(Number(v))}
                items={[1, 10, 30, 60].map(v => ({
                  value: String(v),
                  label: (
                    <>
                      <span aria-hidden>{v}×</span>
                      <span className="sr-only">
                        {v === 1 ? "Velocidade real" : `${v} vezes mais rápido`}
                      </span>
                    </>
                  ),
                }))}
              />
              {!ended && (
                <Button variant="ghost" onClick={() => setT(0)}>
                  <RotateCcw aria-hidden />
                  Recomeçar
                </Button>
              )}
            </div>
          </>
        }
        side={<Peaks {...peaksBox("Leitura neste ponto", sensors, last, true)} />}
      />
      <Page>
        {chapters.length > 0 && (
          <ChapterRail
            ariaLabel="Ponto da reprodução"
            chapters={chapters}
            duration={end}
            value={t}
            onChange={setT}
            format={secondsText}
            glide={playing && !ended ? 500 : 0}
          />
        )}
        {last ? (
          <Progressing samples={samples} run={run} plan={plan} sensors={sensors} ended={ended} />
        ) : (
          <Waiting text="Carregando as leituras…" />
        )}
      </Page>
    </>
  );
}

/** Tells the end of a test on any tab. Stays until the person opens the result or dismisses it. */
export function EndNotice({ run, open }: { run: Run | null; open: (id: string) => void }) {
  const [seen, setSeen] = useState("");
  const shown = run && seen !== run.id ? run : null;
  const conclusion = shown && conclude(shown);
  return (
    <>
      <span className="sr-only" role="status">
        {conclusion ? `O teste terminou: ${conclusion.seal.toLowerCase()}.` : ""}
      </span>
      {shown && conclusion && (
        <SwipeToast
          key={shown.id}
          icon={<Mark tone={conclusion.tone} />}
          title="O teste terminou"
          description={`${conclusion.seal}. ${when(shown)}, ${secondsText(shown.duration)}.`}
          actionLabel="Ver resultado"
          closeLabel="Dispensar aviso"
          onAction={() => {
            setSeen(shown.id);
            open(shown.id);
          }}
          onClose={() => setSeen(shown.id)}
        />
      )}
    </>
  );
}
