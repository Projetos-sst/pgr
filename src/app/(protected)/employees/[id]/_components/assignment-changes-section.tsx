"use client";

import { type FormEvent } from "react";

import {
  RISK_CHANGE_STATUS_LABELS,
  RISK_CHANGE_JUSTIFICATION_MIN,
  type RiskChangeStatus,
} from "@/shared/domains/medicine/risk-change";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { recordRiskChangeAssessmentAction } from "@/shared/server/actions/medicine/assignment-changes";

import { FormError, SelectField, SubmitButton, TextField } from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

export type AssignmentChangeItem = {
  id: string;
  companyId: string;
  previousCompanyId: string | null;
  previousGesName: string | null;
  previousJobRoleTitle: string | null;
  newGesName: string | null;
  newJobRoleTitle: string | null;
  effectiveOn: string;
  /** Origem da troca (revisão F6a, P1); ausente = cadastro. */
  origin?: "employee_update" | "ges_deleted" | "job_role_deleted";
  riskChange: {
    status: RiskChangeStatus;
    statusLabel: string;
    deadline: string | null;
    reason: string;
    examPerformedAt: string | null;
  } | null;
  canAssess: boolean;
};

const fmt = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");

const TONE: Record<RiskChangeStatus, string> = {
  not_required: "bg-slate-50 text-slate-800",
  to_assess: "bg-amber-50 text-amber-900",
  required: "bg-amber-50 text-amber-900",
  overdue: "bg-red-50 text-red-900",
  done: "bg-emerald-50 text-emerald-900",
  done_late: "bg-amber-50 text-amber-900",
  waived: "bg-slate-50 text-slate-800",
};

const describe = pathDescriber({
  fields: { kind: "Decisão", justification: "Justificativa" },
});

/** Avaliação do coordenador em vigor (só aparece para quem pode executá-la). */
function Assess({ changeId }: { changeId: string }) {
  const { pending, feedback, run } = useActionFeedback({ describe });
  return (
    <details className="mt-1">
      <summary className="text-primary cursor-pointer text-sm font-semibold">
        Avaliar como coordenador do PCMSO
      </summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(
            () =>
              recordRiskChangeAssessmentAction(changeId, {
                kind: fd.get("kind"),
                justification: fd.get("justification"),
              }),
            { slots: ["kind", "justification"] },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <SelectField
          label="Decisão"
          name="kind"
          required
          emptyLabel="— selecione —"
          options={[
            { value: "medical_required", label: "Exigir o exame de mudança de riscos" },
            { value: "medical_waiver", label: "Dispensar o exame" },
          ]}
          error={feedback.fields.kind}
        />
        <TextField
          label={`Justificativa (mínimo ${RISK_CHANGE_JUSTIFICATION_MIN} caracteres, sem dado clínico)`}
          name="justification"
          required
          isFullWidth
          error={feedback.fields.justification}
        />
        <SubmitButton pending={pending} label="Registrar avaliação" />
      </form>
    </details>
  );
}

const ORIGIN_NOTE = {
  employee_update: "",
  ges_deleted: "GES excluído: a exposição passou a ser desconhecida. ",
  job_role_deleted: "Função excluída: a exposição passou a ser desconhecida. ",
} as const;

const scope = (ges: string | null, role: string | null) =>
  [ges ?? "sem GES", role ?? "sem função"].join(" · ");

/**
 * Histórico de lotação (NOB-110, F6a; NR-7 7.5.10): trocas de GES, função ou empresa com a data
 * da mudança e a situação do exame de mudança de riscos. O RH vê prazo e situação; nada clínico.
 */
export function AssignmentChangesSection({
  items,
  loadError,
}: {
  items: AssignmentChangeItem[];
  loadError: string | null;
}) {
  return (
    <section
      aria-labelledby="assignment-changes-title"
      className="glass-card flex flex-col gap-4 p-4 text-sm"
    >
      <h2 id="assignment-changes-title" className="text-text text-lg font-semibold">
        Histórico de lotação
      </h2>
      <p className="text-text-subtle">
        Cada troca de GES, função ou empresa fica registrada com a data da mudança. Quando
        os riscos mudam, o exame de mudança de riscos é feito antes da data (NR-7 7.5.10).
        É aviso e pendência: a troca não é bloqueada.
      </p>
      {loadError ? <p role="alert">{loadError}</p> : null}
      {items.length ? (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id} className="border-border rounded-lg border p-3">
              <p className="text-text font-semibold">
                Mudança em {fmt(item.effectiveOn)}
              </p>
              <p className="text-text-subtle">
                {item.previousCompanyId && item.previousCompanyId !== item.companyId
                  ? "Troca de empresa. "
                  : ""}
                {ORIGIN_NOTE[item.origin ?? "employee_update"]}
                De {scope(item.previousGesName, item.previousJobRoleTitle)} para{" "}
                {scope(item.newGesName, item.newJobRoleTitle)}
              </p>
              {item.riskChange ? (
                <div className={`mt-1 rounded p-2 ${TONE[item.riskChange.status]}`}>
                  <p role="status">
                    <strong>{RISK_CHANGE_STATUS_LABELS[item.riskChange.status]}:</strong>{" "}
                    {item.riskChange.reason}
                    {item.riskChange.deadline
                      ? ` Prazo: ${fmt(item.riskChange.deadline)}.`
                      : ""}
                    {item.riskChange.examPerformedAt
                      ? ` Exame em ${fmt(item.riskChange.examPerformedAt)}.`
                      : ""}
                  </p>
                  {item.canAssess ? <Assess changeId={item.id} /> : null}
                </div>
              ) : (
                <p className="text-text-subtle mt-1 text-xs">
                  Empresa sem o serviço de Medicina: o exame de mudança de riscos não é
                  acompanhado aqui.
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : loadError ? null : (
        // Revisão F6a (P2): com erro de carga, nada de "em dia".
        <p className="text-text-subtle">Nenhuma troca de lotação registrada.</p>
      )}
    </section>
  );
}
