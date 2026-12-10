"use client";

import { useId, type FormEvent } from "react";

import {
  ASO_WAIVER_REASON_CATEGORIES,
  ASO_WAIVER_REASON_LABELS,
  PROCEDURE_RESULT_STATUS_LABELS,
  PROCEDURE_RESULT_STATUSES,
  type ProcedureResultStatus,
} from "@/shared/domains/medicine/aso";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  addExamProcedureAction,
  confirmExamCompanyOriginAction,
  confirmExaminerConclusionAction,
  generateAsoDocumentAction,
  recordProcedureWaiverAction,
  removeExamProcedureAction,
  revokeProcedureWaiverAction,
  setExamProcedureResultStatusAction,
} from "@/shared/server/actions/medicine/aso";

import {
  FieldError,
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

const describeAsoPath = pathDescriber({
  fields: {
    code: "Código do procedimento",
    otherDescription: "Descrição do procedimento",
    performedAt: "Data de realização",
    resultStatus: "Situação do resultado",
    reasonCategory: "Motivo da dispensa",
    justification: "Justificativa",
    conclusion: "Conclusão para o ASO",
  },
});

const useSubmit = () => useActionFeedback({ describe: describeAsoPath });

const RESULT_STATUS_OPTIONS = PROCEDURE_RESULT_STATUSES.map((value) => ({
  value,
  label: PROCEDURE_RESULT_STATUS_LABELS[value],
}));
const WAIVER_REASON_OPTIONS = ASO_WAIVER_REASON_CATEGORIES.map((value) => ({
  value,
  label: ASO_WAIVER_REASON_LABELS[value],
}));

/**
 * Registra um exame complementar realizado: código da Tabela 27, data e se o resultado já está
 * disponível (NOB-110). Sem resultado clínico.
 */
export function ProcedureForm({ examId }: { examId: string }) {
  const { pending, feedback, run } = useSubmit();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(
      () =>
        addExamProcedureAction(examId, {
          code: fd.get("code"),
          otherDescription: (fd.get("otherDescription") as string) || undefined,
          performedAt: fd.get("performedAt"),
          resultStatus: fd.get("resultStatus") || "available",
        }),
      {
        slots: ["code", "otherDescription", "performedAt", "resultStatus"],
        onOk: () => form.reset(),
      },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <TextField
        label="Código do procedimento (Tabela 27 do eSocial)"
        name="code"
        required
        isMono
        placeholder="0281"
        error={feedback.fields.code}
      />
      <TextField
        label="Descrição (só para o código 9999)"
        name="otherDescription"
        error={feedback.fields.otherDescription}
      />
      <TextField
        label="Data de realização"
        name="performedAt"
        type="date"
        required
        error={feedback.fields.performedAt}
      />
      <SelectField
        label="Situação do resultado"
        name="resultStatus"
        required
        defaultValue="available"
        options={RESULT_STATUS_OPTIONS}
        error={feedback.fields.resultStatus}
      />
      <SubmitButton pending={pending} label="Registrar exame realizado" />
    </form>
  );
}

export function RemoveProcedureButton({
  examId,
  procedureId,
}: {
  examId: string;
  procedureId: string;
}) {
  const { pending, feedback, run } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => removeExamProcedureAction(examId, procedureId));
      }}
      className="inline-flex items-center gap-2"
    >
      <FormError message={feedback.formError} details={feedback.details} />
      <button
        type="submit"
        disabled={pending}
        className="text-xs text-red-700 underline disabled:opacity-50"
      >
        Remover
      </button>
    </form>
  );
}

/** Marca o resultado do complementar como disponível ou pendente (nunca o resultado clínico). */
export function ProcedureResultStatusButton({
  examId,
  procedureId,
  current,
}: {
  examId: string;
  procedureId: string;
  current: ProcedureResultStatus;
}) {
  const { pending, feedback, run } = useSubmit();
  const next: ProcedureResultStatus = current === "pending" ? "available" : "pending";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() =>
          setExamProcedureResultStatusAction(examId, procedureId, { resultStatus: next }),
        );
      }}
      className="inline-flex items-center gap-2"
    >
      <FormError message={feedback.formError} details={feedback.details} />
      <button
        type="submit"
        disabled={pending}
        className="text-xs underline disabled:opacity-50"
      >
        {next === "available"
          ? "Marcar resultado disponível"
          : "Marcar resultado pendente"}
      </button>
    </form>
  );
}

export type WaivableProcedure = {
  procedureCode: string;
  otherDescription: string | null;
  label: string;
};

/**
 * Dispensa fundamentada de complementar previsto (NOB-110): só o médico examinador do exame ou o
 * coordenador do PCMSO em vigor, pela conta vinculada (o servidor e o banco conferem).
 */
export function ProcedureWaiverForm({
  examId,
  procedures,
}: {
  examId: string;
  procedures: WaivableProcedure[];
}) {
  const { pending, feedback, run } = useSubmit();
  const options = procedures.map((p, index) => ({
    value: String(index),
    label: `${p.procedureCode} ${p.label}`,
  }));
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const chosen = procedures[Number(fd.get("procedure"))];
    run(
      () =>
        recordProcedureWaiverAction(examId, {
          code: chosen?.procedureCode ?? "",
          otherDescription: chosen?.otherDescription ?? undefined,
          reasonCategory: fd.get("reasonCategory"),
          justification: fd.get("justification"),
        }),
      { slots: ["reasonCategory", "justification"], onOk: () => form.reset() },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <SelectField
        label="Exame previsto a dispensar"
        name="procedure"
        required
        options={options}
      />
      <SelectField
        label="Motivo da dispensa"
        name="reasonCategory"
        required
        options={WAIVER_REASON_OPTIONS}
        error={feedback.fields.reasonCategory}
      />
      <TextAreaField
        label="Justificativa técnica (mínimo de 15 caracteres; sem resultado, diagnóstico ou CID)"
        name="justification"
        required
        rows={3}
        error={feedback.fields.justification}
      />
      <SubmitButton pending={pending} label="Registrar dispensa como médico" />
    </form>
  );
}

/** Revoga uma dispensa (nova linha com justificativa; a dispensa original fica no histórico). */
export function RevokeWaiverForm({
  examId,
  waiverId,
}: {
  examId: string;
  waiverId: string;
}) {
  const { pending, feedback, run } = useSubmit();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () =>
        revokeProcedureWaiverAction(examId, waiverId, {
          justification: fd.get("justification"),
        }),
      { slots: ["justification"] },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <FormError message={feedback.formError} details={feedback.details} />
      <TextField
        label="Motivo da revogação (mínimo de 15 caracteres)"
        name="justification"
        required
        error={feedback.fields.justification}
      />
      <SubmitButton pending={pending} label="Revogar dispensa" />
    </form>
  );
}

export function GenerateAsoButton({ examId }: { examId: string }) {
  const { pending, feedback, run } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => generateAsoDocumentAction(examId));
      }}
      className="flex flex-col gap-2"
    >
      <FormError message={feedback.formError} details={feedback.details} />
      <SubmitButton pending={pending} label="Gerar prévia do ASO" />
    </form>
  );
}

/** O responsável confirma, com justificativa, a empresa de origem de exame antigo (MED-07). */
export function CompanyOriginForm({ examId }: { examId: string }) {
  const { pending, feedback, run } = useSubmit();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () =>
        confirmExamCompanyOriginAction(examId, {
          justification: fd.get("justification"),
        }),
      { slots: ["justification"] },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <TextField
        label="Como foi comprovado que o exame foi feito na empresa atual do funcionário"
        name="justification"
        required
        error={feedback.fields.justification}
      />
      <SubmitButton pending={pending} label="Confirmar empresa de origem" />
    </form>
  );
}

/** O médico examinador, pela conta vinculada, confirma apto ou inapto para "apto com restrição". */
export function ExaminerConclusionForm({ examId }: { examId: string }) {
  const { pending, feedback, run } = useSubmit();
  const errorId = useId();
  const conclusionError = feedback.fields.conclusion;
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () => confirmExaminerConclusionAction(examId, { conclusion: fd.get("conclusion") }),
      { slots: ["conclusion"] },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <fieldset
        className="flex gap-4 text-sm"
        aria-invalid={conclusionError ? true : undefined}
        aria-describedby={conclusionError ? errorId : undefined}
      >
        <legend className="mb-1 font-semibold">Conclusão para o ASO</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="conclusion" value="fit" required /> Apto para a função
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="conclusion" value="unfit" /> Inapto para a função
        </label>
      </fieldset>
      <FieldError id={errorId} message={conclusionError} />
      <SubmitButton pending={pending} label="Confirmar como médico examinador" />
    </form>
  );
}
