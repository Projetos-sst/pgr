"use client";

import { useState, type FormEvent } from "react";

import {
  DOSE_LABELS,
  doseLabelText,
  EVIDENCE_TYPE_LABELS,
  EVIDENCE_TYPES,
  IMMUNIZATION_BUCKET_LABELS,
  IMMUNIZATION_PRIVACY_NOTICE,
  NOT_ADMINISTERED_REASON_LABELS,
  NOT_ADMINISTERED_REASONS,
  VOID_REASON_MIN,
  type EmployeeImmunizationView,
  type ImmunizationBucket,
  type ImmunizationRecordView,
} from "@/shared/domains/medicine/immunization";
import { formatCivilDate, formatInstantDate } from "@/shared/dates";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  recordImmunizationAction,
  voidImmunizationRecordAction,
} from "@/shared/server/actions/medicine/immunization";

import {
  FormActions,
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../_ui/form";
import { StatusBadge, type StatusTone } from "../../../_ui/status-badge";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

const describe = pathDescriber({
  fields: {
    kind: "Tipo",
    vaccineName: "Vacina",
    doseLabel: "Dose",
    administeredOn: "Data da aplicação",
    evidenceType: "Comprovação",
    reason: "Motivo",
  },
});
// Data civil (aplicação) como está; instante (gravação) no dia de Brasília, não no de UTC.
const fmt = (civil: string) => formatCivilDate(civil, "br");
const BUCKET_TONE: Record<ImmunizationBucket, StatusTone> = {
  up_to_date: "green",
  pending: "amber",
  overdue: "red",
  not_administered: "neutral",
};

function RecordForm({
  employeeId,
  vaccineOptions,
}: {
  employeeId: string;
  vaccineOptions: string[];
}) {
  const [kind, setKind] = useState<"dose" | "not_administered">("dose");
  const { pending, feedback, run } = useActionFeedback({ describe });
  return (
    <details className="border-border rounded-lg border p-3">
      <summary className="text-primary cursor-pointer text-sm font-semibold">
        Registrar dose ou não aplicação
      </summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const common = { kind, vaccineName: fd.get("vaccineName") };
          run(
            () =>
              recordImmunizationAction(
                employeeId,
                kind === "dose"
                  ? {
                      ...common,
                      doseLabel: fd.get("doseLabel"),
                      administeredOn: fd.get("administeredOn"),
                      evidenceType: fd.get("evidenceType"),
                    }
                  : { ...common, reason: fd.get("reason") },
              ),
            {
              slots: [
                "kind",
                "vaccineName",
                "doseLabel",
                "administeredOn",
                "evidenceType",
                "reason",
              ],
            },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <SelectField
          label="Tipo"
          name="kind"
          required
          value={kind}
          onChange={(v) =>
            setKind(v === "not_administered" ? "not_administered" : "dose")
          }
          options={[
            { value: "dose", label: "Dose aplicada" },
            { value: "not_administered", label: "Não aplicada (só a categoria)" },
          ]}
          error={feedback.fields.kind}
        />
        <SelectField
          label="Vacina (requisito do GES)"
          name="vaccineName"
          required
          options={vaccineOptions.map((v) => ({ value: v, label: v }))}
          error={feedback.fields.vaccineName}
        />
        {kind === "dose" ? (
          <>
            <SelectField
              label="Dose"
              name="doseLabel"
              required
              options={DOSE_LABELS.map((d) => ({ value: d, label: doseLabelText(d) }))}
              error={feedback.fields.doseLabel}
            />
            <TextField
              label="Data da aplicação"
              name="administeredOn"
              type="date"
              required
              error={feedback.fields.administeredOn}
            />
            <SelectField
              label="Comprovação"
              name="evidenceType"
              required
              options={EVIDENCE_TYPES.map((t) => ({
                value: t,
                label: EVIDENCE_TYPE_LABELS[t],
              }))}
              error={feedback.fields.evidenceType}
            />
          </>
        ) : (
          <SelectField
            label="Categoria (sem detalhe clínico)"
            name="reason"
            required
            options={NOT_ADMINISTERED_REASONS.map((r) => ({
              value: r,
              label: NOT_ADMINISTERED_REASON_LABELS[r],
            }))}
            error={feedback.fields.reason}
          />
        )}
        <FormActions>
          <SubmitButton pending={pending} label="Registrar" />
        </FormActions>
      </form>
    </details>
  );
}

function VoidForm({ record }: { record: ImmunizationRecordView }) {
  const { pending, feedback, run } = useActionFeedback({
    describe: pathDescriber({ fields: { reason: "Motivo" } }),
  });
  return (
    <details className="mt-1">
      <summary className="text-primary cursor-pointer text-xs font-semibold">
        Anular
      </summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(
            () => voidImmunizationRecordAction(record.id, { reason: fd.get("reason") }),
            {
              slots: ["reason"],
            },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <TextAreaField
          label={`Motivo da anulação (mínimo ${VOID_REASON_MIN} caracteres, sem dado clínico)`}
          name="reason"
          required
          rows={2}
          error={feedback.fields.reason}
        />
        <SubmitButton pending={pending} label="Anular registro" />
      </form>
    </details>
  );
}

function describeRecord(r: ImmunizationRecordView): string {
  if (r.kind === "dose")
    return `${r.doseLabelText ?? "Dose"} em ${r.administeredOn ? fmt(r.administeredOn) : "—"} · ${r.evidenceLabel ?? ""}`;
  if (r.kind === "not_administered")
    return `Não aplicada · ${r.notAdministeredLabel ?? ""}`;
  return `Anulação de registro · ${r.voidReason ?? ""}`;
}

/**
 * Imunização do trabalhador (NOB-110, F6c2, lacuna 8; NR-7 7.3.2 l). Situação derivada por
 * requisito ativo do GES, registros só de inclusão (anulação no lugar de alteração). Erro de
 * carga aparece como erro; o registro e a anulação aparecem só para quem pode executá-los.
 */
export function ImmunizationSection({
  employeeId,
  view,
  loadError,
}: {
  employeeId: string;
  view: EmployeeImmunizationView | null;
  loadError: string | null;
}) {
  return (
    <section className="glass-card animate-fade-in flex flex-col gap-4 p-4">
      <h2 className="text-text text-lg font-semibold">Imunização ocupacional</h2>
      <p role="note" className="text-text-subtle text-xs">
        {IMMUNIZATION_PRIVACY_NOTICE}
      </p>
      {loadError || !view ? (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900"
        >
          Não foi possível carregar a imunização: {loadError ?? "erro inesperado"}. Isso
          não significa que não haja registros.
        </p>
      ) : (
        <>
          {view.situations.length === 0 ? (
            <p className="text-text-subtle text-sm">
              {view.gesId
                ? "Nenhum requisito de imunização ativo no GES deste trabalhador."
                : "Trabalhador sem GES: nenhum requisito de imunização se aplica."}
            </p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {view.situations.map((s) => (
                <li
                  key={s.requirementId}
                  className="rounded-field flex flex-col gap-1 border border-white/60 bg-white/40 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex flex-col gap-0.5">
                    <span className="text-text font-semibold">{s.vaccineName}</span>
                    <span className="text-text-muted">{s.label}</span>
                    <span className="text-text-subtle text-xs">
                      Referência: {s.basisReference}
                    </span>
                  </div>
                  <StatusBadge
                    tone={BUCKET_TONE[s.bucket]}
                    label={IMMUNIZATION_BUCKET_LABELS[s.bucket]}
                  />
                </li>
              ))}
            </ul>
          )}
          {view.canRecord ? (
            <RecordForm employeeId={employeeId} vaccineOptions={view.vaccineOptions} />
          ) : null}
          <h3 className="text-text text-sm font-semibold">Registros</h3>
          {view.records.length === 0 ? (
            <p className="text-text-subtle text-sm">Nenhum registro de imunização.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {view.records.map((r) => (
                <li
                  key={r.id}
                  className={`rounded-field border border-white/60 p-2 ${r.voided ? "bg-slate-50 text-slate-500 line-through" : "bg-white/40"}`}
                >
                  <span className="font-semibold">{r.vaccineName}</span> ·{" "}
                  {describeRecord(r)}
                  <span className="text-text-subtle block text-xs">
                    Registrado em {formatInstantDate(r.recordedAt, "br")}
                    {r.voided ? " · anulado" : ""}
                  </span>
                  {r.canVoid ? <VoidForm record={r} /> : null}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
