import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef } from "react";
import { ArrowRight, CalendarDays, FlaskConical, Layers } from "lucide-react";
import AnimatedList from "@/components/AnimatedList";
import type { Option } from "@/components/GlideSelect";
import RubberSegment from "@/components/RubberSegment";
import { Button } from "@/components/ui/button";
import { type Comparison, type Day, type DayChange, DEMO, type Run, type RunDetail } from "@/lib/api";
import { dayNumber, limitLines, valueRange } from "./axes";
import { compareDaysReport, compareRunsReport, ExportButton } from "./export";
import { Field, FilterBar } from "./filters";
import { type ChartRow, overlaySeries } from "./frames";
import { Chart, ChartOrTable, Legend, Retry, Seal, Section, Table, value, Waiting } from "./pieces";
import {
  averages,
  changesPhrase,
  conclude,
  countVerdicts,
  dayBlocks,
  isGame,
  makePair,
  matching,
  periodRange,
  previousWith,
  summarizeRun,
  usageOf,
  usagesOf,
  where,
} from "./rules";
import { Opening, Page, UsageSeries } from "./shared";
import { type Mode, useNav, useRequest } from "./state";
import {
  appName,
  ddmm,
  list,
  minutesText,
  NAME,
  phaseOf,
  plural,
  secondsText,
  type Sensor,
  SENSORS,
  sensorsOf,
  shortDay,
  today,
  usageName,
  when,
} from "./text";
import { RunVersus, UsageVersus } from "./versus";

type Shell = { days: Day[]; runs: Run[]; plan: string[] };
/** While the new comparison loads, the last complete one stays, with its own dates: the same cards change in place. */
function useLast<T>(v: T | null) {
  const last = useRef<T | null>(null);
  useEffect(() => {
    if (v) last.current = v;
  });
  return v ?? last.current;
}
const Sides = ({
  before,
  after,
}: Record<"before" | "after", { value: string; items: Option[]; change: (v: string) => void }>) => {
  const field = (label: string, { value, items, change }: typeof before) => (
    <Field
      label={label}
      value={value}
      text={items.find(o => o.value === value)?.name ?? ""}
      groups={[{ items }]}
      change={change}
    />
  );
  return (
    <div className="pn-pick-sides">
      {field("Antes", before)}
      <ArrowRight aria-hidden />
      {field("Depois", after)}
    </div>
  );
};
/** The opening of the three modes, with the choice between them. */
function CompareOpening({ mode, ...props }: { mode: string } & ComponentProps<typeof Opening>) {
  const { open } = useNav();
  return (
    <Opening
      low
      {...props}
      top={
        <RubberSegment
          aria-label="O que comparar"
          className="pn-modes"
          value={mode}
          onChange={mode => open({ mode })}
          items={[
            { value: "day", label: "Dia com dia", icon: <CalendarDays aria-hidden /> },
            { value: "usage", label: "Mesmo uso", icon: <Layers aria-hidden /> },
            { value: "test", label: "Teste com teste", icon: <FlaskConical aria-hidden /> },
          ]}
        />
      }
    />
  );
}
const Summary = ({
  support,
  waiting,
  children,
}: {
  support: string[];
  waiting: string | false;
  children: ReactNode;
}) => (
  <>
    {support.map(text => (
      <p key={text}>{text}</p>
    ))}
    {waiting && (
      <span className="sr-only" role="status">
        {waiting}
      </span>
    )}
    {children}
  </>
);
const Empty = ({ mode, title, text }: { mode: string; title: string; text: string }) => (
  <CompareOpening
    mode={mode}
    title={title}
    summary={
      <>
        <p>{text}</p>
        {!DEMO && (
          <p>
            <a href={`?demo=1&view=compare${mode === "day" ? "" : `&mode=${mode}`}`}>
              Ver exemplo com dados simulados
            </a>
          </p>
        )}
      </>
    }
  />
);

export function Compare(shell: Shell) {
  const { state } = useNav();
  return state.mode === "test" ? <Tests {...shell} /> : <Days {...shell} mode={state.mode as Mode} />;
}

const COMPARING_DAYS = "Comparando os dois dias…";
function Days({ days, plan, mode }: Shell & { mode: Mode }) {
  const { state, filter } = useNav();
  const [from, to] = periodRange(state.period, DEMO ? days.at(-1)!.date : today(), days[0].date);
  const sensors = sensorsOf(state.sensor);
  const wantsUsage = mode === "usage";
  const inPeriod = days.filter(day => day.date >= from && day.date <= to);
  const measured = (usage: string) => inPeriod.filter(day => averages(day, usage)).length;
  const commonest = () =>
    [...usagesOf(inPeriod).map(u => u.app), "idle"]
      .sort((a, b) => Number(isGame(days, b)) - Number(isGame(days, a)) || measured(b) - measured(a))
      .find(usage => measured(usage) > 1) ?? "idle";
  const wanted = state.usage || (wantsUsage ? commonest() : "");
  // days picked on another screen still count outside the period
  const choices = days.filter(
    day =>
      (inPeriod.includes(day) || day.date === state.to || day.date === state.with) &&
      (!wantsUsage || averages(day, wanted)),
  );
  const after =
    choices.find((day, i) => i > 0 && day.date === state.to) ?? (choices.length > 1 ? choices.at(-1)! : null);
  const beforeOf = (day: Day) => {
    const chosen = choices.find(d => d.date === state.with && d.date < day.date);
    if (chosen) return chosen;
    const same = wanted && averages(day, wanted) ? previousWith(days, day, wanted) : null;
    return same && choices.includes(same) ? same : choices.findLast(d => d.date < day.date)!;
  };
  const before = after && beforeOf(after);
  const request = useRequest<DayChange[]>(
    before && after ? `/api/compare-days?from=${before.date}&to=${after.date}` : null,
  );
  const last = useLast(
    request.data && before && after
      ? { a: before, b: after, usage: wanted, byUsage: wantsUsage, changes: request.data }
      : null,
  );
  const bar = (button: ReactNode) => (
    <FilterBar
      fields={["period", "usage", "sensor"]}
      days={days}
      plan={plan}
      autoUsage={wantsUsage ? wanted : undefined}
      effect={
        wantsUsage
          ? plural(choices.length, "dia com este uso", "dias com este uso")
          : plural(choices.length, "dia para escolher", "dias para escolher")
      }
    >
      {button}
    </FilterBar>
  );
  if (!before || !after)
    return (
      <>
        {bar(<ExportButton reason="Ainda não há dois dias para comparar." />)}
        <Empty
          mode={mode}
          title={
            wantsUsage
              ? `Ainda não há dois dias ${wanted === "idle" ? "em repouso" : `com ${usageName(wanted)}`} para comparar.`
              : "Ainda não há dois dias para comparar."
          }
          text={
            wantsUsage
              ? "Cada dia precisa de pelo menos 5 minutos medidos do mesmo uso."
              : `A comparação aparece quando houver outro dia medido${inPeriod.length < days.length ? " no período. Tente um período maior" : ""}.`
          }
        />
      </>
    );

  // from here on, what is on the screen: the last complete comparison
  const { a, b, usage, byUsage, changes } = (!request.error && last) || {
    a: before,
    b: after,
    usage: wanted,
    byUsage: wantsUsage,
    changes: null,
  };
  const waiting = !request.data && !request.error && !!changes;
  const shows = (change: DayChange) => sensors.includes(change.sensor);
  const blocks = changes && dayBlocks(changes).filter(block => !usage || block.usage === usage);
  const items = blocks?.flatMap(block => block.items.filter(shows)) ?? [];
  const changed = blocks?.filter(block => block.items.some(i => shows(i) && i.verdict !== "same")) ?? [];
  const phraseOf = (block: NonNullable<typeof blocks>[number]) =>
    changesPhrase(where(block.usage, isGame(days, block.usage)), block.items.filter(shows));
  const repeated = usage ? [usage] : ["idle", ...b.usages.map(u => u.app)];
  const apart = repeated.some(usage => averages(a, usage) && averages(b, usage) && !makePair(a, b, usage));
  const dates = `De ${ddmm(a.date)} para ${ddmm(b.date)}`;
  const titleOf = () => {
    if (request.error) return "Não deu para comparar estes dias.";
    if (!blocks) return undefined;
    if (!blocks.length && apart)
      return "Estes dois dias não têm nenhum uso em comum com a mesma fonte de energia por pelo menos 5 minutos.";
    if (!blocks.length) return "Estes dois dias não têm uso em comum com pelo menos 5 minutos medidos.";
    if (!items.length) return "Falta a leitura deste sensor em um dos dois dias.";
    if (changed.length) return phraseOf(changed[0]);
    return byUsage
      ? phraseOf(blocks.find(block => block.items.some(shows))!)
      : `${dates}, nenhum uso repetido teve mudança clara.`;
  };
  const title = titleOf();
  // the same texts go to the screen and to the report
  const support: string[] = [];
  if (items.length) {
    const others = byUsage ? [] : changed.slice(1, 3).map(phraseOf);
    const total = `${dates}, em ${plural(items.length, "comparação", "comparações")}: ${countVerdicts(items)}.`;
    support.push([...others, total].join(" "));
  }
  const unpaired: [string, string][] = [];
  if (!usage && changes) {
    const compared = new Set(changes.map(usageOf));
    const alone = (day: Day) => day.usages.filter(u => !compared.has(u.app));
    const has = (day: Day, app: string) => day.usages.some(u => u.app === app);
    const names = (apps: { app: string }[]) => list(apps.slice(0, 6).map(u => usageName(u.app)));
    for (const [day, other] of [
      [a, b],
      [b, a],
    ]) {
      const only = alone(day).filter(u => !has(other, u.app));
      const more = only.length > 6 ? ` e mais ${only.length - 6}` : "";
      if (only.length) unpaired.push([`Só em ${ddmm(day.date)}`, names(only) + more]);
    }
    const both = alone(b).filter(u => has(a, u.app));
    const enough = (u: { app: string }) => !!averages(a, u.app) && !!averages(b, u.app);
    const otherSource: { app: string }[] = both.filter(u => enough(u) && !makePair(a, b, u.app));
    const few = both.filter(u => !otherSource.includes(u));
    if (few.length) unpaired.push(["Menos de 5 minutos medidos em um dos dias", names(few)]);
    if (averages(a, "idle") && averages(b, "idle") && !makePair(a, b, "idle"))
      otherSource.unshift({ app: "idle" });
    if (otherSource.length)
      unpaired.push(["Sem a mesma fonte de energia nos dois dias", names(otherSource)]);
  }
  let reason = null;
  if (request.error) reason = title;
  else if (!blocks || waiting) reason = "Ainda comparando os dois dias.";
  else if (!items.length) reason = title;

  const options = (own: Day[]) =>
    own
      .toReversed()
      .map(day => ({
        value: day.date,
        name: shortDay(day.date),
        extra: minutesText(wantsUsage ? averages(day, wanted)!.minutes : day.onMinutes),
      }));
  const blocksTitle = byUsage ? "Antes e depois" : `${ddmm(a.date)} e ${ddmm(b.date)}, uso por uso`;
  const marks = [
    { t: dayNumber(a.date), name: "Antes" },
    { t: dayNumber(b.date), name: "Depois" },
  ];
  const seriesTitle = `${where(usage, isGame(days, usage))}, em cada dia`;
  const first = from < days[0].date ? days[0].date : from;
  const range = { from: first < a.date ? first : a.date, to: to > b.date ? to : b.date };
  return (
    <>
      {bar(
        <ExportButton
          reason={reason}
          report={() =>
            compareDaysReport({
              state,
              byUsage,
              a,
              b,
              usage,
              blocks: blocks!,
              blocksTitle,
              days,
              sensors,
              period: [first, to],
              series: { ...range, title: seriesTitle, marks },
              unpaired: unpaired.map(line => line.join(": ")),
              title: title!,
              support,
            })
          }
        />,
      )}
      <CompareOpening
        mode={mode}
        waiting={COMPARING_DAYS}
        title={title}
        summary={
          <Summary support={support} waiting={waiting && COMPARING_DAYS}>
            <Sides
              before={{
                value: before.date,
                items: options(choices.filter(day => day.date < after.date)),
                change: v => filter({ with: v, to: after.date }),
              }}
              after={{
                value: after.date,
                items: options(choices.slice(1)),
                change: v => filter({ to: v, with: before.date < v ? before.date : "" }),
              }}
            />
          </Summary>
        }
      />
      <Page aria-busy={waiting}>
        {request.error && <Retry onClick={request.retry} />}
        <Section title={blocksTitle}>
          <p className="pn-support">
            Compara só o que se repetiu nos dois dias, com pelo menos 5 minutos em cada um
            {a.power || b.power ? " e com a mesma fonte de energia" : ""}.
          </p>
          {blocks && (
            <AnimatedList className="pn-usage-blocks">
              {blocks.map((block, n) => (
                <UsageVersus
                  key={block.usage}
                  legend={!n}
                  usage={block.usage}
                  items={block.items}
                  a={a}
                  b={b}
                  sensors={sensors}
                  game={isGame(days, block.usage)}
                />
              ))}
            </AnimatedList>
          )}
          {!blocks && !request.error && <Waiting text={COMPARING_DAYS} />}
          <p className="pn-note">
            O ar de fora é uma estimativa para as horas de cada uso, não a temperatura do quarto. O mesmo jogo
            ou app pode exigir mais em um dia que no outro.
          </p>
        </Section>
        {byUsage && (
          <Section title={seriesTitle}>
            <p className="pn-support">Clique em um dia para usá-lo na comparação.</p>
            <UsageSeries
              days={days}
              {...range}
              usage={usage}
              game={isGame(days, usage)}
              sensors={sensors}
              marks={marks}
              onPick={date => {
                if (!choices.some(day => day.date === date) || date === a.date || date === b.date) return;
                filter(date > b.date ? { to: date, with: a.date } : { with: date, to: b.date });
              }}
            />
          </Section>
        )}
        {unpaired.length > 0 && (
          <Section title="Sem par, fora da comparação">
            <ul className="pn-unpaired">
              {unpaired.map(([what, apps]) => (
                <li key={what}>
                  <b>{what}</b> {apps}
                </li>
              ))}
            </ul>
          </Section>
        )}
      </Page>
    </>
  );
}

const COMPARING_RUNS = "Comparando os testes…";
function Tests({ runs, days, plan }: Shell) {
  const { state, filter, open } = useNav();
  const finished = runs.filter(run => run.status !== "running");
  const sensors = sensorsOf(state.sensor);
  const after =
    finished.find((run, i) => i > 0 && run.id === state.toRun) ??
    (finished.length > 1 ? finished.at(-1)! : null);
  const before =
    after &&
    (finished.find(run => run.id === state.withRun && run.id < after.id) ??
      finished.findLast(run => run.id < after.id)!);
  const request = useRequest<Comparison>(
    before && after ? `/api/compare?from=${before.id}&to=${after.id}` : null,
  );
  const last = useLast(
    request.data && before && after ? { a: before, b: after, comparison: request.data } : null,
  );
  const shown = request.error ? null : last;
  const comparison = shown?.comparison;
  const a = shown?.a ?? before;
  const b = shown?.b ?? after;
  const common = plan.filter(id => comparison?.phases.some(p => p.phase === id));
  const phase = [state.phase, "cpu+gpu"].find(id => common.includes(id)) ?? common.at(0);
  const overlay = useOverlay(phase ? a : null, phase ? b : null, phase ?? "");
  const bar = (button: ReactNode) => (
    <FilterBar
      fields={["phase", "sensor"]}
      days={days}
      plan={plan}
      effect={plural(finished.length, "teste para escolher", "testes para escolher")}
    >
      {button}
    </FilterBar>
  );
  if (!before || !after || !a || !b)
    return (
      <>
        {bar(<ExportButton reason="Ainda não há dois testes para comparar." />)}
        <Empty
          mode="test"
          title="Ainda não há dois testes para comparar."
          text="A comparação aparece quando houver outro teste."
        />
      </>
    );
  const waiting = !request.data && !!shown;
  const changes = comparison ? matching(comparison, sensors, state.phase) : [];
  let title;
  if (request.error) title = "Não deu para comparar agora.";
  else if (comparison) title = summarizeRun(b, a, comparison, sensors, state.phase).split(/(?<=\.) Em /)[0];
  const support = changes.length
    ? [`Em ${plural(changes.length, "comparação", "comparações")}, ${countVerdicts(changes)}.`]
    : [];
  let reason = null;
  if (request.error) reason = title;
  else if (!comparison || waiting) reason = "Ainda comparando os testes.";
  else if (phase && !overlay.rows && !overlay.error) reason = "Ainda carregando as leituras.";
  const options = (own: Run[]) =>
    own.toReversed().map(run => ({ value: run.id, name: when(run), extra: conclude(run).seal }));
  return (
    <>
      {bar(
        <ExportButton
          reason={reason}
          report={() =>
            compareRunsReport({
              state,
              a,
              b,
              comparison: comparison!,
              sensors,
              overlay: phase && overlay.rows ? { phase, rows: overlay.rows } : null,
              title: title!,
              support,
            })
          }
        />,
      )}
      <CompareOpening
        mode="test"
        waiting={COMPARING_RUNS}
        title={title}
        summary={
          <Summary support={support} waiting={waiting && COMPARING_RUNS}>
            <Sides
              before={{
                value: before.id,
                items: options(finished.filter(run => run.id < after.id)),
                change: v => filter({ withRun: v, toRun: after.id }),
              }}
              after={{
                value: after.id,
                items: options(finished.slice(1)),
                change: v => filter({ toRun: v, withRun: before.id < v ? before.id : "" }),
              }}
            />
            <span className="pn-top">
              {[before, after].map(run => (
                <Button
                  key={run.id}
                  variant="ghost"
                  size="sm"
                  onClick={() => open({ view: "tests", run: run.id })}
                >
                  <Seal tone={conclude(run).tone}>{conclude(run).seal}</Seal>Ver teste de {when(run)}
                </Button>
              ))}
            </span>
          </Summary>
        }
      />
      <Page aria-busy={waiting}>
        {!comparison && !request.error && <Waiting text={COMPARING_RUNS} />}
        {comparison && (
          <section className="pn-section">
            <RunVersus a={a} b={b} comparison={comparison} sensors={sensors} only={state.phase} />
          </section>
        )}
        {comparison && phase && (
          <Section title={`${phaseOf(phase).name}, segundo a segundo`}>
            <p className="pn-support">
              {state.phase === phase ? "Os dois testes na mesma fase." : "Escolha outra em Fase do teste."}
            </p>
            <Overlay a={a} b={b} phase={phase} sensors={sensors} {...overlay} />
          </Section>
        )}
      </Page>
    </>
  );
}

/** The readings of one phase of both runs on the same clock: `before_cpu`, `after_cpu`... */
function useOverlay(a: Run | null, b: Run | null, phase: string) {
  const before = useRequest<RunDetail>(a && `/api/run?id=${a.id}`);
  const after = useRequest<RunDetail>(b && `/api/run?id=${b.id}`);
  const rows = useMemo(() => {
    if (!before.data || !after.data) return null;
    const bySecond = new Map<number, ChartRow>();
    const keys: string[] = [];
    for (const [side, { samples }] of Object.entries({ before: before.data, after: after.data })) {
      keys.push(...SENSORS.map(sensor => `${side}_${sensor}`));
      const own = samples.filter(sample => sample.phase === phase);
      for (const sample of own) {
        const t = Math.round(sample.t - own[0].t);
        const row = bySecond.get(t) ?? { t };
        for (const sensor of SENSORS) if (sample[sensor] != null) row[`${side}_${sensor}`] = sample[sensor];
        bySecond.set(t, row);
      }
    }
    // a second without a reading in one of them repeats the last one, for 3 s at most, or the line would turn into dots
    const sorted = [...bySecond.values()].sort((x, y) => x.t - y.t);
    for (const key of keys) {
      let last: ChartRow | undefined;
      for (const row of sorted) {
        if (row[key] != null) last = row;
        else if (last && row.t - last.t <= 3) row[key] = last[key];
      }
    }
    return sorted;
  }, [before.data, after.data, phase]);
  return { rows, error: !!(before.error || after.error) };
}
function Overlay({
  a,
  b,
  phase,
  sensors,
  rows,
  error,
}: { a: Run; b: Run; phase: string; sensors: Sensor[] } & ReturnType<typeof useOverlay>) {
  if (error) return <p className="pn-empty">Não deu para carregar as leituras destes testes.</p>;
  if (!rows) return <Waiting text="Carregando as leituras…" />;
  const keys = sensors.flatMap(sensor => [`before_${sensor}`, `after_${sensor}`]);
  const read = (row: ChartRow, key: string) => row[key] as number | undefined;
  const y = valueRange(rows.flatMap(row => keys.map(key => read(row, key))));
  const every = rows.length < 200 ? 5 : 10;
  return (
    <ChartOrTable
      chart={
        <div className="pn-multiples">
          {sensors.map(sensor => {
            const series = overlaySeries(sensor, a, b);
            return (
              <figure key={sensor} className="pn-frame">
                <figcaption>
                  <h3>{NAME[sensor]}</h3>
                  <Legend series={series} />
                </figcaption>
                <Chart
                  data={rows}
                  series={series}
                  y={y}
                  unit="°C"
                  x={[0, Math.max(1, rows.at(-1)?.t ?? 1)]}
                  axis="test"
                  height={210}
                  limits={limitLines([sensor])}
                  syncId="phase"
                  label={`${NAME[sensor]} na fase ${phaseOf(phase).name}, a cada segundo, nos dois testes`}
                />
              </figure>
            );
          })}
        </div>
      }
      table={
        <>
          <Table
            tall
            label="Tabela de leituras"
            columns={[
              "Tempo",
              ...sensors.flatMap(sensor => [`${NAME[sensor]} antes, °C`, `${NAME[sensor]} depois, °C`]),
            ]}
            rows={rows
              .filter((_, i) => i % every === 0)
              .map(row => [secondsText(row.t), ...keys.map(key => value(read(row, key), 0))])}
          />
          <p className="pn-note">Mostra uma leitura a cada {every}.</p>
        </>
      }
    />
  );
}
