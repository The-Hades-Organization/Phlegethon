import { useEffect, useRef, useState } from "react";
import { Menu } from "@base-ui/react/menu";
import {
  Check,
  Download,
  FileBraces,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  type LucideIcon,
  TriangleAlert,
  X,
} from "lucide-react";
import { Pill } from "@/components/GlideSelect";
import { Button } from "@/components/ui/button";
import { download, type Format } from "./file";
import type { Report } from "./model";
import "./export.css";

const FORMATS: { format: Format; purpose: string; icon: LucideIcon }[] = [
  { format: "pdf", purpose: "Para ler, imprimir ou enviar", icon: FileText },
  { format: "csv", purpose: "A tabela principal, para planilhas", icon: FileSpreadsheet },
  { format: "json", purpose: "Tudo, para programas", icon: FileBraces },
];
type Status = { is: "idle" } | { is: "generating" | "ready" | "error"; name: string; format: Format };
const IDLE: Status = { is: "idle" };

/** Downloads what is on the screen. `report` only runs on the click; `reason` disables it and says why. */
export function ExportButton({ report, reason }: { report?: () => Report; reason?: string | null }) {
  const [status, setStatus] = useState<Status>(IDLE);
  const alive = useRef(true);
  const trigger = useRef<HTMLButtonElement>(null);
  const generating = status.is === "generating";
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (status.is !== "ready") return;
    const timer = setTimeout(() => setStatus(IDLE), 4000);
    return () => clearTimeout(timer);
  }, [status]);
  const generate = async (format: Format) => {
    if (generating || reason || !report) return;
    const name = format.toUpperCase();
    setStatus({ is: "generating", name, format });
    // two frames, so the notice shows up before the heavy work
    await new Promise(r => setTimeout(r, 40));
    try {
      await download(report(), format);
      if (alive.current) setStatus({ is: "ready", name, format });
    } catch (e) {
      console.error(e);
      if (alive.current) setStatus({ is: "error", name, format });
    }
  };
  let announcement = "";
  if (generating) announcement = `Gerando o ${status.name}…`;
  else if (status.is === "ready") announcement = `${status.name} baixado.`;
  const I = generating ? LoaderCircle : status.is === "ready" ? Check : Download;
  const iconClass = generating ? "ex-spin" : status.is === "ready" ? "ex-done" : "ex-arrow";
  return (
    <span className="ex">
      <Menu.Root>
        <Menu.Trigger
          ref={trigger}
          render={<Button variant="outline" className="ex-button" />}
          data-off={reason ? "" : undefined}
          aria-busy={generating || undefined}
          aria-label={reason ? "Exportar, indisponível agora" : undefined}
        >
          <I key={iconClass} aria-hidden className={iconClass} />
          Exportar
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner className="ex-anchor" align="end" sideOffset={6} collisionPadding={16}>
            <Menu.Popup className="pn gs-popup ex-menu">
              <Menu.Group className="gs-list">
                <Pill />
                <Menu.GroupLabel className="ex-title">
                  {reason ?? "O que está na tela, com os filtros"}
                </Menu.GroupLabel>
                {FORMATS.map(({ format, purpose, icon: I }) => (
                  <Menu.Item
                    key={format}
                    className="ex-item"
                    disabled={!!reason || generating}
                    label={format.toUpperCase()}
                    onClick={() => generate(format)}
                  >
                    <I aria-hidden />
                    <span>
                      <b>{format.toUpperCase()}</b>
                      <small>{purpose}</small>
                    </span>
                  </Menu.Item>
                ))}
              </Menu.Group>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <span className="sr-only" role="status">
        {announcement}
      </span>
      {status.is === "error" && (
        <span className="ex-error" role="alert">
          <TriangleAlert aria-hidden />
          <span>Não deu para gerar o {status.name}. Se o painel foi atualizado, recarregue a página.</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              trigger.current?.focus();
              generate(status.format);
            }}
          >
            Tentar de novo
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Fechar aviso"
            onClick={() => {
              setStatus(IDLE);
              trigger.current?.focus();
            }}
          >
            <X aria-hidden />
          </Button>
        </span>
      )}
    </span>
  );
}
