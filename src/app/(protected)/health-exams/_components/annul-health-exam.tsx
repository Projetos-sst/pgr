"use client";

import { useState } from "react";

import {
  annulHealthExamAction,
  reinstateHealthExamAction,
} from "@/shared/server/actions/pgr/health-exams";

import { useActionFeedback } from "../../_ui/use-action-feedback";

const MIN_REASON = 10;
const MAX_REASON = 2000;

/**
 * Anulação auditada do registro do exame (NOB-110, F2a), no lugar da exclusão: o exame é
 * prontuário (NR-7 7.6.1) e continua guardado; anulado, sai dos fluxos ativos. Motivo obrigatório
 * (10 a 2000 caracteres). Exame anulado mostra o selo e, para o administrador, "Reativar". A
 * recusa do servidor (ASO assinado, entrega, permissão...) aparece ao lado do botão.
 */
export function AnnulHealthExam({
  id,
  annulledAt,
  canReinstate,
}: {
  id: string;
  annulledAt?: Date | string | null;
  canReinstate: boolean;
}) {
  const { pending, feedback, run } = useActionFeedback();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const annulled = Boolean(annulledAt);
  const action = annulled ? "reinstate" : "annul";

  if (annulled && !canReinstate) return <AnnulledSeal annulledAt={annulledAt ?? null} />;

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < MIN_REASON) {
      setLocalError(`Descreva o motivo com ao menos ${MIN_REASON} caracteres.`);
      return;
    }
    setLocalError(null);
    run(
      () =>
        action === "annul"
          ? annulHealthExamAction(id, { reason: trimmed })
          : reinstateHealthExamAction(id, { reason: trimmed }),
      {
        onOk: () => {
          setOpen(false);
          setReason("");
        },
      },
    );
  }

  const label = action === "annul" ? "Anular registro" : "Reativar registro";
  const error = localError ?? feedback.formError;

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <span className="inline-flex items-center gap-2">
        {annulled ? <AnnulledSeal annulledAt={annulledAt ?? null} /> : null}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          disabled={pending}
          aria-expanded={open}
          className="text-text-subtle rounded-[9px] px-2 py-1 text-xs font-semibold transition-colors hover:bg-red-50 hover:text-[#d33a3f] disabled:opacity-50"
        >
          {label}
        </button>
      </span>
      {open ? (
        <form
          onSubmit={onSubmit}
          aria-label={label}
          className="flex w-72 flex-col gap-2 rounded-[12px] border border-[rgba(120,120,150,0.2)] bg-white p-3 text-left text-xs shadow-sm"
        >
          <p className="text-text-muted">
            {action === "annul"
              ? "O registro não é apagado: continua no prontuário (NR-7 7.6.1), com o motivo e a autoria, e sai dos fluxos ativos."
              : "O registro volta aos fluxos ativos. A anulação anterior continua no histórico."}
          </p>
          <label className="flex flex-col gap-1 font-semibold">
            Motivo
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={MAX_REASON}
              rows={3}
              className="rounded-[9px] border border-[rgba(120,120,150,0.3)] p-2 font-normal"
            />
          </label>
          <span className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-text-subtle rounded-[9px] px-2 py-1"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={pending}
              className="rounded-[9px] bg-[#d33a3f] px-3 py-1 font-semibold text-white disabled:opacity-50"
            >
              Confirmar
            </button>
          </span>
        </form>
      ) : null}
      {error ? (
        <span role="alert" className="max-w-72 text-xs text-red-700">
          {error}
        </span>
      ) : null}
    </span>
  );
}

function formatDate(value: Date | string | null): string {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function AnnulledSeal({ annulledAt }: { annulledAt: Date | string | null }) {
  const on = formatDate(annulledAt);
  return (
    <span className="rounded-full bg-[#fdecec] px-2 py-0.5 text-[11px] font-bold text-[#b42318]">
      {on ? `Anulado em ${on}` : "Anulado"}
    </span>
  );
}
