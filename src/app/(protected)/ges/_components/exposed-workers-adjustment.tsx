"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  GES_EXPOSED_REASON_MIN_LENGTH,
  type GesExposedWorkersDto,
} from "@/shared/domains/pgr/exposed-workers";
import {
  clearGesExposedWorkersAction,
  setGesExposedWorkersAction,
} from "@/shared/server/actions/pgr/ges";

import { Button } from "../../_ui/button";
import { ConfirmModal } from "../../_ui/confirm-modal";
import { FormError, TextAreaField, TextField } from "../../_ui/form";
import { StatusBadge } from "../../_ui/status-badge";

const WHEN_FORMAT = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

export function ExposedWorkersAdjustment({
  gesId,
  adjustment,
  viewerId,
}: {
  gesId: string;
  adjustment: GesExposedWorkersDto;
  viewerId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [informed, setInformed] = useState(String(adjustment.effective));
  const [reason, setReason] = useState(adjustment.reason ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function close() {
    setOpen(false);
    setError(null);
  }

  function save() {
    setError(null);
    startTransition(async () => {
      const result = await setGesExposedWorkersAction(gesId, { informed, reason });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  function clear() {
    setError(null);
    startTransition(async () => {
      const result = await clearGesExposedWorkersAction(gesId);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      router.refresh();
    });
  }

  return (
    <section
      id="expostos"
      aria-label="Número de trabalhadores expostos"
      className="glass-card flex scroll-mt-24 flex-col gap-3 p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-text text-lg font-semibold">Número de expostos</h2>
        {adjustment.adjusted ? <StatusBadge tone="amber" label="Ajustado" /> : null}
      </header>
      <dl className="text-text-muted grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-text-subtle text-xs">Calculado (soma das funções)</dt>
          <dd className="font-mono font-semibold">{adjustment.computed}</dd>
        </div>
        <div>
          <dt className="text-text-subtle text-xs">Informado</dt>
          <dd className="font-mono font-semibold">{adjustment.informed ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-text-subtle text-xs">Efetivo (usado nos documentos)</dt>
          <dd className="font-mono font-semibold">{adjustment.effective}</dd>
        </div>
      </dl>
      {adjustment.adjusted ? (
        <div className="text-text-muted text-sm">
          <p>
            <span className="text-text-subtle text-xs">Justificativa: </span>
            {adjustment.reason}
          </p>
          <p className="text-text-subtle text-xs">
            {adjustment.informedBy === viewerId
              ? "Por você"
              : "Por outra pessoa da equipe"}
            {adjustment.informedAt
              ? ` em ${WHEN_FORMAT.format(new Date(adjustment.informedAt))}`
              : ""}
          </p>
        </div>
      ) : null}
      <FormError message={open ? null : error} />
      <div className="flex flex-wrap gap-2">
        <Button
          label="Ajustar número"
          variant="secondary"
          onClick={() => setOpen(true)}
        />
        {adjustment.adjusted ? (
          <Button
            label="Voltar ao calculado"
            variant="secondary"
            onClick={clear}
            disabled={pending}
          />
        ) : null}
      </div>
      <ConfirmModal
        open={open}
        title="Ajustar número de expostos"
        description={`Informe o total real de expostos deste GES e a justificativa (mínimo de ${GES_EXPOSED_REASON_MIN_LENGTH} caracteres). O número fica congelado quando o PGR é emitido.`}
        confirmLabel="Salvar ajuste"
        variant="primary"
        pending={pending}
        onConfirm={save}
        onCancel={close}
      >
        <div className="flex flex-col gap-3">
          <TextField
            label="Número de expostos"
            name="exposedInformed"
            type="number"
            value={informed}
            onChange={setInformed}
            isMono
          />
          <TextAreaField
            label="Justificativa"
            name="exposedReason"
            value={reason}
            onChange={setReason}
            rows={3}
          />
          <FormError message={error} />
        </div>
      </ConfirmModal>
    </section>
  );
}
