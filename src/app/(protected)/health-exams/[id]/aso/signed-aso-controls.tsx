"use client";

import { useState, type FormEvent } from "react";

import {
  describeDivergence,
  docAptitudeFieldName,
  docSpecificAptitudesFromForm,
  EXTERNAL_ASO_ATTESTATION_LABEL,
  type ExternalAsoDivergence,
  type ExternalConferenceExamView,
  type ExternalReleaseKind,
} from "@/shared/domains/medicine/aso-external-conference";
import { ASO_SIGNED_EXAMINER_RECORD_MISSING_MESSAGE } from "@/shared/domains/medicine/aso-clinical-record";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  ASO_SIGNATURE_METHOD_LABELS,
  ASO_SIGNATURE_METHODS,
  ASO_SIGNED_CONCLUSION_LABELS,
  ASO_SIGNED_ORIGIN_LABELS,
  ASO_SIGNED_ORIGINS,
  ASO_VERIFICATION_HINTS,
  type AsoSignatureMethodValue,
  type AsoSignedOriginValue,
} from "@/shared/domains/medicine/aso-signed";
import {
  SPECIFIC_ACTIVITIES,
  SPECIFIC_APTITUDE_RESULT_LABELS,
  SPECIFIC_APTITUDE_RESULTS,
  type SpecificActivityCode,
} from "@/shared/domains/medicine/specific-aptitudes";
import { EXAM_TYPE_LABELS, EXAM_TYPES } from "@/shared/domains/pgr/health-exams";
import {
  getSignedAsoDownloadAction,
  previewExternalConferenceAction,
  recordExternalReleaseAction,
  registerSignedAsoAction,
  revokeExternalReleaseAction,
} from "@/shared/server/actions/medicine/aso";

import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

export type PreviewOption = { id: string; version: number };

const describeSignedAsoPath = pathDescriber({
  fields: {
    origin: "Origem do documento assinado",
    previewDocumentId: "Prévia do sistema que foi assinada",
    signatureMethod: "Método de assinatura",
    verificationReference: "Conferência da assinatura",
    signerName: "Médico que assinou",
    signerRegistration: "CRM do signatário",
    signerUf: "UF do CRM",
    conclusion: "Conclusão no documento",
    signedOn: "Data da assinatura",
    replacesId: "Documento vigente substituído",
    replaceReason: "Motivo da substituição",
    docWorkerName: "Nome do trabalhador no documento",
    docWorkerCpf: "CPF do trabalhador no documento",
    docCompanyCnpj: "CNPJ ou CAEPF da empresa no documento",
    docExamType: "Tipo de exame no documento",
    docExamDate: "Data do exame no documento",
  },
});

const EXTERNAL_DOC_SLOTS = [
  "docWorkerName",
  "docWorkerCpf",
  "docCompanyCnpj",
  "docExamType",
  "docExamDate",
] as const;

type ConferenceResult = {
  divergences: ExternalAsoDivergence[];
  /** Avisos que não bloqueiam (ex.: nome do examinador diferente com CRM/UF conferindo). */
  warnings?: { field: string; message: string }[];
  /** Exame clínico remoto ou sem modalidade: recusa não liberável. */
  modalityProblem?: string | null;
  canRegister: boolean;
  clinicalReleaseRequired: boolean;
};

/** Campos da conferência prévia, lidos do formulário (o que a equipe digitou do documento). */
function conferencePayload(data: FormData) {
  const text = (key: string) => {
    const value = data.get(key);
    return typeof value === "string" ? value : "";
  };
  return {
    docWorkerName: text("docWorkerName"),
    docWorkerCpf: text("docWorkerCpf"),
    docCompanyCnpj: text("docCompanyCnpj"),
    docExamType: text("docExamType"),
    docExamDate: text("docExamDate"),
    signerName: text("signerName"),
    signerRegistration: text("signerRegistration"),
    signerUf: text("signerUf"),
    conclusion: text("conclusion"),
    // Aptidões específicas como impressas no documento (NR-7 7.5.19.2; NOB-110).
    docSpecificAptitudes: docSpecificAptitudesFromForm(text),
  };
}

/**
 * Resultado da conferência de 6 campos: cadastro (inclusive a conclusão e complementar previsto
 * pendente) bloqueia; resultado alterado é pendência clínica que exige liberação do coordenador.
 */
function ConferencePanel({ result }: { result: ConferenceResult }) {
  const warnings = result.warnings ?? [];
  const warningList = warnings.length ? (
    <ul className="list-disc rounded-lg bg-slate-50 p-3 pl-8 text-slate-800">
      {warnings.map((w) => (
        <li key={w.field}>Aviso: {w.message}</li>
      ))}
    </ul>
  ) : null;
  const modality = result.modalityProblem ? (
    <p className="rounded-lg bg-red-50 p-3 font-semibold text-red-900">
      {result.modalityProblem}
    </p>
  ) : null;
  if (!result.divergences.length)
    return (
      <div role="status" className="flex flex-col gap-2">
        {modality}
        {modality ? null : (
          <p className="rounded-lg bg-emerald-50 p-3 text-emerald-900">
            Os 6 campos do documento conferem com o exame e não há pendência clínica.
          </p>
        )}
        {warningList}
      </div>
    );
  const registration = result.divergences.filter((d) => d.kind === "registration");
  const clinical = result.divergences.filter((d) => d.kind === "clinical");
  return (
    <div role="status" className="flex flex-col gap-2">
      {modality}
      {registration.length ? (
        <div className="rounded-lg bg-red-50 p-3 text-red-900">
          <p className="font-semibold">
            O documento não confere com o exame: o registro será recusado. Corrija o
            cadastro do exame ou confira o que está impresso no documento.
          </p>
          <ul className="list-disc pl-5">
            {registration.map((d) => (
              <li key={`${d.field}-${d.found}`}>{describeDivergence(d)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {clinical.length ? (
        <div className="rounded-lg bg-amber-50 p-3 text-amber-900">
          <p className="font-semibold">
            Pendência clínica (complementar alterado ou sem interpretação): o registro é
            aceito, mas o ASO só vale depois da análise e da liberação pelo coordenador do
            PCMSO em vigor — ou, se o coordenador for o próprio examinador signatário, da
            avaliação registrada por ele, pela conta dele.
          </p>
          <ul className="list-disc pl-5">
            {clinical.map((d) => (
              <li key={`${d.field}-${d.expected}`}>{describeDivergence(d)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {warningList}
    </div>
  );
}

/** Valor do exame ao lado do campo, só para comparação (nunca preenche o campo). */
function ExamValue({ value }: { value: string }) {
  return <p className="text-text-subtle -mt-2 text-xs">No exame: {value}</p>;
}

/**
 * Registro do ASO assinado (NOB-163). O sistema não assina: guarda o PDF assinado, o método e a
 * conferência feita. Fluxo A (examinador, a partir da prévia) ou fluxo B (clínica externa). Com
 * documento vigente, o novo registro é uma substituição, com motivo.
 */
export function SignedAsoForm({
  examId,
  previews,
  currentId,
  examFacts = null,
  requiredSpecificActivities = [],
  examinerRecordMissing = false,
}: {
  examId: string;
  previews: PreviewOption[];
  currentId: string | null;
  /**
   * NOB-110 (F2b): o médico examinador ainda não registrou o atendimento no prontuário. O registro
   * do fluxo A fica indisponível, com o motivo e o atalho (o servidor e o banco recusam de novo).
   */
  examinerRecordMissing?: boolean;
  /** Atividades críticas do plano aprovado: a aptidão precisa constar no ASO externo. */
  requiredSpecificActivities?: readonly SpecificActivityCode[];
  /** Dados do exame para comparar com o ASO externo (`null` quando a leitura falhou). */
  examFacts?: ExternalConferenceExamView | null;
}) {
  const { pending, feedback, run } = useActionFeedback({
    describe: describeSignedAsoPath,
  });
  const check = useActionFeedback({ describe: describeSignedAsoPath });
  const [conference, setConference] = useState<ConferenceResult | null>(null);
  const fields = feedback.fields;
  // Só a prévia mais recente vira ASO oficial (o servidor confere de novo, com o SHA-256 da
  // composição atual); as anteriores ficam no histórico de versões arquivadas.
  const latest = previews.reduce<PreviewOption | null>(
    (best, p) => (best && best.version >= p.version ? best : p),
    null,
  );
  const [origin, setOrigin] = useState<AsoSignedOriginValue | "">("");
  const [method, setMethod] = useState<AsoSignatureMethodValue | "">("");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (currentId) data.set("replacesId", currentId);
    // Só os campos visíveis recebem o erro no próprio campo; os demais vão ao resumo.
    const slots = [
      "origin",
      "signatureMethod",
      "verificationReference",
      "signerName",
      "signerRegistration",
      "signerUf",
      "conclusion",
      "signedOn",
      ...(origin === "examiner" ? ["previewDocumentId"] : []),
      ...(origin === "external_clinic" ? EXTERNAL_DOC_SLOTS : []),
      ...(currentId ? ["replaceReason"] : []),
    ];
    run(
      async () => {
        // Fluxo B: confere os 6 campos antes de enviar o PDF; divergência de cadastro não é enviada.
        if (origin === "external_clinic") {
          const result = await previewExternalConferenceAction(
            examId,
            conferencePayload(data),
          );
          if (!result.ok) return result;
          setConference(result.data);
          if (!result.data.canRegister)
            return {
              ok: false as const,
              error: {
                message:
                  result.data.modalityProblem ??
                  "O documento não confere com o exame: veja as divergências abaixo. Nada foi registrado.",
              },
            };
        }
        return registerSignedAsoAction(examId, data);
      },
      {
        slots,
        onOk: () => {
          form.reset();
          setOrigin("");
          setMethod("");
          setConference(null);
        },
      },
    );
  }

  function onCheck(form: HTMLFormElement | null) {
    if (!form) return;
    const payload = conferencePayload(new FormData(form));
    check.run(() => previewExternalConferenceAction(examId, payload), {
      slots: [...EXTERNAL_DOC_SLOTS, "conclusion"],
      refresh: false,
      onOk: (result) => setConference(result.data),
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <SelectField
        label="Origem do documento assinado"
        name="origin"
        required
        value={origin}
        onChange={(v) => setOrigin(v as AsoSignedOriginValue | "")}
        options={ASO_SIGNED_ORIGINS.map((value) => ({
          value,
          label: ASO_SIGNED_ORIGIN_LABELS[value],
        }))}
        error={fields.origin}
      />
      {origin === "examiner" ? (
        <>
          <SelectField
            label="Prévia do sistema que foi assinada"
            name="previewDocumentId"
            required
            options={
              latest
                ? [
                    {
                      value: latest.id,
                      label: `Prévia versão ${latest.version} (a mais recente)`,
                    },
                  ]
                : []
            }
            emptyLabel={latest ? undefined : "Gere uma prévia antes"}
            error={fields.previewDocumentId}
          />
          <p className="text-text-subtle text-xs">
            Só a prévia mais recente, ainda igual aos dados do exame, pode ser registrada
            como assinada. O examinador assina a versão para assinatura dela (link em
            “Versões arquivadas”). Se o exame mudou depois dela, gere uma nova prévia.
          </p>
          {examinerRecordMissing ? (
            <p role="note" className="rounded-lg bg-amber-50 p-3 text-amber-900">
              {ASO_SIGNED_EXAMINER_RECORD_MISSING_MESSAGE}{" "}
              <a className="underline" href={`/health-exams/${examId}/clinical-record`}>
                Abrir o prontuário do exame
              </a>
            </p>
          ) : null}
        </>
      ) : null}
      <SelectField
        label="Método de assinatura"
        name="signatureMethod"
        required
        value={method}
        onChange={(v) => setMethod(v as AsoSignatureMethodValue | "")}
        options={ASO_SIGNATURE_METHODS.map((value) => ({
          value,
          label: ASO_SIGNATURE_METHOD_LABELS[value],
        }))}
        error={fields.signatureMethod}
      />
      <TextField
        label="Conferência da assinatura"
        name="verificationReference"
        required
        placeholder={method ? ASO_VERIFICATION_HINTS[method] : "Escolha o método"}
        error={fields.verificationReference}
      />
      {origin === "external_clinic" ? (
        <fieldset className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3">
          <legend className="text-text px-1 text-sm font-semibold">
            Conferência de 6 campos: digite como está impresso no ASO externo
          </legend>
          <p className="text-text-subtle text-xs">
            Os valores do exame aparecem ao lado só para comparação: o sistema não
            preenche o documento por você. Qualquer divergência no trabalhador, CPF,{" "}
            {examFacts?.companyRegistrationLabel ?? "CNPJ"}, tipo, data ou examinador
            impede o registro.
          </p>
          <TextField
            label="Nome do trabalhador (no documento)"
            name="docWorkerName"
            required
            error={fields.docWorkerName ?? check.feedback.fields.docWorkerName}
          />
          {examFacts ? <ExamValue value={examFacts.workerName} /> : null}
          <TextField
            label="CPF do trabalhador (no documento)"
            name="docWorkerCpf"
            required
            isMono
            error={fields.docWorkerCpf ?? check.feedback.fields.docWorkerCpf}
          />
          {examFacts ? <ExamValue value={examFacts.workerCpfMasked} /> : null}
          <TextField
            label="CNPJ ou CAEPF da empresa (no documento)"
            name="docCompanyCnpj"
            required
            isMono
            error={fields.docCompanyCnpj ?? check.feedback.fields.docCompanyCnpj}
          />
          {examFacts ? (
            <ExamValue
              value={
                examFacts.companyCnpj
                  ? `${examFacts.companyRegistrationLabel ?? "CNPJ"} ${examFacts.companyCnpj}`
                  : "empresa sem a inscrição escolhida (CNPJ ou CAEPF) cadastrada"
              }
            />
          ) : null}
          <SelectField
            label="Tipo de exame (no documento)"
            name="docExamType"
            required
            options={EXAM_TYPES.map((value) => ({
              value,
              label: EXAM_TYPE_LABELS[value],
            }))}
            error={fields.docExamType ?? check.feedback.fields.docExamType}
          />
          {examFacts ? <ExamValue value={examFacts.examTypeLabel} /> : null}
          <TextField
            label="Data do exame (no documento)"
            name="docExamDate"
            type="date"
            required
            error={fields.docExamDate ?? check.feedback.fields.docExamDate}
          />
          {examFacts ? <ExamValue value={examFacts.examDate} /> : null}
        </fieldset>
      ) : null}
      {origin === "external_clinic" ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-text font-semibold">
            Aptidões específicas no documento (NR-7 7.5.19.2)
          </legend>
          <p className="text-text-subtle text-xs">
            Informe como impresso no ASO externo. As marcadas como exigidas são atividades
            críticas do plano aprovado: sem elas o documento não é registrado.
          </p>
          {SPECIFIC_ACTIVITIES.map((activity) => {
            const required = requiredSpecificActivities.includes(activity.code);
            return (
              <SelectField
                key={activity.code}
                label={`${activity.label} (${activity.reference})${required ? " · exigida pelo plano" : ""}`}
                name={docAptitudeFieldName(activity.code)}
                required={required}
                emptyLabel={required ? "Selecione" : "Não consta no documento"}
                options={SPECIFIC_APTITUDE_RESULTS.map((value) => ({
                  value,
                  label: SPECIFIC_APTITUDE_RESULT_LABELS[value],
                }))}
              />
            );
          })}
        </fieldset>
      ) : null}
      <TextField
        label="Médico que assinou (como consta no documento)"
        name="signerName"
        required
        error={fields.signerName}
      />
      <TextField
        label="CRM do signatário"
        name="signerRegistration"
        required
        isMono
        error={fields.signerRegistration}
      />
      <TextField
        label="UF do CRM"
        name="signerUf"
        required
        placeholder="MA"
        error={fields.signerUf}
      />
      {origin === "external_clinic" && examFacts ? (
        <ExamValue
          value={
            examFacts.examiner
              ? `${examFacts.examiner.name} · CRM ${examFacts.examiner.crm}/${examFacts.examiner.uf ?? "sem UF"}`
              : "examinador não registrado no exame"
          }
        />
      ) : null}
      <SelectField
        label="Conclusão no documento"
        name="conclusion"
        required
        options={(["fit", "unfit"] as const).map((value) => ({
          value,
          label: ASO_SIGNED_CONCLUSION_LABELS[value],
        }))}
        error={fields.conclusion ?? check.feedback.fields.conclusion}
      />
      {origin === "external_clinic" && examFacts ? (
        <ExamValue value={`${examFacts.aptitudeLabel} (aptidão registrada)`} />
      ) : null}
      {origin === "external_clinic" ? (
        <div className="flex flex-col gap-2">
          <FormError
            message={check.feedback.formError}
            details={check.feedback.details}
          />
          <button
            type="button"
            disabled={check.pending}
            onClick={(e) => onCheck(e.currentTarget.form)}
            className="text-primary self-start text-sm font-semibold underline disabled:opacity-60"
          >
            {check.pending ? "Conferindo…" : "Conferir com o exame"}
          </button>
          {conference ? <ConferencePanel result={conference} /> : null}
        </div>
      ) : null}
      <TextField
        label="Data da assinatura"
        name="signedOn"
        type="date"
        required
        error={fields.signedOn}
      />
      {currentId ? (
        <TextAreaField
          label="Motivo da substituição do documento vigente"
          name="replaceReason"
          required
          rows={2}
          error={fields.replaceReason}
        />
      ) : null}
      <label className="text-text block text-sm font-semibold">
        PDF assinado (até 25 MB)
        <input
          type="file"
          name="file"
          accept="application/pdf"
          required
          className="mt-1 block text-sm"
        />
      </label>
      <SubmitButton
        pending={pending}
        disabled={origin === "examiner" && examinerRecordMissing}
        label={currentId ? "Registrar substituição" : "Registrar ASO assinado"}
      />
    </form>
  );
}

/** Abre o PDF por URL assinada curta. */
export function DownloadSignedAsoButton({ id }: { id: string }) {
  const { pending, feedback, run } = useActionFeedback();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className="text-primary text-xs font-semibold underline disabled:opacity-60"
        onClick={() =>
          run(() => getSignedAsoDownloadAction(id), {
            refresh: false,
            onOk: (result) =>
              window.open(result.data.url, "_blank", "noopener,noreferrer"),
          })
        }
      >
        {pending ? "Abrindo…" : "Baixar PDF"}
      </button>
      {feedback.formError ? (
        <span role="alert" className="text-xs text-red-700">
          {feedback.formError}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Liberação clínica do ASO externo (NOB-163, P4): só renderizada para o coordenador do PCMSO em
 * vigor (o servidor confere de novo). A conclusão continua sendo do médico examinador. Quando o
 * coordenador é o próprio examinador signatário (`examiner_attestation`), registra a avaliação dos
 * resultados por ele — nunca muda a conclusão nem a autoria.
 */
export function ExternalReleaseForm({
  examId,
  signedId,
  wording,
  kind = "coordinator_release",
  reviewedFingerprint,
}: {
  examId: string;
  signedId: string;
  wording: string;
  kind?: ExternalReleaseKind;
  /** A1: impressão digital do conjunto de complementares que esta tela mostrou. */
  reviewedFingerprint: string | null;
}) {
  const attestation = kind === "examiner_attestation";
  const { pending, feedback, run } = useActionFeedback();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(
      () =>
        recordExternalReleaseAction(examId, signedId, {
          justification: fd.get("justification"),
          reviewedFingerprint: fd.get("reviewedFingerprint"),
        }),
      { slots: ["justification"], onOk: () => form.reset() },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <FormError message={feedback.formError} details={feedback.details} />
      <input type="hidden" name="reviewedFingerprint" value={reviewedFingerprint ?? ""} />
      <p className="text-text-subtle text-xs">{wording}</p>
      <TextAreaField
        label={
          attestation
            ? "Avaliação dos resultados (mínimo de 15 caracteres)"
            : "Justificativa da liberação clínica (mínimo de 15 caracteres)"
        }
        name="justification"
        required
        rows={2}
        error={feedback.fields.justification}
      />
      <SubmitButton
        pending={pending}
        label={attestation ? EXTERNAL_ASO_ATTESTATION_LABEL : "Liberar pendência clínica"}
      />
    </form>
  );
}

export function RevokeExternalReleaseForm({
  examId,
  signedId,
  releaseId,
}: {
  examId: string;
  signedId: string;
  releaseId: string;
}) {
  const { pending, feedback, run } = useActionFeedback();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () =>
        revokeExternalReleaseAction(examId, signedId, releaseId, {
          justification: fd.get("justification"),
        }),
      { slots: ["justification"] },
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <FormError message={feedback.formError} details={feedback.details} />
      <TextField
        label="Motivo da revogação da liberação (mínimo de 15 caracteres)"
        name="justification"
        required
        error={feedback.fields.justification}
      />
      <SubmitButton pending={pending} label="Revogar liberação" />
    </form>
  );
}
