import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { formatCivilDate, formatInstantDate } from "@/shared/dates";
import { signedVersionLifecycle } from "@/shared/domains/documents/lifecycle";
import {
  ASO_WAIVER_BASIS_LABELS,
  ASO_WAIVER_REASON_LABELS,
  ASO_WAIVER_WITHOUT_EFFECT_LABEL,
  getNormativeException,
  NORMATIVE_EXCEPTIONS,
  PROCEDURE_RESULT_INTERPRETATION_LABELS,
  PROCEDURE_RESULT_INTERPRETATION_NOT_INFORMED,
  PROCEDURE_RESULT_STATUS_LABELS,
  procedureLabel,
  REUSE_CANDIDATE_LABEL,
  REUSE_SAME_COMPANY_SOURCE,
  type AsoContent,
  type PlannedComplementaryState,
} from "@/shared/domains/medicine/aso";
import {
  CLINICAL_RECORD_STATUS_LABELS,
  EXAMINER_CLINICAL_RECORD_MISSING_CODE,
  EXAMINER_CLINICAL_RECORD_REFERENCE,
  type ClinicalRecordStatus,
} from "@/shared/domains/medicine/aso-clinical-record";
import {
  ASO_DELIVERY_EVIDENCE_LABELS,
  ASO_DELIVERY_METHOD_LABELS,
  ASO_DELIVERY_STATE_LABELS,
  ASO_EVIDENCE_REVIEW_METHOD_LABELS,
  ASO_EVIDENCE_REVIEW_RESULT_LABELS,
} from "@/shared/domains/medicine/aso-delivery";
import {
  ASO_SIGNATURE_METHOD_LABELS,
  ASO_SIGNED_CONCLUSION_LABELS,
  ASO_SIGNED_NOT_COMPARABLE_MESSAGE,
  ASO_SIGNED_REUSE_NOT_COMPARABLE_MESSAGE,
  ASO_SIGNED_OUTDATED_MESSAGE,
  ASO_SIGNED_ORIGIN_LABELS,
  currentSignedAso,
} from "@/shared/domains/medicine/aso-signed";
import {
  describeDivergence,
  EXTERNAL_ASO_LEGACY_MESSAGE,
  externalNotEffectiveDeliveryMessage,
  EXTERNAL_ASO_PENDING_MESSAGE,
  EXTERNAL_ASO_REVIEW_PENDING_MESSAGE,
  EXTERNAL_ASO_RESULT_PENDING_MESSAGE,
  EXTERNAL_RELEASE_SUPERSEDED_MESSAGE,
  externalReleaseWording,
  formatCnpj,
} from "@/shared/domains/medicine/aso-external-conference";
import {
  getSpecificActivity,
  SPECIFIC_ACTIVITY_REFERENCE,
  SPECIFIC_APTITUDE_RESULT_LABELS,
} from "@/shared/domains/medicine/specific-aptitudes";
import { EXAM_TYPE_LABELS } from "@/shared/domains/pgr/health-exams";
import { getHealthExamAction } from "@/shared/server/actions/pgr/health-exams";
import {
  getAsoDocumentAction,
  getAsoReadinessAction,
  listAsoDocumentsAction,
  listExaminerConclusionsAction,
  listAsoDeliveriesAction,
  listExamProceduresAction,
  listProcedureReusesAction,
  listProcedureWaiversAction,
  listSignedAsosAction,
  canActAsPcmsoCoordinatorAction,
  canReleaseExternalAsoAction,
  canInterpretProcedureResultsAction,
  getExternalConferenceExamAction,
  getSpecificAptitudesAction,
  canRecordSpecificAptitudesAction,
} from "@/shared/server/actions/medicine/aso";

import { getS2220ForSignedAsoAction } from "@/shared/server/actions/esocial/s2220";
import { AUDIOMETRY_PROCEDURE_CODE } from "@/shared/domains/esocial/s2220";

import { DocumentStatusBadge } from "../../../_ui/document-status-badge";
import { PageHeader } from "../../../_ui/list";
import { SectionLoadError } from "../../../_ui/section-load-error";
import {
  CompanyOriginForm,
  ExaminerConclusionForm,
  GenerateAsoButton,
  ProcedureForm,
  ProcedureInterpretationButtons,
  ProcedureResultStatusButton,
  ProcedureReuseForm,
  ProcedureWaiverForm,
  RemoveProcedureButton,
  RevokeReuseForm,
  RevokeWaiverForm,
  SpecificAptitudesForm,
} from "./aso-controls";
import {
  AsoDeliveryEvidenceButton,
  AsoDeliveryForm,
  ReviewAsoEvidenceForm,
  VoidAsoDeliveryForm,
} from "./aso-delivery-controls";
import {
  DownloadSignedAsoButton,
  ExternalReleaseForm,
  RevokeExternalReleaseForm,
  SignedAsoForm,
} from "./signed-aso-controls";
import { S2220Panel } from "./s2220-controls";
import { AnnulledExamBanner } from "../../_components/annulled-exam-banner";

export const dynamic = "force-dynamic";

const STATUS_LABELS = { ok: "OK", warning: "Atenção", missing: "Pendente" } as const;

/**
 * Selo do registro clínico do ASO assinado (NOB-110, F2b). Legado sem registro fica em âmbar, nunca
 * como erro: o documento continua acessível; posterior à assinatura fica em cinza.
 */
const CLINICAL_RECORD_STATUS_CLASSES: Record<ClinicalRecordStatus, string> = {
  present: "text-emerald-800",
  late: "text-slate-600",
  missing: "text-amber-900",
  not_applicable: "text-text-subtle",
};

const PLANNED_STATE_LABELS: Record<PlannedComplementaryState, string> = {
  performed: "Realizado neste exame",
  reused: "Aproveitado de exame anterior nesta empresa, com aceite do médico responsável",
  up_to_date: "Em dia",
  waived: "Dispensado por exceção da NR-7 (médico responsável pelo PCMSO)",
  result_pending: "Realizado, resultado pendente — ASO pendente",
  missing: "Não realizado — ASO pendente",
};

/** Riscos do item c: grupos da v4; v1–v3 (sem grupos) seguem como lista simples. */
function PreviewRisks({ content }: { content: AsoContent }) {
  const groups = (content as Partial<AsoContent>).riskGroups;
  if (groups?.length)
    return (
      <ul className="list-disc pl-5">
        {groups.map((group) => (
          <li key={group.key}>
            <span className="font-semibold">{group.label}:</span>{" "}
            {group.risks.map((r) => r.description).join("; ")}
          </li>
        ))}
      </ul>
    );
  return (
    <ul className="list-disc pl-5">
      {content.risks.map((risk) => (
        <li key={`${risk.agentType}-${risk.description}`}>{risk.description}</li>
      ))}
    </ul>
  );
}

function Preview({
  content,
  version,
  hash,
}: {
  content: AsoContent;
  version: number;
  hash: string;
}) {
  const coordinator = content.coordinator
    ? `${content.coordinator.name} · ${content.coordinator.registration}${
        content.coordinator.rqe ? ` · RQE ${content.coordinator.rqe}` : ""
      }`
    : "Não designado na data do exame.";
  // Campos da v4 (NOB-110); prévias v1–v3 arquivadas não os têm e aparecem como antes.
  const examinerRqe = (content.examiner as Partial<AsoContent["examiner"]>).rqe;
  const modalityLabel = (
    content.procedures.clinical as Partial<AsoContent["procedures"]["clinical"]>
  ).modalityLabel;
  // v6 (F6c1): CNPJ ou CAEPF da inscrição escolhida; prévias v1–v5 só têm o CNPJ.
  const company = content.company as Partial<AsoContent["company"]> & { cnpj?: string };
  const companyRegistration =
    company.registrationType === "caepf"
      ? `CAEPF ${company.registration ?? ""}`
      : `CNPJ ${company.registrationType ? (company.registration ?? "") : (company.cnpj ?? "")}`;
  return (
    <article className="glass-card flex flex-col gap-4 rounded-xl p-5 text-sm">
      <p role="note" className="rounded-lg bg-amber-50 p-3 font-semibold text-amber-900">
        {content.notice}
      </p>
      <header className="flex flex-col gap-1">
        <h2 className="text-text text-base font-semibold">
          ASO {content.examType.label} · prévia versão {version}
        </h2>
        <p className="text-text-subtle text-xs">SHA-256 {hash}</p>
      </header>
      <dl className="text-text-subtle grid gap-2">
        <div>
          <dt className="text-text font-semibold">a) Organização</dt>
          <dd>
            {content.company.razaoSocial} · {companyRegistration}
          </dd>
        </div>
        <div>
          <dt className="text-text font-semibold">b) Empregado</dt>
          <dd>
            {content.employee.fullName} · CPF {content.employee.cpf} · função{" "}
            {content.employee.jobRole}
          </dd>
        </div>
        <div>
          <dt className="text-text font-semibold">c) Riscos</dt>
          <dd>
            <PreviewRisks content={content} />
            {/* Prévias v1 não têm o campo; só a declaração vigente o preenche (NOB-156). */}
            {content.risksAbsence ? (
              <p>
                {content.risksAbsence.statement} Fonte {content.risksAbsence.source.title}{" "}
                — {content.risksAbsence.source.version}
                {content.risksAbsence.declaredBy
                  ? ` · declarada por ${content.risksAbsence.declaredBy}`
                  : ""}{" "}
                em {formatInstantDate(content.risksAbsence.declaredAt)}.
              </p>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-text font-semibold">d) Exames realizados</dt>
          <dd>
            <ul className="list-disc pl-5">
              <li>
                Exame clínico{modalityLabel ? ` (${modalityLabel})` : ""} —{" "}
                {content.procedures.clinical.performedAt}
              </li>
              {content.procedures.complementary.map((p) => (
                <li key={`${p.procedureCode}-${p.performedAt}-${p.description}`}>
                  {p.procedureCode} {p.description} — {p.performedAt}
                </li>
              ))}
            </ul>
          </dd>
        </div>
        <div>
          <dt className="text-text font-semibold">
            {content.conclusion.source === "examiner_account"
              ? "e) Conclusão do médico examinador"
              : "e) Aptidão informada no cadastro do exame (sem conclusão médica no sistema)"}
          </dt>
          <dd>
            {content.conclusion.label}. {content.conclusion.basis}
          </dd>
        </div>
        {content.specificAptitudes?.length ? (
          <div>
            <dt className="text-text font-semibold">
              Aptidões específicas ({SPECIFIC_ACTIVITY_REFERENCE})
            </dt>
            <dd>
              <ul className="list-disc pl-5">
                {content.specificAptitudes.map((a) => (
                  <li key={a.activityCode}>
                    {a.label}: {a.resultLabel} ({a.reference})
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="text-text font-semibold">f) Médico responsável pelo PCMSO</dt>
          <dd>{coordinator}</dd>
        </div>
        <div>
          <dt className="text-text font-semibold">g) Médico examinador</dt>
          <dd>
            {content.examiner.name} · {content.examiner.registration}
            {examinerRqe ? ` · RQE ${examinerRqe}` : ""} · exame em{" "}
            {content.examiner.examDate}. {content.examiner.signature.note}
          </dd>
        </div>
      </dl>
      {content.warnings.length ? (
        <section>
          <h3 className="text-text font-semibold">Avisos registrados na prévia</h3>
          <ul className="text-text-subtle list-disc pl-5">
            {content.warnings.map((w) => (
              <li key={w.code}>
                {w.message} ({w.reference})
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}

/**
 * ASO do exame (NOB-152, NOB-163): conferência da NR-7 7.5.19.1, exames complementares
 * realizados, prévias arquivadas e o ASO assinado (documento oficial) registrado com integridade e
 * conferência. O sistema não assina (MED-12). Observações clínicas do exame nunca aparecem aqui.
 */
export default async function AsoPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const exam = await getHealthExamAction(id);
  if (!exam.ok) notFound();
  const [
    readiness,
    procedures,
    docs,
    conclusions,
    signedDocs,
    deliveries,
    waivers,
    externalExam,
    releaseEligibility,
    reuses,
    coordinatorEligibility,
    interpretEligibility,
    specificAptitudes,
    aptitudeEligibility,
  ] = await Promise.all([
    getAsoReadinessAction(id),
    listExamProceduresAction(id),
    listAsoDocumentsAction(id),
    listExaminerConclusionsAction(id),
    listSignedAsosAction(id),
    listAsoDeliveriesAction(id),
    listProcedureWaiversAction(id),
    getExternalConferenceExamAction(id),
    canReleaseExternalAsoAction(id),
    listProcedureReusesAction(id),
    canActAsPcmsoCoordinatorAction(id),
    canInterpretProcedureResultsAction(id),
    getSpecificAptitudesAction(id),
    canRecordSpecificAptitudesAction(id),
  ]);
  // Aptidões específicas: só o examinador do exame registra (servidor e banco conferem de novo).
  const viewerCanRecordAptitudes = aptitudeEligibility?.ok
    ? aptitudeEligibility.data
    : false;
  // Só orienta a tela: o servidor e a RLS conferem o coordenador em vigor de novo.
  const viewerReleaseKind = releaseEligibility?.ok ? releaseEligibility.data : null;
  const viewerIsCoordinator = viewerReleaseKind !== null;
  // Interpretação do resultado: só o examinador do exame ou o coordenador em vigor (servidor e banco).
  const viewerCanInterpret = interpretEligibility?.ok ? interpretEligibility.data : false;
  const viewerIsPcmsoCoordinator = coordinatorEligibility?.ok
    ? coordinatorEligibility.data
    : false;
  if (!readiness.ok)
    return (
      <div className="flex flex-col gap-3 p-6">
        <p role="alert">{readiness.error.message}</p>
      </div>
    );
  const procedureRows = procedures.ok ? procedures.data : [];
  const planned = readiness.data.planned ?? null;
  // Resultado pendente nunca é dispensado: só o não realizado.
  const waivable = (planned ?? []).filter((p) => p.state === "missing");
  const exceptions = NORMATIVE_EXCEPTIONS.filter((e) =>
    e.examTypes.includes(exam.data.examType),
  ).map((e) => ({
    id: e.id,
    label: `${e.item} — ${e.description}`,
    guidance: `${e.item}: ${e.guidance}`,
  }));
  const reuseCandidates = (planned ?? []).flatMap((p) =>
    p.reuseCandidates.map((c) => ({
      sourceProcedureId: c.sourceProcedureId,
      label: `${p.procedureCode} ${p.label} — realizado em ${formatCivilDate(c.performedAt, "br")}`,
    })),
  );
  const waiverRows = waivers.ok ? waivers.data : [];
  const reuseRows = reuses.ok ? reuses.data : [];
  const docRows = docs.ok ? docs.data : [];
  const latest = docRows[0] ? await getAsoDocumentAction(docRows[0].id) : null;
  const blocking = readiness.data.items.filter((item) => item.severity === "blocking");
  const has = (code: string) => blocking.some((item) => item.code === code);
  // NOB-110 (F2b): o examinador ainda não registrou o atendimento no prontuário (aviso da conferência).
  const examinerRecordMissing = readiness.data.items.some(
    (item) => item.code === EXAMINER_CLINICAL_RECORD_MISSING_CODE,
  );
  const conclusionRows = conclusions.ok ? conclusions.data : [];
  const signedRows = signedDocs.ok ? signedDocs.data : [];
  const currentSigned = currentSignedAso(signedRows);
  // S-2220 (NOB-140): só do ASO assinado vigente; o servidor confere a elegibilidade de novo.
  const s2220 = currentSigned
    ? await getS2220ForSignedAsoAction(id, currentSigned.id)
    : null;
  // Audiometrias do exame e aproveitadas: a ordem (inicial/sequencial) é informada na geração.
  const s2220Audiometries = [
    ...procedureRows
      .filter((p) => p.procedureCode === AUDIOMETRY_PROCEDURE_CODE)
      .map((p) => ({
        procedureId: p.id,
        label: `Audiometria de ${formatCivilDate(p.performedAt, "br")}`,
      })),
    ...reuseRows
      .filter(
        (r) =>
          r.action === "accepted" &&
          !r.revokedById &&
          r.procedureCode === AUDIOMETRY_PROCEDURE_CODE,
      )
      .map((r) => ({
        procedureId: r.sourceProcedureId,
        label: "Audiometria aproveitada de exame anterior",
      })),
  ];
  const deliveryData = deliveries.ok ? deliveries.data : null;
  const aptitudeData = specificAptitudes?.ok ? specificAptitudes.data : null;
  const requiredActivities = readiness.data.requiredSpecificActivities ?? [];
  // Falha de leitura ≠ vazio: cada seção avisa a falha e não oferece registro às cegas.
  const retryHref = `/health-exams/${id}/aso`;
  const voidedIds = new Set(
    (deliveryData?.deliveries ?? []).filter((d) => d.voidsId).map((d) => d.voidsId),
  );
  const reviewedIds = new Set(
    (deliveryData?.deliveries ?? [])
      .filter((d) => d.kind === "evidence_reviewed" && !voidedIds.has(d.id))
      .map((d) => d.reviewsId),
  );

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-6 px-6 py-8">
      <PageHeader
        title={`ASO — ${EXAM_TYPE_LABELS[exam.data.examType]} de ${exam.data.performedAt}`}
        backHref={`/health-exams/${id}/edit`}
        description="Conferência do conteúdo mínimo do ASO (NR-7 7.5.19.1) e prévias arquivadas, montadas só com os dados cadastrados."
      />
      <AnnulledExamBanner
        annulledAt={exam.data.annulledAt}
        reason={exam.data.annulmentReason}
      />
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Conferência (NR-7 7.5.19.1)</h2>
        <ul className="flex flex-col gap-1">
          {readiness.data.checklist.map((row) => (
            <li key={row.item}>
              <span className="font-semibold">{row.item})</span> {row.label} —{" "}
              {STATUS_LABELS[row.status]}
            </li>
          ))}
        </ul>
        <ul className="text-text-subtle list-disc pl-5">
          {readiness.data.items.map((item) => (
            <li key={item.code}>
              {item.severity === "blocking" ? "Bloqueia: " : "Aviso: "}
              {item.message} ({item.reference})
            </li>
          ))}
        </ul>
      </section>
      {examinerRecordMissing ? (
        <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
          <h2 className="text-text text-base font-semibold">
            Registro clínico do atendimento ({EXAMINER_CLINICAL_RECORD_REFERENCE})
          </h2>
          <p role="note" className="rounded-lg bg-amber-50 p-3 text-amber-900">
            Pendente: o médico examinador ainda não registrou o atendimento no prontuário
            clínico deste exame. A prévia pode ser gerada; a confirmação de apto ou inapto
            e o ASO assinado por ele só são aceitos depois do registro, feito pela conta
            dele. O sistema não cria esse registro.{" "}
            <a className="underline" href={`/health-exams/${id}/clinical-record`}>
              Abrir o prontuário para registrar o atendimento
            </a>
          </p>
        </section>
      ) : null}
      {has("clinical_exam_modality_missing") || has("clinical_exam_remote") ? (
        <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
          <h2 className="text-text text-base font-semibold">Exame clínico presencial</h2>
          <p className="text-text-subtle">
            O ASO ocupacional exige exame clínico presencial (CFM Res. 2.323/2022 art. 6º
            I).{" "}
            {has("clinical_exam_remote")
              ? "Este exame foi registrado como remoto: o ASO fica pendente até o exame clínico presencial ser registrado."
              : "Este exame foi registrado antes desse controle e não informa a modalidade: o sistema não presume."}{" "}
            <a className="underline" href={`/health-exams/${id}/edit`}>
              Editar o exame
            </a>
          </p>
        </section>
      ) : null}
      {planned ? (
        <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
          <h2 className="text-text text-base font-semibold">
            Exames previstos no plano aprovado
          </h2>
          <p className="text-text-subtle">
            Só aparecem os exames que o plano aprovado exige neste tipo de exame. O ASO
            fica pendente até cada um ser realizado (com resultado disponível), estar em
            dia pelo intervalo do plano (periódico), ser aproveitado com aceite do médico
            responsável pelo PCMSO (admissional, NR-7 7.5.17) ou ser dispensado por
            exceção prevista na NR-7, também pelo médico responsável pelo PCMSO. Dispensa
            administrativa não existe.
          </p>
          <ul className="flex flex-col gap-1">
            {planned.map((p) => (
              <li key={`${p.procedureCode}-${p.otherDescription ?? ""}`}>
                <span className="font-semibold">
                  {p.procedureCode} {p.label}
                </span>{" "}
                — {PLANNED_STATE_LABELS[p.state]}
                {p.state === "up_to_date" && p.periodicity
                  ? ` (realizado em ${formatCivilDate(p.performedAt, "br")}; próximo em ${formatCivilDate(p.periodicity.nextDueOn, "br")})`
                  : p.performedAt
                    ? ` · ${p.performedAt}`
                    : ""}
                {p.typesUndefined
                  ? " · plano sem os tipos de exame deste item: exigido em todo exame até o médico responsável definir"
                  : ""}
                {p.reuseCandidates.length
                  ? ` · ${REUSE_CANDIDATE_LABEL} (${p.reuseCandidates
                      .map((c) => formatCivilDate(c.performedAt, "br"))
                      .join(
                        ", ",
                      )}; NR-7 7.5.17; mesma empresa: ${REUSE_SAME_COMPANY_SOURCE})`
                  : ""}
                {p.pendingInPreviousExam ? (
                  <>
                    {" "}
                    · resultado pendente no exame anterior de{" "}
                    {p.pendingInPreviousExam.healthExamId ? (
                      <a
                        className="underline"
                        href={`/health-exams/${p.pendingInPreviousExam.healthExamId}/aso`}
                      >
                        {p.pendingInPreviousExam.examPerformedAt}
                      </a>
                    ) : (
                      p.pendingInPreviousExam.examPerformedAt
                    )}
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          {!waivers.ok ? (
            <SectionLoadError what="as dispensas" retryHref={retryHref} />
          ) : null}
          {waiverRows.length ? (
            <ul className="text-text-subtle flex flex-col gap-2">
              {waiverRows.map((w) => (
                <li key={w.id} className="flex flex-col gap-1">
                  <span className="text-text font-semibold">
                    {w.action === "waived" ? "Dispensa" : "Revogação"} ·{" "}
                    {procedureLabel(w.procedureCode, w.otherDescription)} ·{" "}
                    {w.authorName ?? "médico"} ({ASO_WAIVER_BASIS_LABELS[w.authorBasis]})
                    · {formatInstantDate(w.recordedAt)}
                    {w.revokedById ? " · revogada" : ""}
                    {w.action === "waived" && !w.revokedById && !w.normativeRef
                      ? ` · ${ASO_WAIVER_WITHOUT_EFFECT_LABEL}`
                      : ""}
                  </span>
                  {w.reasonCategory ? (
                    <span>
                      Motivo: {ASO_WAIVER_REASON_LABELS[w.reasonCategory]}
                      {w.normativeRef
                        ? ` · ${getNormativeException(w.normativeRef)?.item ?? w.normativeRef}`
                        : ""}
                    </span>
                  ) : null}
                  <span>Justificativa: {w.justification}</span>
                  {w.action === "waived" && !w.revokedById ? (
                    <RevokeWaiverForm examId={id} waiverId={w.id} />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {!reuses.ok ? (
            <SectionLoadError what="os aproveitamentos" retryHref={retryHref} />
          ) : null}
          {reuseRows.length ? (
            <ul className="text-text-subtle flex flex-col gap-2">
              {reuseRows.map((r) => (
                <li key={r.id} className="flex flex-col gap-1">
                  <span className="text-text font-semibold">
                    {r.action === "accepted" ? "Aproveitamento aceito" : "Revogação"} ·{" "}
                    {procedureLabel(r.procedureCode, r.otherDescription)} ·{" "}
                    {r.authorName ?? "médico"} (médico responsável pelo PCMSO) ·{" "}
                    {formatInstantDate(r.recordedAt)}
                    {r.revokedById ? " · revogado" : ""}
                  </span>
                  <span>Justificativa: {r.justification}</span>
                  {viewerIsPcmsoCoordinator &&
                  r.action === "accepted" &&
                  !r.revokedById ? (
                    <RevokeReuseForm examId={id} reuseId={r.id} />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {reuseCandidates.length && viewerIsPcmsoCoordinator ? (
            <>
              <h3 className="text-text font-semibold">
                Aproveitamento de complementar anterior (NR-7 7.5.17)
              </h3>
              <p className="text-text-subtle text-xs">
                A critério do médico responsável pelo PCMSO: complementar do mesmo
                trabalhador nos 90 dias anteriores ao admissional (NR-7 7.5.17), feito
                nesta mesma empresa ({REUSE_SAME_COMPANY_SOURCE}), com resultado
                disponível. Nunca é automático.
              </p>
              <ProcedureReuseForm examId={id} candidates={reuseCandidates} />
            </>
          ) : null}
          {waivable.length && exceptions.length && viewerIsPcmsoCoordinator ? (
            <>
              <h3 className="text-text font-semibold">
                Dispensa por exceção da NR-7 (só o médico responsável pelo PCMSO)
              </h3>
              <p className="text-text-subtle text-xs">
                Registrada pela conta vinculada ao médico responsável pelo PCMSO em vigor,
                com identidade verificada, citando a exceção da norma. O médico examinador
                segue o PCMSO e não dispensa (NR-7 7.5.4 d); resultado pendente não é
                dispensado. A justificativa fica visível à equipe: não registre resultado,
                diagnóstico ou CID.
              </p>
              <ProcedureWaiverForm
                examId={id}
                procedures={waivable.map((p) => ({
                  procedureCode: p.procedureCode,
                  otherDescription: p.otherDescription,
                  label: p.label,
                }))}
                exceptions={exceptions}
              />
            </>
          ) : null}
        </section>
      ) : null}
      {has("exam_company_unverified") ? (
        <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
          <h2 className="text-text text-base font-semibold">
            Empresa de origem do exame
          </h2>
          <p className="text-text-subtle">
            Exame registrado antes do controle da empresa de origem (MED-07). O sistema
            não presume a empresa: só o responsável pelo escritório confirma, com
            justificativa, que o exame foi feito na empresa atual do funcionário. A
            confirmação fica registrada com autor e data e não pode ser alterada.
          </p>
          <CompanyOriginForm examId={id} />
        </section>
      ) : null}
      {exam.data.aptitude === "fit_with_restrictions" ? (
        <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
          <h2 className="text-text text-base font-semibold">
            Confirmação do médico examinador
          </h2>
          <p className="text-text-subtle">
            O exame registra “apto com restrição”, e o ASO precisa de apto ou inapto (NR-7
            7.5.19.1 e). O sistema não converte a conclusão. Só o médico examinador deste
            exame, pela conta vinculada a ele, confirma. O registro original é preservado,
            e a descrição da restrição fica fora do ASO.
          </p>
          {!conclusions.ok ? (
            <SectionLoadError
              what="as confirmações do examinador"
              retryHref={retryHref}
            />
          ) : null}
          {conclusionRows.length ? (
            <ul className="text-text-subtle list-disc pl-5">
              {conclusionRows.map((row) => (
                <li key={row.id}>
                  {row.conclusion === "fit" ? "Apto" : "Inapto"} para a função ·
                  confirmado em {formatInstantDate(row.confirmedAt)}
                </li>
              ))}
            </ul>
          ) : null}
          {has("aptitude_confirmation_required") ? (
            <ExaminerConclusionForm examId={id} />
          ) : null}
        </section>
      ) : null}
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">
          Aptidões para atividades específicas ({SPECIFIC_ACTIVITY_REFERENCE})
        </h2>
        <p className="text-text-subtle">
          Registradas só pelo médico examinador deste exame e consignadas no ASO. As
          exigidas vêm das atividades críticas do plano aprovado (NR-7 7.5.3); o sistema
          não infere aptidão nem altera a conclusão geral.
        </p>
        {requiredActivities.length ? (
          <p>
            Exigidas pelo plano:{" "}
            {requiredActivities
              .map((code) => {
                const activity = getSpecificActivity(code);
                return activity ? `${activity.label} (${activity.reference})` : code;
              })
              .join("; ")}
          </p>
        ) : null}
        {!aptitudeData ? (
          <SectionLoadError what="as aptidões específicas" retryHref={retryHref} />
        ) : aptitudeData.aptitudes.length ? (
          <ul className="text-text-subtle list-disc pl-5">
            {aptitudeData.aptitudes.map((a) => (
              <li key={a.activityCode}>
                {getSpecificActivity(a.activityCode)?.label ?? a.activityCode}:{" "}
                {SPECIFIC_APTITUDE_RESULT_LABELS[a.result]} ·{" "}
                {a.recordedByName ?? "examinador"} em {formatInstantDate(a.recordedAt)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-text-subtle">Nenhuma aptidão específica registrada.</p>
        )}
        {aptitudeData && viewerCanRecordAptitudes ? (
          <SpecificAptitudesForm
            examId={id}
            current={aptitudeData.aptitudes}
            required={requiredActivities}
          />
        ) : null}
      </section>
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Exames realizados</h2>
        <ul className="text-text-subtle flex flex-col gap-1">
          <li>Exame clínico — {exam.data.performedAt}</li>
          {!procedures.ok ? (
            <li>
              <SectionLoadError what="os exames complementares" retryHref={retryHref} />
            </li>
          ) : null}
          {procedureRows.map((p) => (
            <li key={p.id} className="flex items-center gap-3">
              <span>
                {p.procedureCode} {procedureLabel(p.procedureCode, p.otherDescription)} —{" "}
                {p.performedAt} · {PROCEDURE_RESULT_STATUS_LABELS[p.resultStatus]}
                {/* Interpretação: só o examinador e o coordenador a recebem do servidor. */}
                {p.resultStatus === "available" && !p.interpretationRestricted
                  ? ` · ${
                      p.resultInterpretation
                        ? PROCEDURE_RESULT_INTERPRETATION_LABELS[p.resultInterpretation]
                        : PROCEDURE_RESULT_INTERPRETATION_NOT_INFORMED
                    }`
                  : ""}
              </span>
              <ProcedureResultStatusButton
                examId={id}
                procedureId={p.id}
                current={p.resultStatus}
              />
              {viewerCanInterpret && p.resultStatus === "available" ? (
                <ProcedureInterpretationButtons
                  examId={id}
                  procedureId={p.id}
                  current={p.resultInterpretation ?? null}
                />
              ) : null}
              <RemoveProcedureButton examId={id} procedureId={p.id} />
            </li>
          ))}
        </ul>
        <ProcedureForm examId={id} canInterpret={viewerCanInterpret} />
      </section>
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        {blocking.length ? (
          <p role="status" className="text-amber-900">
            A prévia não pode ser gerada: {blocking.length} pendência(s) na conferência.
          </p>
        ) : (
          <GenerateAsoButton examId={id} />
        )}
        {!docs.ok ? <SectionLoadError what="as prévias" retryHref={retryHref} /> : null}
        <p className="text-text-subtle text-xs">
          A prévia não é o ASO oficial. O sistema não assina: o ASO oficial é o documento
          assinado pelo médico examinador, registrado abaixo.
        </p>
      </section>
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">
          ASO assinado (documento oficial)
        </h2>
        <p className="text-text-subtle">
          O ASO oficial é o PDF assinado pelo médico examinador (NR-7 7.5.19.1 g). O
          sistema guarda o arquivo íntegro (SHA-256), o método de assinatura e a
          conferência feita; ele não assina e não declara assinatura que não foi
          conferida. Correções substituem o documento vigente, com motivo, e o anterior é
          preservado.
        </p>
        {currentSigned?.outdated ? (
          <p className="rounded-lg bg-amber-50 p-3 font-semibold text-amber-900">
            {ASO_SIGNED_OUTDATED_MESSAGE}
          </p>
        ) : null}
        {currentSigned?.outdatedComparable === false ? (
          <p className="text-text-subtle rounded-lg bg-slate-50 p-3">
            {currentSigned.notComparableReason === "reuse_after_preview"
              ? ASO_SIGNED_REUSE_NOT_COMPARABLE_MESSAGE
              : ASO_SIGNED_NOT_COMPARABLE_MESSAGE}
          </p>
        ) : null}
        {!signedDocs.ok ? (
          <SectionLoadError what="os ASOs assinados" retryHref={retryHref} />
        ) : signedRows.length ? (
          <ul className="flex flex-col gap-2">
            {signedRows.map((doc) => (
              <li key={doc.id} className="text-text-subtle flex flex-col gap-1">
                {/* F8 · M3: estado da versão no vocabulário único (§7.3). A disponibilização
                    e a entrega ao trabalhador seguem na seção própria (outros eixos). */}
                <span className="text-text flex flex-wrap items-center gap-2 font-semibold">
                  <DocumentStatusBadge
                    {...signedVersionLifecycle(
                      {
                        id: doc.id,
                        replaced: signedRows.some((other) => other.replacesId === doc.id),
                      },
                      currentSigned?.id ?? null,
                      { voided: Boolean(exam.data.annulledAt) },
                    )}
                    subject="ASO assinado"
                    data-testid={`aso-signed-state-${doc.id}`}
                  />
                  {ASO_SIGNED_CONCLUSION_LABELS[doc.conclusion]} · assinado em{" "}
                  {doc.signedOn}
                </span>
                <span>
                  {ASO_SIGNED_ORIGIN_LABELS[doc.origin]} ·{" "}
                  {ASO_SIGNATURE_METHOD_LABELS[doc.signatureMethod]} · {doc.signerName} ·
                  CRM {doc.signerRegistration}/{doc.signerUf}
                </span>
                <span>Conferência: {doc.verificationReference}</span>
                {doc.clinicalRecordStatus &&
                doc.clinicalRecordStatus !== "not_applicable" ? (
                  <span
                    className={CLINICAL_RECORD_STATUS_CLASSES[doc.clinicalRecordStatus]}
                  >
                    {CLINICAL_RECORD_STATUS_LABELS[doc.clinicalRecordStatus]}
                  </span>
                ) : null}
                {doc.replaceReason ? <span>Motivo: {doc.replaceReason}</span> : null}
                {doc.docFacts ? (
                  <span className="text-xs">
                    No documento: {doc.docFacts.workerName} · CPF{" "}
                    {doc.docFacts.workerCpfMasked} ·{" "}
                    {doc.docFacts.companyRegistrationType === "caepf"
                      ? `CAEPF ${doc.docFacts.companyCnpj}`
                      : `CNPJ ${formatCnpj(doc.docFacts.companyCnpj)}`}{" "}
                    ·{" "}
                    {EXAM_TYPE_LABELS[
                      doc.docFacts.examType as keyof typeof EXAM_TYPE_LABELS
                    ] ?? doc.docFacts.examType}{" "}
                    · {doc.docFacts.examDate}
                    {doc.docFacts.specificAptitudes?.length
                      ? ` · aptidões: ${doc.docFacts.specificAptitudes
                          .map(
                            (a) =>
                              `${getSpecificActivity(a.activityCode)?.label ?? a.activityCode} ${SPECIFIC_APTITUDE_RESULT_LABELS[a.result as keyof typeof SPECIFIC_APTITUDE_RESULT_LABELS] ?? a.result}`,
                          )
                          .join("; ")}`
                      : ""}
                  </span>
                ) : null}
                {doc.externalStatus === "legacy" ? (
                  <span className="text-amber-900">{EXTERNAL_ASO_LEGACY_MESSAGE}</span>
                ) : null}
                {doc.clinicalPendencies?.length ? (
                  <span className="flex flex-col gap-1">
                    {doc.clinicalPendencies.map((p) => (
                      <span key={`${p.field}-${p.expected}`}>
                        Pendência clínica — {describeDivergence(p)}
                      </span>
                    ))}
                  </span>
                ) : null}
                {doc.externalStatus === "pending_result" ? (
                  <span className="rounded-lg bg-amber-50 p-2 font-semibold text-amber-900">
                    {EXTERNAL_ASO_RESULT_PENDING_MESSAGE}
                  </span>
                ) : null}
                {doc.externalStatus === "pending_clinical_review" ? (
                  <span className="rounded-lg bg-amber-50 p-2 font-semibold text-amber-900">
                    {doc.supersededRelease
                      ? `${EXTERNAL_RELEASE_SUPERSEDED_MESSAGE} Liberação anterior: ${doc.supersededRelease.releasedByName ?? "coordenador do PCMSO"}, em ${formatInstantDate(doc.supersededRelease.recordedAt)}.`
                      : EXTERNAL_ASO_REVIEW_PENDING_MESSAGE}
                  </span>
                ) : null}
                {doc.externalStatus === "pending_clinical_release" ? (
                  <span className="rounded-lg bg-amber-50 p-2 font-semibold text-amber-900">
                    {EXTERNAL_ASO_PENDING_MESSAGE}
                  </span>
                ) : null}
                {doc.activeRelease ? (
                  <span className="rounded-lg bg-emerald-50 p-2 text-emerald-900">
                    {externalReleaseWording(doc, doc.activeRelease.kind)}{" "}
                    {doc.activeRelease.kind === "examiner_attestation"
                      ? "Registrada por"
                      : "Liberado por"}{" "}
                    {doc.activeRelease.releasedByName ?? "coordenador do PCMSO"} em{" "}
                    {formatInstantDate(doc.activeRelease.recordedAt)}:{" "}
                    {doc.activeRelease.justification}
                  </span>
                ) : null}
                {viewerReleaseKind &&
                doc.id === currentSigned?.id &&
                (doc.externalStatus === "pending_clinical_release" ||
                  doc.externalStatus === "pending_clinical_review") ? (
                  <ExternalReleaseForm
                    examId={id}
                    signedId={doc.id}
                    kind={viewerReleaseKind}
                    wording={externalReleaseWording(doc, viewerReleaseKind)}
                    reviewedFingerprint={doc.reviewFingerprint ?? null}
                  />
                ) : null}
                {viewerIsCoordinator && doc.activeRelease ? (
                  <RevokeExternalReleaseForm
                    examId={id}
                    signedId={doc.id}
                    releaseId={doc.activeRelease.id}
                  />
                ) : null}
                <span className="text-xs">
                  SHA-256 {doc.fileSha256.slice(0, 16)}… · registrado em{" "}
                  {formatInstantDate(doc.registeredAt)}{" "}
                  <DownloadSignedAsoButton id={doc.id} />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-amber-900">
            Nenhum ASO assinado registrado. Até lá, o exame não tem ASO oficial.
          </p>
        )}
        {currentSigned ? (
          <S2220Panel
            examId={id}
            signedId={currentSigned.id}
            audiometries={s2220Audiometries}
            current={
              s2220?.ok && s2220.data
                ? {
                    eventId: s2220.data.eventId,
                    status: s2220.data.status,
                    protocolNumber: s2220.data.protocolNumber,
                    updatedAt: s2220.data.updatedAt,
                    stale: s2220.data.stale,
                    staleReasons: s2220.data.staleReasons,
                  }
                : null
            }
          />
        ) : null}
        {signedDocs.ok && docs.ok ? (
          <SignedAsoForm
            examId={id}
            previews={docRows
              .slice(0, 1)
              .map((doc) => ({ id: doc.id, version: doc.version }))}
            currentId={currentSigned?.id ?? null}
            examFacts={externalExam?.ok ? externalExam.data : null}
            requiredSpecificActivities={requiredActivities}
            examinerRecordMissing={examinerRecordMissing}
          />
        ) : null}
      </section>
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">
          Entrega ao trabalhador (NR-7 7.5.19)
        </h2>
        <p className="text-text-subtle">
          O ASO assinado vigente precisa ser disponibilizado ao trabalhador, com
          comprovação, e fornecido em meio físico quando ele pedir. Sem comprovante, a
          entrega fica só registrada. Comprovante anexado aguarda a conferência de uma
          pessoa autorizada; só o recibo assinado pelo trabalhador na presença do revisor
          confirma o recebimento. A entrega vale para o documento entregue: se o ASO for
          substituído, a nova versão precisa de nova entrega.
        </p>
        {!signedDocs.ok || !deliveries.ok ? (
          <SectionLoadError
            what={!deliveries.ok ? "as entregas" : "os ASOs assinados"}
            retryHref={retryHref}
          />
        ) : currentSigned && deliveryData ? (
          <>
            <p className="text-text font-semibold">
              {ASO_DELIVERY_STATE_LABELS[deliveryData.summary.state]}
            </p>
            {deliveryData.summary.previousVersionDelivered ? (
              <p className="text-amber-900">
                A versão anterior do ASO foi entregue, mas foi substituída: entregue a
                versão vigente.
              </p>
            ) : null}
            {deliveryData.summary.physicalCopyPending ? (
              <p className="text-amber-900">
                O trabalhador pediu a via física, e ela ainda não foi registrada como
                entregue.
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-amber-900">
            Registre o ASO assinado antes: a prévia não é entregue como ASO.
          </p>
        )}
        {deliveryData?.deliveries.length ? (
          <ul className="flex flex-col gap-2">
            {deliveryData.deliveries.map((d) => (
              <li key={d.id} className="text-text-subtle flex flex-col gap-1">
                <span className="text-text font-semibold">
                  {d.kind === "voided"
                    ? "Correção de registro"
                    : d.kind === "evidence_reviewed"
                      ? `Conferência do comprovante: ${ASO_EVIDENCE_REVIEW_RESULT_LABELS[d.reviewResult!]}`
                      : d.kind === "physical_copy_requested"
                        ? "Pedido de via física"
                        : ASO_DELIVERY_METHOD_LABELS[d.method!]}{" "}
                  ·{" "}
                  {new Date(d.occurredAt).toLocaleString("pt-BR", {
                    timeZone: "America/Sao_Paulo",
                  })}
                  {d.signedDocumentId !== currentSigned?.id
                    ? " · versão substituída"
                    : ""}
                  {voidedIds.has(d.id) ? " · corrigido" : ""}
                </span>
                {d.channelDescription ? <span>Canal: {d.channelDescription}</span> : null}
                {d.evidenceReference ? (
                  <span>Evidência: {d.evidenceReference}</span>
                ) : null}
                {d.voidReason ? <span>Motivo: {d.voidReason}</span> : null}
                {d.kind === "evidence_reviewed" ? (
                  <span>
                    {ASO_EVIDENCE_REVIEW_METHOD_LABELS[d.reviewMethod!]} ·{" "}
                    {d.reviewReference} · revisor {d.recordedBy}
                  </span>
                ) : null}
                {d.hasEvidence && d.evidenceKind ? (
                  <span className="text-xs">
                    {ASO_DELIVERY_EVIDENCE_LABELS[d.evidenceKind]} · SHA-256{" "}
                    {d.evidenceSha256?.slice(0, 16)}…{" "}
                    <AsoDeliveryEvidenceButton id={d.id} />
                  </span>
                ) : null}
                {d.hasEvidence &&
                d.evidenceKind &&
                !voidedIds.has(d.id) &&
                !reviewedIds.has(d.id) &&
                d.signedDocumentId === currentSigned?.id ? (
                  <span className="flex flex-col gap-1">
                    <span className="text-amber-900">
                      Comprovante aguardando conferência.
                    </span>
                    <ReviewAsoEvidenceForm
                      examId={id}
                      deliveryId={d.id}
                      signedReceipt={d.evidenceKind === "signed_receipt"}
                    />
                  </span>
                ) : null}
                {d.kind !== "voided" && !voidedIds.has(d.id) ? (
                  <VoidAsoDeliveryForm examId={id} deliveryId={d.id} />
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {currentSigned && deliveryData ? (
          <AsoDeliveryForm
            examId={id}
            handOverBlocked={
              currentSigned.effective === false
                ? externalNotEffectiveDeliveryMessage(currentSigned.externalStatus)
                : null
            }
          />
        ) : null}
      </section>
      {latest && !latest.ok ? (
        <SectionLoadError what="a última prévia" retryHref={retryHref} />
      ) : null}
      {latest?.ok ? (
        <Preview
          content={latest.data.content as AsoContent}
          version={latest.data.version}
          hash={latest.data.contentSha256}
        />
      ) : null}
      {docRows.length ? (
        <section className="glass-card flex flex-col gap-2 rounded-xl p-5">
          <h2 className="text-text text-base font-semibold">Versões arquivadas</h2>
          <ul className="text-text-subtle list-disc pl-5 text-sm">
            {docRows.map((doc) => (
              <li key={doc.id}>
                Versão {doc.version} · prévia · gerada em{" "}
                {formatInstantDate(doc.generatedAt)} · SHA-256{" "}
                {doc.contentSha256.slice(0, 12)}…{" "}
                <a
                  className="underline"
                  href={`/api/v1/health-exams/${id}/aso-documents/${doc.id}/pdf`}
                  download
                >
                  Baixar PDF da prévia
                </a>
                {doc.version === Math.max(...docRows.map((d) => d.version)) ? (
                  <>
                    {" "}
                    ·{" "}
                    <a
                      className="underline"
                      href={`/api/v1/health-exams/${id}/aso-documents/${doc.id}/signing-pdf`}
                      download
                      title="Mesmo conteúdo da prévia, sem a faixa de prévia: só o médico examinador com identidade verificada baixa, e só vale depois de assinado."
                    >
                      Baixar versão para assinatura
                    </a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
