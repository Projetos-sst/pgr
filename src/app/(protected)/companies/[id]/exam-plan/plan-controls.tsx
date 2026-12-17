"use client";

import { useId, type FormEvent } from "react";

import { PLAN_EXAM_TYPES } from "@/shared/domains/medicine/exam-plan";
import { SPECIFIC_ACTIVITIES } from "@/shared/domains/medicine/specific-aptitudes";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { EXAM_TYPE_LABELS, type ExamType } from "@/shared/domains/pgr/health-exams";
import {
  addExamPlanCriticalActivityAction,
  copyPreviousCriticalActivitiesAction,
  addExamPlanItemAction,
  approveExamPlanAction,
  createExamPlanDraftAction,
  decideExamPlanItemAction,
  removeExamPlanCriticalActivityAction,
  withdrawPreviousCriticalActivityAction,
} from "@/shared/server/actions/medicine/exam-plans";

import {
  FieldError,
  FormError,
  SelectField,
  SubmitButton,
  TextField,
  fieldClass,
} from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

/** Falha sem resposta do servidor (rede, erro inesperado): nada se perde do que foi digitado. */
const UNEXPECTED_ERROR_MESSAGE =
  "Não foi possível concluir agora. Verifique a conexão e tente de novo; o que você digitou foi mantido.";

const describePlanPath = pathDescriber({
  fields: {
    decision: "Decisão",
    periodicity: "Periodicidade",
    justification: "Justificativa",
    exposureGroup: "Grupo de exposição",
    jobRole: "Função",
    code: "Código do procedimento",
    otherDescription: "Descrição do procedimento",
    note: "Observação da aprovação",
    examTypes: "Tipos de exame",
    periodicityMonths: "Periódico (meses)",
    clinicId: "Clínica",
    activityCode: "Atividade crítica",
  },
});

export type ClinicChoice = { id: string; label: string };

/**
 * Campos do cronograma do item (questionário do médico, P2): tipos de exame (marcar vários), meses
 * do periódico e clínica que executa. Só aparecem no rascunho e para a coordenadora.
 */
function ScheduleFields({
  examTypes,
  periodicityMonths,
  clinicId,
  clinicName = null,
  clinics,
  fields,
}: {
  examTypes: readonly ExamType[];
  periodicityMonths: number | null;
  clinicId: string | null;
  clinicName?: string | null;
  clinics: readonly ClinicChoice[];
  fields: Record<string, string | undefined>;
}) {
  const typesErrorId = useId();
  const clinicErrorId = useId();
  // Clínica gravada que saiu das opções (inativada): continua escolhida, para o envio do formulário
  // não a trocar em silêncio por "a definir".
  const currentMissing = !!clinicId && !clinics.some((clinic) => clinic.id === clinicId);
  return (
    <div className="flex flex-col gap-2">
      <fieldset
        className="flex flex-col gap-1 text-sm"
        aria-describedby={fields.examTypes ? typesErrorId : undefined}
      >
        <legend className="text-text font-semibold">Tipos de exame</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {PLAN_EXAM_TYPES.map((type) => (
            <label key={type} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                name="examTypes"
                value={type}
                defaultChecked={examTypes.includes(type)}
              />
              {EXAM_TYPE_LABELS[type]}
            </label>
          ))}
        </div>
        <FieldError id={typesErrorId} message={fields.examTypes} />
      </fieldset>
      <TextField
        label="Periódico a cada (meses, 1 a 60)"
        name="periodicityMonths"
        defaultValue={periodicityMonths === null ? "" : String(periodicityMonths)}
        error={fields.periodicityMonths}
      />
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-text font-semibold">Clínica / local</span>
        <select
          name="clinicId"
          defaultValue={clinicId ?? ""}
          className={fieldClass}
          aria-invalid={fields.clinicId ? true : undefined}
          aria-describedby={fields.clinicId ? clinicErrorId : undefined}
        >
          <option value="">A definir</option>
          {currentMissing ? (
            <option
              value={clinicId ?? ""}
            >{`${clinicName ?? "Clínica atual"} (inativa)`}</option>
          ) : null}
          {clinics.map((clinic) => (
            <option key={clinic.id} value={clinic.id}>
              {clinic.label}
            </option>
          ))}
        </select>
        <FieldError id={clinicErrorId} message={fields.clinicId} />
      </label>
    </div>
  );
}

/** Valores do cronograma lidos do formulário (sempre enviados: o formulário abre com o gravado). */
function scheduleValues(fd: FormData) {
  return {
    examTypes: fd.getAll("examTypes").map(String),
    periodicityMonths: (fd.get("periodicityMonths") as string | null) ?? "",
    clinicId: (fd.get("clinicId") as string | null) ?? "",
  };
}

const SCHEDULE_SLOTS = ["examTypes", "periodicityMonths", "clinicId"] as const;

/**
 * Envio dos formulários do plano. Só limpa o formulário depois do sucesso confirmado pelo
 * servidor (`onOk`); erro de campo, erro do servidor ou falha de rede mantêm os valores. Erro
 * sem lugar na tela aparece no resumo; um segundo envio enquanto o primeiro está pendente é
 * ignorado (NOB-112).
 */
const useSubmit = () =>
  useActionFeedback({
    describe: describePlanPath,
    unexpectedMessage: UNEXPECTED_ERROR_MESSAGE,
  });

/** A equipe prepara o rascunho a partir da proposta atual (riscos validados). */
export function CreateDraftButton({ companyId }: { companyId: string }) {
  const { pending, feedback, run } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => createExamPlanDraftAction(companyId));
      }}
      className="flex flex-col gap-2"
    >
      <FormError message={feedback.formError} details={feedback.details} />
      <SubmitButton pending={pending} label="Preparar rascunho a partir da proposta" />
    </form>
  );
}

/**
 * Decisão da coordenadora sobre um item (manter/retirar e periodicidade). Abre com a decisão, a
 * periodicidade e a justificativa já registradas (NOB-112): alterar um campo não apaga os demais.
 * Limpar a justificativa é deliberado; o servidor recusa quando ela é obrigatória.
 */
export function ItemDecisionForm({
  planId,
  itemId,
  decision,
  periodicity,
  justification,
  origin,
  examTypes = [],
  periodicityMonths = null,
  clinicId = null,
  clinicName = null,
  clinics = [],
}: {
  planId: string;
  itemId: string;
  decision: "kept" | "removed";
  periodicity: string;
  justification: string | null;
  origin: "suggested" | "added";
  examTypes?: readonly ExamType[] | null;
  periodicityMonths?: number | null;
  clinicId?: string | null;
  clinicName?: string | null;
  clinics?: readonly ClinicChoice[];
}) {
  const { pending, feedback, run } = useSubmit();
  const decisionErrorId = useId();
  const decisionError = feedback.fields.decision;
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () =>
        decideExamPlanItemAction(planId, itemId, {
          decision: fd.get("decision"),
          periodicity: fd.get("periodicity"),
          justification: (fd.get("justification") as string) || undefined,
          ...scheduleValues(fd),
        }),
      { slots: ["decision", "periodicity", "justification", ...SCHEDULE_SLOTS] },
    );
  }
  return (
    <form onSubmit={onSubmit} className="mt-2 flex flex-col gap-2">
      <FormError message={feedback.formError} details={feedback.details} />
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-text font-semibold">Decisão</span>
        <select
          name="decision"
          defaultValue={decision}
          className={fieldClass}
          aria-invalid={decisionError ? true : undefined}
          aria-describedby={decisionError ? decisionErrorId : undefined}
        >
          <option value="kept">Manter</option>
          <option value="removed">Retirar</option>
        </select>
        <FieldError id={decisionErrorId} message={decisionError} />
      </label>
      <TextField
        label="Periodicidade"
        name="periodicity"
        required
        isFullWidth
        defaultValue={periodicity}
        error={feedback.fields.periodicity}
      />
      <TextField
        label={
          origin === "added"
            ? "Justificativa (obrigatória para exame acrescentado)"
            : "Justificativa (obrigatória para retirar)"
        }
        name="justification"
        isFullWidth
        defaultValue={justification ?? ""}
        error={feedback.fields.justification}
      />
      <ScheduleFields
        examTypes={examTypes ?? []}
        periodicityMonths={periodicityMonths}
        clinicId={clinicId}
        clinicName={clinicName}
        clinics={clinics}
        fields={feedback.fields}
      />
      <SubmitButton pending={pending} label="Registrar decisão" />
    </form>
  );
}

const ADD_ITEM_SLOTS = [
  "exposureGroup",
  "jobRole",
  "code",
  "otherDescription",
  "periodicity",
  "justification",
  ...SCHEDULE_SLOTS,
] as const;

/** Exame acrescentado pela coordenadora (código da Tabela 27, com justificativa). */
export function AddItemForm({
  planId,
  clinics = [],
}: {
  planId: string;
  clinics?: readonly ClinicChoice[];
}) {
  const { pending, feedback, succeeded, run } = useSubmit();
  const fields = feedback.fields;
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(
      () =>
        addExamPlanItemAction(planId, {
          exposureGroup: fd.get("exposureGroup"),
          jobRole: fd.get("jobRole") ?? "",
          code: fd.get("code"),
          otherDescription: (fd.get("otherDescription") as string) || undefined,
          periodicity: fd.get("periodicity"),
          justification: fd.get("justification"),
          ...scheduleValues(fd),
        }),
      // Limpa só depois do sucesso: um novo clique não reenvia o mesmo exame.
      { slots: ADD_ITEM_SLOTS, onOk: () => form.reset() },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      {succeeded ? (
        <p
          role="status"
          className="rounded-field border border-emerald-300 bg-emerald-50/80 px-3.5 py-2.5 text-[13px] text-emerald-800"
        >
          Exame acrescentado ao plano. O formulário foi limpo para o próximo.
        </p>
      ) : null}
      <FormError message={feedback.formError} details={feedback.details} />
      <TextField
        label="Grupo de exposição"
        name="exposureGroup"
        required
        error={fields.exposureGroup}
      />
      <TextField label="Função (opcional)" name="jobRole" error={fields.jobRole} />
      <TextField
        label="Código do procedimento (Tabela 27)"
        name="code"
        required
        isMono
        error={fields.code}
      />
      <TextField
        label="Descrição (só para o código 9999)"
        name="otherDescription"
        error={fields.otherDescription}
      />
      <TextField
        label="Periodicidade"
        name="periodicity"
        required
        isFullWidth
        error={fields.periodicity}
      />
      <TextField
        label="Justificativa"
        name="justification"
        required
        isFullWidth
        error={fields.justification}
      />
      <ScheduleFields
        examTypes={[]}
        periodicityMonths={null}
        clinicId={null}
        clinics={clinics}
        fields={fields}
      />
      <SubmitButton pending={pending} label="Acrescentar exame" />
    </form>
  );
}

export function ApproveForm({ planId }: { planId: string }) {
  const { pending, feedback, run } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        run(
          () =>
            approveExamPlanAction(planId, {
              note: (fd.get("note") as string) || undefined,
            }),
          { slots: ["note"] },
        );
      }}
      className="flex flex-col gap-3"
    >
      <FormError message={feedback.formError} details={feedback.details} />
      <TextField
        label="Observação da aprovação (opcional)"
        name="note"
        isFullWidth
        error={feedback.fields.note}
      />
      <SubmitButton pending={pending} label="Aprovar plano" />
    </form>
  );
}

const CRITICAL_ACTIVITY_OPTIONS = SPECIFIC_ACTIVITIES.map((activity) => ({
  value: activity.code,
  label: `${activity.label} (${activity.reference})`,
}));

/**
 * Atividade crítica do grupo/função (NR-7 7.5.3): declarada pela coordenadora no rascunho. No plano
 * aprovado, o ASO dos funcionários do grupo exige a aptidão para ela (NR-7 7.5.19.2).
 */
export function AddCriticalActivityForm({ planId }: { planId: string }) {
  const { pending, feedback, run } = useSubmit();
  const fields = feedback.fields;
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(
      () =>
        addExamPlanCriticalActivityAction(planId, {
          exposureGroup: fd.get("exposureGroup"),
          jobRole: fd.get("jobRole") ?? "",
          activityCode: fd.get("activityCode"),
        }),
      {
        slots: ["exposureGroup", "jobRole", "activityCode"],
        onOk: () => form.reset(),
      },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <TextField
        label="Grupo de exposição"
        name="exposureGroup"
        required
        error={fields.exposureGroup}
      />
      <TextField label="Função (opcional)" name="jobRole" error={fields.jobRole} />
      <SelectField
        label="Atividade crítica"
        name="activityCode"
        required
        options={CRITICAL_ACTIVITY_OPTIONS}
        emptyLabel="Selecione"
        error={fields.activityCode}
      />
      <SubmitButton pending={pending} label="Declarar atividade crítica" />
    </form>
  );
}

export function RemoveCriticalActivityButton({
  planId,
  activityId,
}: {
  planId: string;
  activityId: string;
}) {
  const { pending, feedback, run } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => removeExamPlanCriticalActivityAction(planId, activityId));
      }}
      className="flex flex-col gap-1"
    >
      <FormError message={feedback.formError} details={feedback.details} />
      <button
        type="submit"
        disabled={pending}
        className="text-danger self-start text-xs font-semibold underline disabled:opacity-50"
      >
        Retirar
      </button>
    </form>
  );
}

/** "Copiar atividades críticas da versão anterior" (coordenadora, rascunho; NOB-110). */
export function CopyPreviousCriticalActivitiesButton({ planId }: { planId: string }) {
  const { pending, feedback, run } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => copyPreviousCriticalActivitiesAction(planId));
      }}
      className="flex flex-col gap-1"
    >
      <FormError message={feedback.formError} details={feedback.details} />
      <SubmitButton
        pending={pending}
        label="Copiar atividades críticas da versão anterior"
      />
    </form>
  );
}

/**
 * Retirada, com motivo, de atividade crítica da versão anterior que não segue no rascunho
 * (NOB-110). Fica no histórico do plano.
 */
export function WithdrawPreviousCriticalActivityForm({
  planId,
  activity,
}: {
  planId: string;
  activity: { exposureGroup: string; jobRole: string | null; activityCode: string };
}) {
  const { pending, feedback, run } = useSubmit();
  const fields = feedback.fields;
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () =>
        withdrawPreviousCriticalActivityAction(planId, {
          exposureGroup: activity.exposureGroup,
          jobRole: activity.jobRole ?? "",
          activityCode: activity.activityCode,
          reason: fd.get("reason") ?? "",
        }),
      { slots: ["reason"] },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <FormError message={feedback.formError} details={feedback.details} />
      <TextField
        label="Motivo da retirada"
        name="reason"
        required
        error={fields.reason}
      />
      <SubmitButton pending={pending} label="Retirar da nova versão" />
    </form>
  );
}
