import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  CalendarDays,
  Dices,
  FlaskConical,
  GitCompareArrows,
  LoaderCircle,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { WarmTooltipGroup } from "@/components/WarmTooltip";
import { type Day, DEMO, type RunList, type TestState } from "@/lib/api";
import { Backgrounds, MotionButton } from "./backgrounds";
import { Compare } from "./compare";
import { DayList, DayPage } from "./days";
import { Now, StartButton, StartDialog } from "./now";
import { TabBar } from "./pieces";
import { Opening, Shine } from "./shared";
import { Direction, NavContext, urlOf, useDirection, useNavState, useRequest, type View } from "./state";
import { EndNotice, Replay, RunResult, RunTable } from "./tests";
import { ddmm, ddmmaaaa, phaseOf, setLimits, setPlace } from "./text";
import "./panel.css";

const TABS: [View, string, LucideIcon][] = [
  ["days", "Dias", CalendarDays],
  ["compare", "Comparar", GitCompareArrows],
  ["tests", "Testes", FlaskConical],
  ["now", "Agora", Activity],
];
/** `?start=1`, from the shortcut of the menu, opens the dialog once. */
const askedToStart = () => new URLSearchParams(location.search).get("start") === "1";
const forgetStart = () => {
  const q = new URLSearchParams(location.search);
  if (!q.has("start")) return;
  q.delete("start");
  history.replaceState(null, "", location.pathname + (q.size ? `?${q}` : ""));
};
const CLOSED = { day: "", run: "", replay: "" };
const NO_PAIR = { with: "", to: "", withRun: "", toRun: "" };

function DemoNotice({ days, realUrl }: { days: Day[]; realUrl: string }) {
  return (
    <aside className="pn-demo" role="note">
      <Dices aria-hidden />
      <p>
        <b>
          Dados simulados
          {days.length > 0 && (
            <span className="lg">
              , {ddmm(days[0].date)} a {ddmmaaaa(days.at(-1)!.date)}
            </span>
          )}
          .
        </b>{" "}
        <span className="lg">
          As leituras, os usos, os testes e os erros foram inventados para demonstrar o painel.{" "}
        </span>
        Nada foi medido na sua máquina.
      </p>
      <a href={realUrl}>Ver dados reais</a>
    </aside>
  );
}
function LoadError({ error, ready, retry }: { error: string; ready: boolean; retry: () => void }) {
  return (
    <div className="pn-error" role="alert">
      <p>
        <b>
          {ready
            ? "Não deu para atualizar. Estes são os últimos dados carregados."
            : "Não deu para carregar os dados."}
        </b>{" "}
        {!ready &&
          "O serviço do painel não respondeu como esperado. O comando “phlegethon open” inicia o serviço."}
      </p>
      <Button variant="outline" onClick={retry}>
        Tentar de novo
      </Button>
      <details>
        <summary>Detalhes técnicos</summary>
        {error}
      </details>
    </div>
  );
}
/** Asks again sooner than the usual interval, since the first day is about a minute away. */
function NoDays({ retry }: { retry: () => void }) {
  useEffect(() => {
    const timer = setInterval(() => document.hidden || retry(), 10000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Opening
      title="Ainda não há nenhum dia medido."
      summary={
        <>
          <p>
            O primeiro dia aparece aqui depois de um minuto de medição. Se a máquina está ligada há mais tempo
            que isso, confira se o serviço phlegethon-collector está rodando.
          </p>
          <p>
            <a href="?demo=1">Ver exemplo com dados simulados</a>
          </p>
        </>
      }
    />
  );
}

export default function Panel() {
  const nav = useNavState();
  const { state, open } = nav;
  const direction = useDirection(state);
  const [dialog, setDialog] = useState(askedToStart);
  const [following, follow] = useState<string | null>(null);
  const testing = useRequest<TestState>(
    DEMO ? null : "/api/test",
    dialog || state.view === "now" ? 5000 : 15000,
  );
  const test = testing.data;
  const list = useRequest<RunList>("/api/runs", test?.running ? 30000 : undefined);
  const measured = useRequest<Day[]>("/api/days", DEMO ? undefined : 120000);
  const runs = useMemo(() => list.data?.runs ?? [], [list.data]);
  const days = useMemo(() => measured.data ?? [], [measured.data]);
  const plan = list.data?.phases ?? [];

  // the service says which test is running; without it, the status of the log counts
  let current: string | null = null;
  if (test) current = test.running && test.id ? test.id : null;
  else if (!DEMO) current = runs.find(run => run.status === "running")?.id ?? null;
  const running = !!test?.running || !!current;
  useEffect(() => {
    if (current) follow(current);
  }, [current]);
  useEffect(() => {
    if (following && !running) list.retry();
  }, [following, running]);
  const finished = (id: string | null) => runs.find(run => run.id === id && run.status !== "running") ?? null;
  const ended = running ? null : finished(following);

  // before the children, which read both
  if (list.data) {
    setPlace(list.data.place);
    setLimits(list.data.limits);
  }
  useEffect(() => {
    document.title = `${DEMO ? "(Simulado) " : ""}Phlegethon`;
  }, []);
  const close = useCallback(() => {
    setDialog(false);
    forgetStart();
  }, []);
  const start = () => setDialog(true);
  const swap = (view: string) => open({ view, ...CLOSED, ...(view === "compare" ? {} : NO_PAIR) });

  const ready = !!list.data && !!measured.data;
  const error = list.error ?? measured.error;
  const page = (): ReactNode => {
    if (!ready) return !error && <Opening />;
    const shell = { days, runs, plan };
    const ids = plan.map(([id]) => id);
    if (state.view === "now")
      return (
        <Now
          days={days}
          plan={plan}
          test={test}
          current={current}
          ended={ended}
          retry={testing.retry}
          start={start}
        />
      );
    if (state.view === "tests") {
      const run = finished(state.run);
      if (!run) return <RunTable {...shell} action={<StartButton test={test} open={start} />} />;
      const Screen = state.replay ? Replay : RunResult;
      return <Screen key={run.id} {...shell} run={run} />;
    }
    if (!days.length) return <NoDays retry={measured.retry} />;
    if (state.view === "compare") return <Compare {...shell} plan={ids} />;
    const day = days.find(day => day.date === state.day);
    return day ? (
      <DayPage key={day.date} {...shell} plan={ids} day={day} />
    ) : (
      <DayList {...shell} plan={ids} />
    );
  };

  return (
    <NavContext.Provider value={nav}>
      <Direction.Provider value={direction}>
        <WarmTooltipGroup>
          <div className="pn pn-root" data-demo={DEMO || undefined}>
            {DEMO && <DemoNotice days={days} realUrl={urlOf({ ...state, ...CLOSED, ...NO_PAIR }, false)} />}
            <div className="pn-bar">
              <strong style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                <img src="/phlegethon.svg" alt="" width={28} height={28} />
                Phlegethon
              </strong>
              <nav className="pn-nav" aria-label="Partes do painel">
                <TabBar
                  label="Partes do painel"
                  value={state.view}
                  change={view => {
                    if (view !== state.view || state.day || state.run) swap(view);
                  }}
                  tabs={TABS.map(([v, name, icon]) => ({
                    v,
                    name,
                    icon,
                    dot: v === "now" && running ? "teste em andamento" : undefined,
                  }))}
                />
              </nav>
              <MotionButton />
            </div>
            {running && state.view !== "now" && (
              <div className="pn-notice" role="status">
                <LoaderCircle aria-hidden />
                <Shine>{`Teste em andamento${test?.phase ? `, fase ${phaseOf(test.phase).name}` : ""}.`}</Shine>
                <Button size="sm" onClick={() => swap("now")}>
                  Acompanhar
                </Button>
              </div>
            )}
            <Backgrounds tab={state.view as View} noCanvas={running} />
            <main>
              {error && (
                <LoadError
                  error={error}
                  ready={ready}
                  retry={() => {
                    list.retry();
                    measured.retry();
                  }}
                />
              )}
              {page()}
            </main>
            <EndNotice
              run={state.view === "now" || state.run === ended?.id ? null : ended}
              open={id => open({ view: "tests", run: id })}
            />
            <StartDialog
              test={test}
              limits={list.data?.limits}
              open={dialog}
              close={close}
              started={() => {
                testing.retry();
                swap("now");
              }}
            />
          </div>
        </WarmTooltipGroup>
      </Direction.Provider>
    </NavContext.Provider>
  );
}
