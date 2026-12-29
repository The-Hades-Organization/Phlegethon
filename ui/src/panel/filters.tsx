import { type ReactNode, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  CalendarRange,
  Dices,
  FlaskConical,
  FunnelX,
  Layers,
  type LucideIcon,
  SlidersHorizontal,
  Thermometer,
  X,
} from "lucide-react";
import GlideSelect, { type Group, type Option } from "@/components/GlideSelect";
import TrimRange from "@/components/TrimRange";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DEMO, type Day } from "@/lib/api";
import { SENSOR_ICON, usageIcon } from "./pieces";
import { peakOf, periodRange, usagesOf } from "./rules";
import { urlOf, useNarrow, useNav } from "./state";
import {
  addDays,
  appName,
  ddmm,
  ddmmaaaa,
  NAME,
  PERIODS,
  phaseOf,
  phaseText,
  plural,
  SENSORS,
  sensorChoice,
  sensorText,
  usageText,
} from "./text";

/** Picks one option. `clear` = away from the default: filled, with the value written and an X of its own. */
export function Field({
  icon,
  label,
  value,
  text,
  groups,
  change,
  clear,
  wide,
}: {
  icon?: LucideIcon;
  label: string;
  value: string;
  text: string;
  groups: Group[];
  change: (value: string) => void;
  clear?: () => void;
  wide?: boolean;
}) {
  return (
    <div className="pn-field" data-active={clear ? true : undefined} data-wide={wide || undefined}>
      <GlideSelect
        value={value}
        onChange={change}
        ariaLabel={`${label}: ${text}`}
        icon={icon}
        prefix={label}
        text={text}
        groups={groups}
      />
      {clear && (
        <button
          type="button"
          className="pn-remove"
          aria-label={`Tirar filtro ${label}: ${text}`}
          onClick={clear}
        >
          <X aria-hidden />
        </button>
      )}
    </div>
  );
}

const DEFAULTS = { period: "7", usage: "", sensor: "", phase: "", with: "", withRun: "" };
type FieldKey = keyof typeof DEFAULTS;
export type Against = { items: Option[]; fallback: string };

/** Free dates over the measured days: each bar is the peak of CPU or GPU, from 0 to 100 °C. The bar has the exact dates. */
function DayRange({
  days,
  period,
  change,
}: {
  days: Day[];
  period: string;
  change: (period: string) => void;
}) {
  const all = useMemo(() => {
    const byDate = new Map(days.map(day => [day.date, day]));
    const bars: { date: string; v: number | null }[] = [];
    const last = days.at(-1)?.date ?? "";
    for (let date = days[0]?.date; date && date <= last && bars.length < 4000; date = addDays(date, 1)) {
      const day = byDate.get(date);
      const peaks = day ? [peakOf(day, "cpu"), peakOf(day, "gpu")].filter(v => v != null) : [];
      bars.push({ date, v: peaks.length ? Math.max(...peaks) / 100 : null });
    }
    return bars;
  }, [days]);
  const [from, to] = period.split("..");
  const first = all.findIndex(bar => bar.date >= from);
  const last = all.findLastIndex(bar => bar.date <= to);
  if (all.length < 2) return null;
  return (
    <TrimRange
      samples={all.map(bar => bar.v)}
      value={[first < 0 ? all.length - 1 : first, Math.max(0, last)]}
      onCommit={([a, b]) => change(`${all[a].date}..${all[b].date}`)}
      format={n => ddmmaaaa(all[n].date)}
      ariaLabel="Período"
      startLabel="Primeiro dia"
      endLabel="Último dia"
      header={([a, b]) => (
        <>
          <b>
            {ddmm(all[a].date)} a {ddmm(all[b].date)}
          </b>
          <span>{plural(b - a + 1, "dia", "dias")}</span>
          <small>Barras: máxima de CPU ou GPU em cada dia</small>
        </>
      )}
    />
  );
}

type Built = {
  icon: LucideIcon;
  label: string;
  value: string;
  text: string;
  groups: Group[];
  change?: (value: string) => void;
};
/** The only filter bar. It shows the fields that count on this screen; the others stay in the URL. */
export function FilterBar({
  fields,
  days,
  plan,
  against,
  effect,
  memory,
  autoUsage,
  children,
}: {
  fields: FieldKey[];
  days: Day[];
  plan: string[];
  against?: Against;
  effect?: ReactNode;
  /** Memory is one of the sensors. */
  memory?: boolean;
  /** The usage the screen chose while nobody picks one. */
  autoUsage?: string;
  children?: ReactNode;
}) {
  const { state, filter } = useNav();
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const custom = state.period.includes("..");
  const today = days.at(-1)?.date ?? "";
  const setPeriod = (period: string) => filter({ period });

  const comparedWith = (key: "with" | "withRun"): Built | null => {
    if (!against) return null;
    const chosen = against.items.find(o => o.value === state[key]);
    return {
      icon: ArrowLeftRight,
      label: "Comparar com",
      value: chosen?.value ?? "",
      text: chosen?.name ?? against.fallback,
      groups: [{ items: [{ value: "", name: against.fallback }, ...against.items] }],
    };
  };
  const build: Record<FieldKey, () => Built | null> = {
    period: () => ({
      icon: CalendarRange,
      label: "Período",
      value: custom ? "custom" : state.period,
      text: custom ? state.period.split("..").map(ddmm).join(" a ") : PERIODS[state.period],
      groups: [
        {
          items: [
            ...["7", "30", "90", "all"].map(value => ({ value, name: PERIODS[value] })),
            { value: "custom", name: "Escolher datas" },
          ],
        },
        { items: DEMO ? [] : [{ value: "demo", name: "Ver exemplo com dados simulados", icon: Dices }] },
      ],
      change: v => {
        if (v === "demo") location.assign(urlOf({ view: state.view }, true));
        else if (v !== "custom") setPeriod(v);
        else if (days.length) setPeriod(periodRange(state.period, today, days[0].date).join(".."));
      },
    }),
    usage: () => {
      const usages = usagesOf(days);
      const group = (title: string, games: boolean): Group => ({
        title,
        items: usages
          .filter(u => u.game === games)
          .slice(0, 25)
          .map(u => ({
            value: u.app,
            name: appName(u.app),
            icon: usageIcon(u.app, games ? "game" : u.category),
            extra: plural(u.days, "dia", "dias"),
          })),
      });
      return {
        icon: Layers,
        label: "Uso",
        value: state.usage,
        text: usageText(state.usage || (autoUsage ?? "")),
        groups: [
          {
            items: [
              { value: "", name: autoUsage ? "O mais comum no período" : "Todos" },
              {
                value: "idle",
                name: "Em repouso",
                icon: usageIcon("idle"),
                extra: plural(days.filter(day => day.idle).length, "dia", "dias"),
              },
            ],
          },
          group("Jogos", true),
          group("Apps", false),
        ],
      };
    },
    phase: () => ({
      icon: FlaskConical,
      label: "Fase do teste",
      value: state.phase,
      text: phaseText(state.phase),
      groups: [
        { items: [{ value: "", name: "Todas" }, ...plan.map(id => ({ value: id, name: phaseOf(id).name }))] },
      ],
    }),
    sensor: () => {
      const sensor = sensorChoice(state.sensor, memory);
      return {
        icon: Thermometer,
        label: "Sensor",
        value: sensor,
        text: sensorText(sensor),
        groups: [
          {
            items: [
              { value: "", name: "Todos" },
              ...SENSORS.map(s => ({ value: s, name: NAME[s], icon: SENSOR_ICON[s] })),
              ...(memory ? [{ value: "ram", name: sensorText("ram"), icon: SENSOR_ICON.ram }] : []),
            ],
          },
        ],
      };
    },
    with: () => comparedWith("with"),
    withRun: () => comparedWith("withRun"),
  };
  const built = fields.flatMap(key => {
    const field = build[key]();
    if (!field) return [];
    const change = (value: string) => filter({ [key]: value });
    const clear = field.value === DEFAULTS[key] ? undefined : () => change(DEFAULTS[key]);
    const node = <Field key={key} change={change} {...field} clear={clear} wide={narrow} />;
    return [{ key, text: field.text, clear, node }];
  });
  const active = built.filter(field => field.clear);
  if (!built.length && !children) return null;

  const nodes = built.map(field => field.node);
  const clearButton = active.length > 0 && (
    <Button variant="ghost" onClick={() => filter(DEFAULTS)}>
      <FunnelX aria-hidden />
      Limpar filtros
    </Button>
  );
  const dates = fields.includes("period") && custom && (
    <span className="pn-dates">
      {["De", "Até"].map((label, i) => {
        const range = state.period.split("..");
        return (
          <label key={label}>
            {label}
            <input
              type="date"
              value={range[i]}
              max={today}
              onChange={e => {
                if (e.target.value) setPeriod(range.with(i, e.target.value).join(".."));
              }}
            />
          </label>
        );
      })}
    </span>
  );
  const bars = dates && <DayRange days={days} period={state.period} change={setPeriod} />;
  return (
    <>
      <div className="pn-filters" role="group" aria-label="Filtros">
        <div className="pn-filters-in">
          {!narrow && (
            <>
              {nodes}
              {dates}
              {clearButton}
            </>
          )}
          {narrow && built.length > 0 && (
            <div className="pn-filters-phone">
              <Dialog open={open} onOpenChange={setOpen}>
                <DialogTrigger render={<Button variant="outline" />}>
                  <SlidersHorizontal aria-hidden />
                  Filtros{active.length ? ` (${active.length})` : ""}
                </DialogTrigger>
                <DialogContent kind="sheet" className="pn pn-sheet">
                  <div className="flex flex-col gap-0.5 p-4">
                    <DialogTitle>Filtros</DialogTitle>
                    <DialogDescription>
                      {effect ?? "Valem para a tela aberta e ficam guardados ao trocar de aba."}
                    </DialogDescription>
                  </div>
                  <div className="pn-sheet-fields">
                    {nodes}
                    {dates}
                    {bars}
                  </div>
                  <div className="pn-sheet-foot">
                    {clearButton}
                    <Button onClick={() => setOpen(false)}>Ver resultado</Button>
                  </div>
                </DialogContent>
              </Dialog>
              {active.map(({ key, text, clear }) => (
                <span key={key} className="pn-tag">
                  {text}
                  <button type="button" aria-label={`Tirar filtro ${text}`} onClick={clear}>
                    <X aria-hidden />
                  </button>
                </span>
              ))}
            </div>
          )}
          <span className="pn-effect" aria-live="polite">
            {effect}
          </span>
          {children && <span className="pn-filters-end">{children}</span>}
        </div>
      </div>
      {!narrow && bars && <div className="pn-period">{bars}</div>}
    </>
  );
}
