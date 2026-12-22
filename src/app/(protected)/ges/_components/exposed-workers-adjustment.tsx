"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";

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
  const hintId = useId();
  const [open, setOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [informed, setInformed] = useState(String(adjustment.effective));
  const [reason, setReason] = useState(adjustment.reason ?? "");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();

  function close() {
    setOpen(false);
    setError(null);
    setFieldErrors({});
  }

  function save() {
    setError(null);
    setFieldErrors({});
    startTransition(async () => {
      const result = await setGesExposedWorkersAction(gesId, { informed, reason });
      if (!result.ok) {
        setFieldErrors(result.error.fields ?? {});
        setError(result.error.fields ? null : result.error.message);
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
      setConfirmClear(false);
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
      {adjustment.adjusted ? (
        <>
          <dl className="text-text-muted grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-text-subtle text-xs">Calculado (soma das funções)</dt>
              <dd className="font-mono font-semibold">{adjustment.computed}</dd>
            </div>
            <div>
              <dt className="text-text-subtle text-xs">Informado</dt>
              <dd className="font-mono font-semibold">{adjustment.informed}</dd>
            </div>
            <div>
              <dt className="text-text-subtle text-xs">Efetivo (usado nos documentos)</dt>
              <dd className="font-mono font-semibold">{adjustment.effective}</dd>
            </div>
          </dl>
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
        </>
      ) : (
        <p className="text-text-muted text-sm">
          <span className="text-text font-mono font-semibold">{adjustment.computed}</span>{" "}
          expostos (soma das funções), usado nos documentos.
        </p>
      )}
      <FormError message={open ? null : error} />
      <div className="flex flex-wrap gap-2">
        <Button
          label="Ajustar número"
          variant="secondary"
          onClick={() => setOpen(true)}
        />
        {adjustment.adjusted ? (
          <Button
            label={`Voltar ao calculado (${adjustment.computed})`}
            variant="secondary"
            onClick={() => setConfirmClear(true)}
            disabled={pending}
          />
        ) : null}
      </div>
      <ConfirmModal
        open={confirmClear}
        title="Voltar ao número calculado"
        description={`O GES passa a usar ${adjustment.computed} expostos (soma das funções). O número informado e a justificativa serão apagados.`}
        confirmLabel="Voltar ao calculado"
        variant="warning"
        pending={pending}
        onConfirm={clear}
        onCancel={() => setConfirmClear(false)}
      />
      <ConfirmModal
        open={open}
        title="Ajustar número de expostos"
        description="Informe o total real de expostos deste GES, contando turnos, tarefas eventuais, terceiros e temporários. O número fica congelado quando o PGR é emitido."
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
            describedBy={hintId}
            error={fieldErrors.informed}
            isMono
          />
          <p id={hintId} className="text-text-subtle -mt-2 text-xs">
            Soma das funções: {adjustment.computed}
          </p>
          <TextAreaField
            label="Justificativa"
            name="exposedReason"
            value={reason}
            onChange={setReason}
            error={fieldErrors.reason}
            placeholder="Ex.: 3 terceiros da limpeza no turno noturno"
            rows={3}
          />
          <p className="text-text-subtle -mt-2 text-xs" aria-live="polite">
            {reason.trim().length} de no mínimo {GES_EXPOSED_REASON_MIN_LENGTH} caracteres
          </p>
          <FormError message={error} />
        </div>
      </ConfirmModal>
    </section>
  );
}
