// The only comparison of the panel: day with day, usage with usage, test with test. Before on the left, after on the right.
import { type ReactNode, useState } from "react";
import { ArrowRight, ChevronDown, FlaskConical } from "lucide-react";
import AnimatedList from "@/components/AnimatedList";
import BorderGlow from "@/components/BorderGlow";
import CountUp from "@/components/CountUp";
import { Button } from "@/components/ui/button";
import type { Change, Comparison, Day, DayChange, Run } from "@/lib/api";
import { Hint, OutdoorAir, PowerMark, SensorName, Simulated, UsageName, VerdictTag } from "./pieces";
import {
  byChange,
  changesPhrase,
  comparisonNotes,
  conclude,
  explainOpposite,
  matching,
  nothingToCompare,
  outdoorChange,
  outdoorPhrase,
  verb,
  where,
} from "./rules";
import {
  degrees,
  LIMIT,
  minutesText,
  NAME,
  num,
  ON_POWER,
  phaseOf,
  plural,
  type Sensor,
  SENSORS,
  shortDay,
  signed,
  usageName,
  when,
} from "./text";

type VersusRow = Change & { key: string; group?: string; notice?: string };
type Side = { name: ReactNode; sub?: ReactNode };

/** Counts from the last value to the new one when the comparison changes. Only the integer moves; the decimal is final. */
function Counting({ text }: { text: string }) {
  const [, sign, integer, rest] = text.match(/^(\D*)(\d+)(.*)$/) ?? [];
  const [from] = useState(Number(integer));
  return integer ? (
    <CountUp from={from} to={Number(integer)} prefix={sign} suffix={rest} duration={0.4} />
  ) : (
    text
  );
}
/** The values as a position between two ends, in CSS. */
const placer = (from: number, to: number) => (v: number) =>
  `${Math.min(100, Math.max(0, ((v - from) / (to - from)) * 100))}%`;

function Track({
  change,
  outdoor,
  place,
}: {
  change: Change;
  outdoor: number | null;
  place: ReturnType<typeof placer>;
}) {
  const { sensor, before, after } = change;
  const color = `var(--${sensor})`;
  const start = place(Math.min(before, after));
  const end = place(Math.max(before, after));
  return (
    <span
      className="pn-rail"
      role="img"
      aria-label={`De ${degrees(before)} para ${degrees(after)}${outdoor == null ? "" : `. Só pelo ar de fora, seria ${degrees(before + outdoor)}`}. Limite ${degrees(LIMIT[sensor], 0)}.`}
    >
      <i className="limit" style={{ left: place(LIMIT[sensor]) }} />
      <i className="link" style={{ left: start, width: `calc(${end} - ${start})`, background: color }} />
      {outdoor != null && <i className="expected" style={{ left: place(before + outdoor) }} />}
      <i className="before" style={{ left: place(before), borderColor: color }} />
      <i className="after" style={{ left: place(after), background: color }} />
    </span>
  );
}
function Versus({
  item,
  title,
  before,
  after,
  outdoor,
  items,
  brief,
  phrase,
  footer,
  collapse,
  legend = !brief,
}: {
  item?: string;
  title: ReactNode;
  before: Side;
  after: Side;
  outdoor: number | null;
  items: VersusRow[];
  brief?: boolean;
  phrase?: ReactNode;
  footer?: ReactNode;
  /** Changes first, with the unchanged rows behind a button. */
  collapse?: boolean;
  legend?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const sorted = collapse ? byChange(items) : items;
  const same = collapse ? sorted.filter(i => i.verdict === "same").length : 0;
  const visible = open || !collapse ? sorted : sorted.filter(i => i.verdict !== "same");
  const values = items.flatMap(i => [i.before, i.after, ...(outdoor == null ? [] : [i.before + outdoor])]);
  const from = Math.floor((Math.min(...values) - 2) / 10) * 10;
  const to = Math.max(95, Math.ceil(Math.max(...values) + 1));
  const place = placer(from, to);
  const marks: number[] = [];
  for (let t = from; t <= 90; t += to - from > 50 ? 20 : 10) marks.push(t);
  const grouped = items.some(i => i.group);
  const opposite = grouped ? null : explainOpposite(items);
  return (
    <BorderGlow
      as="section"
      className="pn-versus"
      data-item={item}
      data-brief={brief || undefined}
      sweep={items.map(i => `${i.key} ${i.before} ${i.after}`).join()}
    >
      <header>
        <h3>{title}</h3>
        <Simulated />
      </header>
      {phrase && <p className="pn-text">{phrase}</p>}
      <div className="pn-sides">
        <span>
          <small>Antes</small>
          <b>{before.name}</b>
          {before.sub && <span>{before.sub}</span>}
        </span>
        <ArrowRight aria-hidden />
        <span>
          <small>Depois</small>
          <b>{after.name}</b>
          {after.sub && <span>{after.sub}</span>}
        </span>
        <OutdoorAir>{outdoorPhrase(outdoor)}</OutdoorAir>
      </div>
      {visible.length > 0 && (
        <AnimatedList className="pn-versus-table">
          <table>
            <caption className="sr-only">Comparação em °C</caption>
            <thead>
              <tr>
                <th scope="col">{grouped ? "Fase e sensor" : "Sensor"}</th>
                <th scope="col" data-num="">
                  Antes, °C
                </th>
                {!brief && (
                  <th scope="col" className="axis">
                    <span className="sr-only">Gráfico</span>
                    <span className="marks" aria-hidden>
                      {marks.map(m => (
                        <i key={m} style={{ left: `${((m - from) / (to - from)) * 100}%` }}>
                          {m}
                        </i>
                      ))}
                    </span>
                  </th>
                )}
                <th scope="col" data-num="">
                  Depois, °C
                </th>
                <th scope="col" data-num="">
                  <Hint text="Diferença entre as leituras, sem nenhuma correção.">Medido</Hint>
                </th>
                <th scope="col" data-num="">
                  <Hint text="Diferença medida menos a mudança do ar de fora. É uma estimativa: o quarto pode ter mudado menos que a rua.">
                    Descontado
                  </Hint>
                </th>
                <th scope="col">Conclusão</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(i => (
                <tr key={i.key} data-item={i.key}>
                  <th scope="row">
                    {i.group && <span className="g">{i.group}</span>}
                    <SensorName sensor={i.sensor} />
                    {i.notice && <small>{i.notice}</small>}
                  </th>
                  <td data-num="" data-label="Antes">
                    <Counting text={num(i.before)} />
                  </td>
                  {!brief && (
                    <td className="graph">
                      <Track change={i} outdoor={outdoor} place={place} />
                    </td>
                  )}
                  <td data-num="" data-label="Depois">
                    <b>
                      <Counting text={num(i.after)} />
                    </b>
                  </td>
                  <td data-num="" data-label="Medido">
                    <Counting text={signed(i.raw)} />
                  </td>
                  <td data-num="" data-label="Descontado">
                    {i.adjusted == null ? (
                      <span className="pn-missing">sem dado</span>
                    ) : (
                      <Counting text={signed(i.adjusted)} />
                    )}
                  </td>
                  <td className="end">
                    <VerdictTag verdict={i.verdict} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AnimatedList>
      )}
      {same > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="pn-same"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown aria-hidden data-flip={open || undefined} />
          {open ? "Esconder" : "Mostrar"} {plural(same, "medida", "medidas")} sem mudança clara
        </Button>
      )}
      {opposite && <p className="pn-support">{opposite}</p>}
      {legend && (
        <ul className="pn-legend pn-key">
          <li>
            <i className="k before" aria-hidden />
            antes
          </li>
          <li>
            <i className="k after" aria-hidden />
            depois
          </li>
          {outdoor != null && (
            <li>
              <i className="k expected" aria-hidden />
              esperado só pelo ar de fora
            </li>
          )}
          <li>
            <i className="k limit" aria-hidden />
            limite
          </li>
          <li>Só conta como mudança a partir de 2 °C.</li>
        </ul>
      )}
      {footer}
    </BorderGlow>
  );
}
/** One line for a list: "CPU, GPU" and the verdict, what changed first. */
export function Brief({ items }: { items: Change[] }) {
  const verdicts = [...new Set(byChange(items).map(change => change.verdict))].filter(
    (verdict, _, all) => verdict !== "same" || all.length === 1,
  );
  return (
    <span className="pn-brief">
      {verdicts.map(verdict => (
        <span key={verdict}>
          {verdict !== "same" && (
            <b>
              {SENSORS.filter(sensor => items.some(i => i.verdict === verdict && i.sensor === sensor))
                .map(sensor => NAME[sensor])
                .join(", ")}
            </b>
          )}
          <VerdictTag verdict={verdict} />
        </span>
      ))}
    </span>
  );
}
type Compared = { sensors: Sensor[]; brief?: boolean; legend?: boolean };
/** One usage on two days. */
export function UsageVersus({
  usage,
  items,
  a,
  b,
  sensors,
  game,
  ...rest
}: Compared & { usage: string; items: DayChange[]; a: Day; b: Day; game: boolean }) {
  if (!items.length) return null;
  const measured = items.filter(change => sensors.includes(change.sensor));
  const [before, after] = items[0].minutes;
  const { power } = items[0];
  const usages = [a, b].map(day => day.usages.find(u => u.app === usage));
  const [outsideA, outsideB] = usages.map(u =>
    u?.detection === "process" ? Math.max(0, u.minutes - u.focusMinutes) : 0,
  );
  const side = (day: Day, minutes: number) => ({
    name: shortDay(day.date),
    sub: `${minutesText(minutes)} ${verb(usage, game)}${power ? `, ${ON_POWER[power]}` : ""}`,
  });
  return (
    <Versus
      {...rest}
      item={usage}
      title={
        <UsageName usage={usage} category={usages[1]?.category}>
          {usageName(usage)}
          {game ? ", só jogando" : ""} · média
        </UsageName>
      }
      phrase={
        measured.length
          ? changesPhrase(where(usage, game), measured)
          : "Falta a leitura deste sensor em um dos dois dias."
      }
      before={side(a, before)}
      after={side(b, after)}
      outdoor={outdoorChange(items[0])}
      items={measured.map(change => ({ ...change, key: change.sensor }))}
      footer={
        outsideA + outsideB > 0 && (
          <p className="pn-note">
            Ficaram fora {minutesText(outsideA)} e {minutesText(outsideB)} em segundo plano.
          </p>
        )
      }
    />
  );
}
/** Two runs, in every phase both did or only in the one of the filter. */
export function RunVersus({
  a,
  b,
  comparison,
  sensors,
  only,
}: {
  a: Run;
  b: Run;
  comparison: Comparison;
  sensors: Sensor[];
  only: string;
}) {
  const changes = matching(comparison, SENSORS, only);
  const partial = changes.filter(change => change.partial).map(change => change.phase);
  const sideOf = (run: Run) => ({
    name: when(run),
    sub: (
      <>
        {conclude(run).seal} <PowerMark power={run.power} />
      </>
    ),
  });
  return (
    <Versus
      collapse={!only}
      title={
        <span className="pn-ic">
          <FlaskConical aria-hidden />
          {only ? phaseOf(only).name : "Todas as fases"} · média no fim da fase
        </span>
      }
      before={sideOf(a)}
      after={sideOf(b)}
      outdoor={comparison.outdoor}
      items={matching(comparison, sensors, only).map(change => ({
        ...change,
        key: `${change.phase}-${change.sensor}`,
        group: phaseOf(change.phase).name,
        notice: change.partial ? "fase incompleta" : undefined,
      }))}
      phrase={changes.length ? undefined : nothingToCompare(only, a, b)}
      footer={comparisonNotes(a, b, comparison, partial, only).map(note => (
        <p key={note} className="pn-note">
          {note}
        </p>
      ))}
    />
  );
}
