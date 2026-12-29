import { useEffect, useState } from "react";
import { LoaderCircle, Play, Square, TriangleAlert } from "lucide-react";
import HoldButton from "@/components/HoldButton";
import SpringCheck from "@/components/SpringCheck";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  type Day,
  DEMO,
  type Limits,
  type PlanPhase,
  type Row,
  type Run,
  type RunDetail,
  type TestState,
} from "@/lib/api";
import { withUnit } from "./axes";
import { ExportButton, liveRunReport, nowReport } from "./export";
import { FilterBar } from "./filters";
import { chartRow, componentsOf, framesOf, readValue } from "./frames";
import { Peaks } from "./peaks";
import { ChartOrTable, FrameCharts, Missing, ReadingsTable, SENSOR_ICON, Waiting } from "./pieces";
import { byMargin, conclude, HOT, peaksBox, phasesLeft } from "./rules";
import { Opening, Page } from "./shared";
import { useNav, useRequest } from "./state";
import { Progressing } from "./tests";
import {
  appName,
  ARTICLE,
  clock,
  dateTime,
  ddmm,
  degrees,
  LIMIT,
  list,
  minuteOf,
  NAME,
  phaseOf,
  type Sensor,
  SENSORS,
  sensorsOf,
  when,
} from "./text";

/* ---------- start and stop ---------- */
/** The only place that POSTs. The server demands the header and answers the reason in words. */
async function post(action: "start" | "stop"): Promise<string | null> {
  try {
    const r = await fetch(`/api/test/${action}`, { method: "POST", headers: { "X-Panel": "1" } });
    return r.ok ? null : (await r.text()) || `O serviço recusou o pedido (${r.status}).`;
  } catch {
    return "O serviço do painel não respondeu. O comando “phlegethon open” inicia o serviço.";
  }
}
/** Sends the request once at a time and keeps the reason of a refusal. */
function usePost(action: "start" | "stop", done: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    const refusal = await post(action);
    setBusy(false);
    setError(refusal);
    if (!refusal) done();
  };
  return { error, setError, busy, send };
}
function whyNot(test: TestState | undefined): string | null {
  if (DEMO) return "Com dados simulados não dá para iniciar um teste.";
  if (test?.running) return "Já há um teste em andamento.";
  return test?.allowed ? null : (test?.reason ?? "Ainda não dá para iniciar o teste por aqui.");
}
export function StartButton({ test, open }: { test: TestState | undefined; open: () => void }) {
  const refusal = whyNot(test);
  return (
    <span className="pn-start">
      {refusal && <span id="pn-start-reason">{refusal}</span>}
      <Button disabled={!!refusal} aria-describedby={refusal ? "pn-start-reason" : undefined} onClick={open}>
        <Play aria-hidden />
        Iniciar teste
      </Button>
    </span>
  );
}
export function StartDialog({
  test,
  limits,
  open,
  close,
  started,
}: {
  test: TestState | undefined;
  limits: Limits | undefined;
  open: boolean;
  close: () => void;
  started: () => void;
}) {
  const [aware, setAware] = useState(false);
  const [onBattery, acceptBattery] = useState(false);
  const { error, setError, busy, send } = usePost("start", () => {
    close();
    started();
  });
  const refusal = whyNot(test);
  const game = test?.openGame ? appName(test.openGame) : null;
  const battery = test?.power === "battery";
  useEffect(() => {
    if (open) setError(null);
  }, [open]);
  useEffect(() => setAware(false), [open, game]);
  useEffect(() => acceptBattery(false), [open, battery]);
  return (
    <Dialog open={open} onOpenChange={o => !o && close()}>
      <DialogContent className="pn pn-dialog pn-quiet">
        <DialogTitle>Iniciar o teste de carga?</DialogTitle>
        <DialogDescription>
          Dura cerca de 24 minutos e força CPU, GPU, RAM e SSD. A máquina fica lenta e pode travar.
        </DialogDescription>
        <ul>
          <li>Salve seu trabalho e feche os jogos.</li>
          <li>Fique perto do PC até o fim.</li>
          <li>
            A RAM em carga deixa sempre 2 GB e mais 10% livres. No SSD, um arquivo temporário de 2 GB some no
            fim, mesmo se faltar energia.
          </li>
          <li>
            <b>Desligue pela tomada</b> se houver cheiro de queimado, estalo ou plugue quente.
          </li>
          <li>
            O teste para sozinho se a CPU ou o SSD chegarem ao limite
            {limits && ` (${limits.cpu} e ${limits.ssd} °C)`} ou se a GPU passar{" "}
            {limits ? `de ${limits.gpu} °C` : "do dela"}.
          </li>
        </ul>
        {game && !refusal && (
          <div className="pn-alert">
            <TriangleAlert aria-hidden />
            <span>
              <b>{game} está aberto.</b> O jogo muda o resultado e aumenta a carga.
              <SpringCheck checked={aware} onChange={setAware}>
                Iniciar mesmo com o jogo aberto
              </SpringCheck>
            </span>
          </div>
        )}
        {battery && !refusal && (
          <div className="pn-alert">
            <TriangleAlert aria-hidden />
            <span>
              <b>A máquina está na bateria.</b> Nela os limites de CPU e GPU costumam ser menores, e o resultado
              só pode ser comparado com outros testes na bateria. O teste também gasta muita carga.
              <SpringCheck checked={onBattery} onChange={acceptBattery}>
                Iniciar mesmo na bateria
              </SpringCheck>
            </span>
          </div>
        )}
        {refusal && (
          <p className="pn-alert">
            <TriangleAlert aria-hidden />
            <span>{refusal}</span>
          </p>
        )}
        {error && (
          <p className="pn-alert" role="alert">
            <TriangleAlert aria-hidden />
            <span>O teste não começou. {error}</span>
          </p>
        )}
        <div className="pn-dialog-foot">
          <Button variant="outline" onClick={close}>
            {refusal ? "Fechar" : "Agora não"}
          </Button>
          <HoldButton
            disabled={!!refusal || busy || (!!game && !aware) || (battery && !onBattery)}
            onHold={send}
            hint="Segure por pouco mais de um segundo para iniciar."
            againHint="Ative de novo para iniciar o teste."
            doneLabel={
              <>
                <LoaderCircle aria-hidden />
                Iniciando…
              </>
            }
          >
            <Play aria-hidden />
            Segure para iniciar
          </HoldButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}
function StopButton({ stopped }: { stopped: () => void }) {
  const { error, busy, send } = usePost("stop", stopped);
  return (
    <span className="pn-controls">
      <HoldButton
        holdTime={900}
        disabled={busy}
        onHold={send}
        hint="Segure por um segundo para parar. O teste fica sem conclusão."
        againHint="Ative de novo para parar o teste."
        doneLabel={
          <>
            <Square aria-hidden />
            Parando…
          </>
        }
      >
        <Square aria-hidden />
        Segure para parar
      </HoldButton>
      <span className="pn-hold">O teste fica sem conclusão.</span>
      {error && <span role="alert">Não deu para parar. {error}</span>}
    </span>
  );
}

/* ---------- now ---------- */
type Shell = {
  days: Day[];
  plan: PlanPhase[];
  test: TestState | undefined;
  /** Id of the running test. */
  current: string | null;
  ended: Run | null;
  retry: () => void;
  start: () => void;
};
export const Now = (shell: Shell) =>
  shell.test?.running || shell.current ? <RunningTest {...shell} /> : <Machine {...shell} />;

function RunningTest({ days, plan, current, retry }: Shell) {
  const { state } = useNav();
  const { data: detail, error } = useRequest<RunDetail>(current && `/api/run?id=${current}`, 2000);
  const sensors = sensorsOf(state.sensor);
  const samples = detail?.samples ?? [];
  const last = samples.at(-1);
  const title = last
    ? `Teste em andamento: ${phaseOf(last.phase).name}. ${phasesLeft(plan, samples)}`
    : "Teste em andamento. Esperando a primeira leitura.";
  const sentences = [
    "Fique perto do PC.",
    detail && `Começou em ${when(detail.summary)}.`,
    error && last && "Não deu para atualizar. Estes são os últimos dados carregados.",
  ];
  const support = [sentences.filter(Boolean).join(" ")];
  const box = peaksBox("Leitura agora", sensors, last, true);
  return (
    <>
      <FilterBar fields={["sensor"]} days={days} plan={[]}>
        <ExportButton
          reason={last ? null : "Ainda não há nenhuma leitura deste teste."}
          report={() => liveRunReport({ state, detail: detail!, plan, sensors, title, support, box })}
        />
      </FilterBar>
      <Opening
        noBackground
        title={title}
        summary={
          <>
            <p>{support[0]}</p>
            <StopButton stopped={retry} />
          </>
        }
        side={<Peaks {...box} />}
      />
      <Page>
        {detail && last ? (
          <Progressing live samples={samples} run={detail.summary} plan={plan} sensors={sensors} />
        ) : (
          <Waiting text="Esperando as leituras do teste…" />
        )}
      </Page>
    </>
  );
}

function Machine({ days, test, ended, start }: Shell) {
  const { state, open } = useNav();
  const request = useRequest<Row[]>("/api/now", DEMO ? undefined : 5000);
  const readings = request.data ?? [];
  const last = readings.at(-1);
  const sensors = sensorsOf(state.sensor);
  const rows = readings.map(row => chartRow(row, minuteOf(dateTime(row.ts))));
  const frames = framesOf(state.sensor, rows);
  const read = (key: string) => (last ? readValue(last, key) : null);
  const values = {
    cpu: read("cpu"),
    gpu: read("gpu"),
    ssd: read("ssd"),
    gpuW: read("gpuW"),
    gpuLimitW: read("gpuLimitW"),
  };
  const game = !DEMO && test?.openGame ? appName(test.openGame) : null;

  const old = !DEMO && !!last && Date.now() / 1000 - last.ts > 60;
  const past = old || DEMO;
  const moment = last ? dateTime(last.ts) : "";
  const titleOf = () => {
    if (!last) {
      if (request.error) return "Não deu para carregar a leitura atual.";
      return request.data ? "Ainda não há nenhuma leitura." : undefined;
    }
    const [closest] = byMargin(values);
    const written = (own: Sensor[]) => list(own.map(s => `${NAME[s]} a ${degrees(values[s]!)}`));
    if (!closest)
      return past
        ? "A última leitura não tem temperatura."
        : "Agora, nenhum sensor de temperatura respondeu.";
    if (past) return `Na última leitura, ${written(SENSORS.filter(s => values[s] != null))}.`;
    const hot = SENSORS.filter(s => (values[s] ?? 0) >= HOT[s]);
    if (hot.length) return `Agora, ${written(hot)}: temperatura alta.`;
    return `Agora, tudo abaixo da temperatura alta. O mais perto do limite é ${ARTICLE[closest]}, a ${degrees(LIMIT[closest] - values[closest]!)} dele.`;
  };
  const title = titleOf();
  let supportText = "";
  if (old)
    supportText = `Última leitura em ${ddmm(moment)} às ${clock(moment)}. O serviço phlegethon-collector pode estar parado.`;
  else if (DEMO && last) supportText = `Última leitura simulada: ${ddmm(moment)} às ${moment.slice(11)}.`;
  else if (last) supportText = `Leitura das ${moment.slice(11)}.`;
  const support = [`${supportText}${game ? ` ${game} está aberto.` : ""}`];
  const box = peaksBox(past ? "Última leitura" : "Leitura agora", sensors, values, true);
  const minutes = last && Math.max(1, Math.round((last.ts - readings[0].ts) / 60));
  return (
    <>
      <FilterBar fields={["sensor"]} days={days} plan={[]} memory>
        <ExportButton
          reason={last ? null : "Ainda não há nenhuma leitura."}
          report={() => nowReport({ state, readings, rows, frames, sensors, title: title!, support, box })}
        />
        <StartButton test={test} open={start} />
      </FilterBar>
      <Opening
        live
        title={title}
        summary={
          <>
            <p>{support[0]}</p>
            {ended && (
              <p className="pn-top">
                O teste terminou: {conclude(ended).seal.toLowerCase()}.{" "}
                <Button onClick={() => open({ view: "tests", run: ended.id })}>
                  Ver o resultado do teste
                </Button>
              </p>
            )}
          </>
        }
        side={last && <Peaks {...box} />}
      />
      {last && (
        <Page>
          <section className="pn-blocks" aria-label="Componentes">
            {componentsOf(state.sensor).map(({ id, name, measures }) => {
              const I = SENSOR_ICON[id];
              return (
                <div className="pn-block" key={id}>
                  <h3 className="pn-ic">
                    <I aria-hidden style={{ color: `var(--${id})` }} />
                    {name}
                  </h3>
                  <dl>
                    {measures.map(([what, key, unit, decimals]) => {
                      const v = read(key);
                      return (
                        <div key={key}>
                          <dt>{what}</dt>
                          <dd>{v == null ? <Missing /> : <b>{withUnit(v, unit, decimals)}</b>}</dd>
                        </div>
                      );
                    })}
                  </dl>
                </div>
              );
            })}
          </section>
          <section className="pn-section">
            <div className="pn-head">
              <h2>{rows.length > 1 ? `Últimos ${minutes} minutos` : "Última leitura"}</h2>
            </div>
            {rows.length > 1 && (
              <ChartOrTable
                chart={
                  <FrameCharts
                    frames={frames}
                    rows={rows}
                    x={[rows[0].t, rows.at(-1)!.t]}
                    syncId="now"
                    label=", últimas leituras"
                    titled
                  />
                }
                table={
                  <ReadingsTable
                    frames={frames}
                    rows={rows.toReversed()}
                    label="Últimas leituras"
                    time={(_, i) => dateTime(readings.at(-1 - i)!.ts).slice(11)}
                  />
                }
              />
            )}
          </section>
        </Page>
      )}
    </>
  );
}
