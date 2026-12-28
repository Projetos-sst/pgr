"use client";

import { useId, type FormEvent } from "react";

import {
  PROCEDURE_RESULT_INTERPRETATION_LABELS,
  PROCEDURE_RESULT_INTERPRETATIONS,
  PROCEDURE_RESULT_STATUS_LABELS,
  PROCEDURE_RESULT_STATUSES,
  type ProcedureResultInterpretation,
  type ProcedureResultStatus,
} from "@/shared/domains/medicine/aso";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  SPECIFIC_ACTIVITIES,
  SPECIFIC_APTITUDE_RESULT_LABELS,
  SPECIFIC_APTITUDE_RESULTS,
  type SpecificActivityCode,
  type SpecificAptitudeResult,
} from "@/shared/domains/medicine/specific-aptitudes";
import {
  addExamProcedureAction,
  confirmExamCompanyOriginAction,
  confirmExaminerConclusionAction,
  generateAsoDocumentAction,
  putSpecificAptitudesAction,
  recordProcedureReuseAction,
  recordProcedureWaiverAction,
  removeExamProcedureAction,
  revokeProcedureReuseAction,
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
    resultInterpretation: "Interpretação do resultado",
    reasonCategory: "Motivo da dispensa",
    normativeRef: "Exceção da NR-7",
    sourceProcedureId: "Complementar anterior",
    justification: "Justificativa",
    conclusion: "Conclusão para o ASO",
  },
});

const useSubmit = () => useActionFeedback({ describe: describeAsoPath });

const RESULT_STATUS_OPTIONS = PROCEDURE_RESULT_STATUSES.map((value) => ({
  value,
  label: PROCEDURE_RESULT_STATUS_LABELS[value],
}));
const INTERPRETATION_OPTIONS = [
  { value: "", label: "Não informada" },
  ...PROCEDURE_RESULT_INTERPRETATIONS.map((value) => ({
    value,
    label: PROCEDURE_RESULT_INTERPRETATION_LABELS[value],
  })),
];

/**
 * Registra um exame complementar realizado: código da Tabela 27, data, se o resultado já está
 * disponível (NOB-110) e, com resultado disponível, a interpretação normal/alterado (dado clínico,
 * fora do ASO). Sem o resultado clínico em si.
 */
/**
 * `canInterpret`: a conta é o examinador do exame ou o coordenador do PCMSO em vigor (só orienta a
 * tela; servidor e banco conferem). A equipe registra o complementar sem interpretação.
 */
export function ProcedureForm({
  examId,
  canInterpret = false,
}: {
  examId: string;
  canInterpret?: boolean;
}) {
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
          ...(canInterpret
            ? { resultInterpretation: fd.get("resultInterpretation") || null }
            : {}),
        }),
      {
        slots: [
          "code",
          "otherDescription",
          "performedAt",
          "resultStatus",
          "resultInterpretation",
        ],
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
      {canInterpret ? (
        <SelectField
          label="Interpretação do resultado (só com resultado disponível; dado clínico, fora do ASO)"
          name="resultInterpretation"
          defaultValue=""
          options={INTERPRETATION_OPTIONS}
          error={feedback.fields.resultInterpretation}
        />
      ) : null}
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

/**
 * Interpretação do resultado disponível (normal/alterado), dado clínico que nunca vai para o ASO.
 * Alterado vira a única pendência clínica liberável do ASO de clínica externa (NOB-163, P4).
 */
export function ProcedureInterpretationButtons({
  examId,
  procedureId,
  current,
}: {
  examId: string;
  procedureId: string;
  current: ProcedureResultInterpretation | null;
}) {
  const { pending, feedback, run } = useSubmit();
  const options: { value: ProcedureResultInterpretation | null; label: string }[] = [
    { value: "normal", label: "Marcar normal" },
    { value: "altered", label: "Marcar alterado" },
    { value: null, label: "Limpar interpretação" },
  ];
  return (
    <span className="inline-flex items-center gap-2">
      <FormError message={feedback.formError} details={feedback.details} />
      {options
        .filter((o) => o.value !== current)
        .map((o) => (
          <button
            key={o.label}
            type="button"
            disabled={pending}
            className="text-xs underline disabled:opacity-50"
            onClick={() =>
              run(() =>
                setExamProcedureResultStatusAction(examId, procedureId, {
                  resultInterpretation: o.value,
                }),
              )
            }
          >
            {o.label}
          </button>
        ))}
    </span>
  );
}

export type WaivableProcedure = {
  procedureCode: string;
  otherDescription: string | null;
  label: string;
};

/**
 * Dispensa de complementar previsto por EXCEÇÃO DA NR-7 (lista fechada): só o médico responsável
 * pelo PCMSO em vigor, pela conta vinculada (o servidor e o banco conferem). O examinador não
 * dispensa (NR-7 7.5.4 d).
 */
export function ProcedureWaiverForm({
  examId,
  procedures,
  exceptions,
}: {
  examId: string;
  procedures: WaivableProcedure[];
  exceptions: { id: string; label: string; guidance: string }[];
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
          reasonCategory: "normative_exception",
          normativeRef: fd.get("normativeRef"),
          justification: fd.get("justification"),
        }),
      { slots: ["normativeRef", "justification"], onOk: () => form.reset() },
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
        label="Exceção prevista na NR-7"
        name="normativeRef"
        required
        options={exceptions.map((e) => ({ value: e.id, label: e.label }))}
        error={feedback.fields.normativeRef}
      />
      <ul className="text-text-subtle list-disc pl-5 text-xs">
        {exceptions.map((e) => (
          <li key={e.id}>{e.guidance}</li>
        ))}
      </ul>
      <TextAreaField
        label="Justificativa técnica (mínimo de 15 caracteres; sem resultado, diagnóstico ou CID)"
        name="justification"
        required
        rows={3}
        error={feedback.fields.justification}
      />
      <SubmitButton
        pending={pending}
        label="Registrar dispensa como médico responsável pelo PCMSO"
      />
    </form>
  );
}

export type ReuseCandidateOption = { sourceProcedureId: string; label: string };

/**
 * Aceite do aproveitamento de complementar anterior no admissional (NR-7 7.5.17, a critério do
 * médico responsável): só o médico responsável pelo PCMSO em vigor, pela conta vinculada. Nunca
 * automático; "mesma empresa" é decisão do produto (MED-07).
 */
export function ProcedureReuseForm({
  examId,
  candidates,
}: {
  examId: string;
  candidates: ReuseCandidateOption[];
}) {
  const { pending, feedback, run } = useSubmit();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(
      () =>
        recordProcedureReuseAction(examId, {
          sourceProcedureId: fd.get("sourceProcedureId"),
          justification: fd.get("justification"),
        }),
      { slots: ["sourceProcedureId", "justification"], onOk: () => form.reset() },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <SelectField
        label="Complementar anterior a aproveitar"
        name="sourceProcedureId"
        required
        options={candidates.map((c) => ({ value: c.sourceProcedureId, label: c.label }))}
        error={feedback.fields.sourceProcedureId}
      />
      <TextAreaField
        label="Justificativa do aceite (mínimo de 15 caracteres; sem resultado, diagnóstico ou CID)"
        name="justification"
        required
        rows={3}
        error={feedback.fields.justification}
      />
      <SubmitButton
        pending={pending}
        label="Aceitar aproveitamento como médico responsável pelo PCMSO"
      />
    </form>
  );
}

/** Revoga um aceite de aproveitamento (nova linha com justificativa; o aceite fica no histórico). */
export function RevokeReuseForm({
  examId,
  reuseId,
}: {
  examId: string;
  reuseId: string;
}) {
  const { pending, feedback, run } = useSubmit();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () =>
        revokeProcedureReuseAction(examId, reuseId, {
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
      <SubmitButton pending={pending} label="Revogar aproveitamento" />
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

export type SpecificAptitudeValue = {
  activityCode: string;
  result: SpecificAptitudeResult;
  notes: string | null;
};

/**
 * Aptidões para atividades específicas (NR-7 7.5.19.2; NOB-110): só o médico examinador deste
 * exame registra (servidor e banco conferem de novo). O conjunto enviado substitui o anterior;
 * deixar "não avaliada" retira a aptidão. A conclusão geral não é derivada daqui.
 */
export function SpecificAptitudesForm({
  examId,
  current,
  required,
}: {
  examId: string;
  current: readonly SpecificAptitudeValue[];
  required: readonly SpecificActivityCode[];
}) {
  const { pending, feedback, run } = useSubmit();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const aptitudes = SPECIFIC_ACTIVITIES.flatMap((activity) => {
      const result = String(fd.get(`result_${activity.code}`) ?? "");
      if (!result) return [];
      const notes = String(fd.get(`notes_${activity.code}`) ?? "").trim();
      return [{ activityCode: activity.code, result, notes: notes || null }];
    });
    run(() => putSpecificAptitudesAction(examId, { aptitudes }));
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      {SPECIFIC_ACTIVITIES.map((activity) => {
        const value = current.find((a) => a.activityCode === activity.code);
        const isRequired = required.includes(activity.code);
        return (
          <fieldset
            key={activity.code}
            className="flex flex-col gap-2 rounded-lg border border-white/50 p-3"
          >
            <legend className="text-text font-semibold">
              {activity.label} ({activity.reference})
              {isRequired ? " · exigida pelo plano aprovado" : ""}
            </legend>
            <SelectField
              label="Aptidão"
              name={`result_${activity.code}`}
              defaultValue={value?.result ?? ""}
              emptyLabel="Não avaliada"
              options={SPECIFIC_APTITUDE_RESULTS.map((result) => ({
                value: result,
                label: SPECIFIC_APTITUDE_RESULT_LABELS[result],
              }))}
            />
            <TextField
              label="Observação (opcional, sem diagnóstico; não vai ao ASO)"
              name={`notes_${activity.code}`}
              defaultValue={value?.notes ?? ""}
              isFullWidth
            />
          </fieldset>
        );
      })}
      <SubmitButton pending={pending} label="Registrar aptidões como médico examinador" />
    </form>
  );
}
