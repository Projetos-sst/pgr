"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { EventListItem } from "@/shared/domains/esocial/events";
import {
  ESOCIAL_NOT_CONTRACTED_REASON,
  ESOCIAL_SIMULATION_LABEL,
  type EsocialTransmissionStatus,
} from "@/shared/domains/esocial/transmission";
import {
  generateReportAction,
  queryBatchReturnAction,
  sendBatchAction,
} from "@/shared/server/actions/esocial/events";

import {
  Cell,
  DataGrid,
  EditIconLink,
  GridHeader,
  GridRow,
  ListCard,
  StatusBadge,
  type StatusTone,
} from "../../_ui/data-list";

type BatchRow = {
  id: string;
  protocolNumber: string | null;
  status: string;
  createdAt: string;
};

// Colunas do redesign (#217): Evento · Descrição · Funcionário · Data Envio ·
// Protocolo · Status · Opções (+ checkbox de seleção para o lote).
const TEMPLATE = "44px 0.9fr 1.7fr 1.2fr 1fr 1.1fr 1fr 84px";

const STATUS_TONE: Record<string, StatusTone> = {
  draft: "neutral",
  pending: "amber",
  sent: "indigo",
  accepted: "green",
  rejected: "red",
  error: "red",
};

export function EventsTable({
  events,
  batches,
  transmission,
}: {
  events: EventListItem[];
  batches: BatchRow[];
  /** Revisão F9: sem transmissão real; fechado salvo na simulação local. */
  transmission: EsocialTransmissionStatus;
}) {
  const canTransmit = transmission === "simulation";
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);

  const selectablePending = events.filter((e) => e.status === "pending");

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function onSend() {
    if (selected.size === 0) return;
    startTransition(async () => {
      const r = await sendBatchAction([...selected]);
      if (r.ok) {
        setMessage(
          `Simulação local · protocolo ${r.data.protocolNumber} (${r.data.count} evento(s)). Nada foi transmitido ao eSocial.`,
        );
        setError(null);
        setSelected(new Set());
        router.refresh();
      } else {
        setError(r.error.message);
      }
    });
  }

  function onQuery(batchId: string) {
    startTransition(async () => {
      const r = await queryBatchReturnAction(batchId);
      if (r.ok) {
        setMessage(
          `Simulação local · ${r.data.updated} evento(s) marcado(s) como aceito(s); nenhum retorno veio do eSocial.`,
        );
        setError(null);
        router.refresh();
      } else {
        setError(r.error.message);
      }
    });
  }

  function onReport() {
    startTransition(async () => {
      const r = await generateReportAction({});
      if (r.ok) setReport(r.data.report);
      else setError(r.error.message);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!canTransmit || pending || selected.size === 0}
          onClick={onSend}
          aria-describedby="esocial-transmission-note"
          title={canTransmit ? undefined : ESOCIAL_NOT_CONTRACTED_REASON}
          className="btn-primary flex h-11 items-center rounded-xl px-4 text-[13px] font-bold transition-colors disabled:opacity-40"
        >
          Enviar selecionados ({selected.size})
        </button>
        {canTransmit ? (
          <StatusBadge tone="amber">{ESOCIAL_SIMULATION_LABEL}</StatusBadge>
        ) : null}
        <button
          type="button"
          disabled={pending}
          onClick={onReport}
          className="text-text-muted hover:text-text h-11 rounded-xl border border-white/70 bg-white/50 px-4 text-[13px] font-semibold transition-colors disabled:opacity-50"
        >
          Gerar relatório
        </button>
      </div>

      <p
        id="esocial-transmission-note"
        role="note"
        className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-[13px] text-amber-900"
      >
        {canTransmit
          ? "Simulação local: nada é transmitido ao eSocial. Protocolos SIMULADO- e retornos rotulados servem só para teste."
          : `${ESOCIAL_NOT_CONTRACTED_REASON}: nenhum evento é enviado ao eSocial (sem certificado nem webservice). Use "Gerar relatório" para exportar o XML de rascunho.`}
      </p>

      {message ? <p className="text-sm text-[#0e9f6e]">{message}</p> : null}
      {error ? <p className="text-sm text-[#d33a3f]">{error}</p> : null}

      <ListCard>
        {events.length === 0 ? (
          <p className="text-text-subtle px-6 py-12 text-center text-sm">
            Nenhum evento eSocial.
          </p>
        ) : (
          <DataGrid minWidth={1040}>
            <GridHeader
              template={TEMPLATE}
              columns={[
                { header: "" },
                { header: "Evento" },
                { header: "Descrição" },
                { header: "Funcionário" },
                { header: "Data Envio" },
                { header: "Protocolo" },
                { header: "Status" },
                { header: "Opções", align: "right" },
              ]}
            />
            {events.map((e, i) => (
              <GridRow key={e.id} template={TEMPLATE} striped={i % 2 === 1}>
                <Cell>
                  <input
                    type="checkbox"
                    aria-label="Selecionar evento"
                    disabled={e.status !== "pending"}
                    checked={selected.has(e.id)}
                    onChange={() => toggle(e.id)}
                    className="accent-primary size-4"
                  />
                </Cell>
                <Cell className="text-primary font-mono font-semibold">
                  {e.eventType}
                </Cell>
                <Cell className="text-text font-semibold">{e.description}</Cell>
                <Cell className="text-text-muted">{e.employeeName ?? "—"}</Cell>
                <Cell className="text-text-muted font-mono">
                  {e.sentAt ? e.sentAt.slice(0, 10) : "—"}
                </Cell>
                <Cell className="text-text-muted font-mono text-[12px]">
                  {e.protocolNumber ?? "—"}
                </Cell>
                <Cell>
                  <StatusBadge tone={STATUS_TONE[e.status] ?? "neutral"}>
                    {e.statusLabel}
                  </StatusBadge>
                </Cell>
                <Cell align="right">
                  <span className="flex justify-end">
                    <EditIconLink href={`/esocial/detail/${e.id}`} />
                  </span>
                </Cell>
              </GridRow>
            ))}
          </DataGrid>
        )}
      </ListCard>

      <p className="text-text-subtle text-xs">
        {selectablePending.length} evento(s) pendente(s) selecionável(is).
      </p>

      {batches.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h2 className="text-text text-sm font-bold">
            Lotes registrados (nenhum foi transmitido ao eSocial)
          </h2>
          <ul className="flex flex-col gap-2">
            {batches.map((b) => (
              <li
                key={b.id}
                className="glass-card flex flex-wrap items-center justify-between gap-2 rounded-[14px] p-3.5"
              >
                <span className="flex items-center gap-2 text-sm">
                  <span className="text-primary font-mono font-semibold">
                    {b.protocolNumber ?? "—"}
                  </span>
                  <span className="text-text-subtle">· {b.status}</span>
                </span>
                {b.status === "sent" ? (
                  <button
                    type="button"
                    disabled={!canTransmit || pending}
                    title={canTransmit ? undefined : ESOCIAL_NOT_CONTRACTED_REASON}
                    onClick={() => onQuery(b.id)}
                    className="text-text-muted hover:text-text rounded-xl border border-white/70 bg-white/50 px-3.5 py-2 text-[13px] font-semibold transition-colors disabled:opacity-50"
                  >
                    Consultar retorno
                  </button>
                ) : (
                  <span className="text-text-subtle text-xs">processado</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {report ? (
        <pre className="glass-card max-h-80 overflow-auto rounded-[14px] p-4 text-xs">
          {report}
        </pre>
      ) : null}
    </div>
  );
}
