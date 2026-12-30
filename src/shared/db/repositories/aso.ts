import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  max,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  alteredComplementary,
  pendingComplementaryForExternalAso,
  ASO_RESULT_PENDING_MESSAGE,
  PROCEDURE_DELETE_REUSE_SOURCE_MESSAGE,
  PROCEDURE_DELETE_SIGNED_MESSAGE,
  plannedComplementaryStatus,
  plannedProceduresForEmployee,
  reuseCandidateProblem,
  RESULT_INTERPRETATION_FORBIDDEN_MESSAGE,
  RESULT_INTERPRETATION_NEEDS_AVAILABLE_MESSAGE,
  type AsoActiveReuse,
  type AsoActiveWaiver,
  type ExamProcedureValues,
  type ProcedureResultInterpretation,
  type ProcedureResultStatus,
  type ProcedureResultUpdate,
  type ProcedureReuseValues,
  type ProcedureWaiverValues,
} from "@/shared/domains/medicine/aso";
import {
  ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE,
  ASO_OUTDATED_DELIVERY_MESSAGE,
  ASO_RESULT_PENDING_DELIVERY_MESSAGE,
  physicalCopyPendingNotice,
  ASO_SIGNED_PREVIEW_STALE_MESSAGE,
  asoExamFactsStamp,
  currentSignedAso,
  type AsoSignedInput,
  type AsoSignedItem,
  signedCurrentRows,
  SIGNED_CURRENT_AMBIGUOUS_MESSAGE,
} from "@/shared/domains/medicine/aso-signed";
import {
  clinicalDivergences,
  externalAsoDivergences,
  externalAsoOutdated,
  externalAsoRefusalMessage,
  externalConferenceEffective,
  externalConferenceStatus,
  externalReleaseInForce,
  EXTERNAL_RELEASE_SUPERSEDED_REVOCATION,
  externalAsoModalityProblem,
  externalNotEffectiveDeliveryMessage,
  EXTERNAL_RELEASE_FORBIDDEN_MESSAGE,
  EXTERNAL_RELEASE_SELF_MESSAGE,
  EXTERNAL_RELEASE_STALE_MESSAGE,
  EXTERNAL_RELEASE_STATE_CHANGED_MESSAGE,
  EXTERNAL_RELEASE_NOTHING_TO_RELEASE_MESSAGE,
  maskCpf,
  describeDivergence,
  registrationDivergences,
  type ExternalAsoDivergence,
  type ExternalAsoDocFacts,
  type ExternalAsoExamFacts,
  type ExternalReleaseKind,
} from "@/shared/domains/medicine/aso-external-conference";
import {
  compareProfessionalRegistration,
  registeredNotCanonicalMessage,
} from "@/shared/domains/pgr/medicos";
import type {
  AsoDeliveryEvidenceKindValue,
  AsoDeliveryEvidenceType,
  AsoDeliveryInput,
  AsoEvidenceReviewInput,
} from "@/shared/domains/medicine/aso-delivery";
import { DuplicateError } from "@/shared/errors/duplicate-error";
import { EntityInUseError } from "@/shared/errors/entity-in-use-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import {
  ASO_EXAM_ANNULLED_MESSAGE,
  examinerPrerequisitesRejected,
  signedAsoInsertRejected,
} from "./aso-signed-errors";
import { ValidationError } from "@/shared/errors/validation-error";

import { withOrg, type TenantTransaction } from "../with-org";
import {
  asoDocuments as docs,
  asoExaminerConclusions as conclusions,
  asoProcedureWaivers as waivers,
  asoProcedureReuses as reuses,
  asoSignedDocuments as signed,
  asoDeliveries as deliveries,
  asoExternalReleases as releases,
  type AsoDelivery,
  type AsoExternalRelease,
  type AsoDocument,
  type AsoExaminerConclusion,
  type AsoProcedureWaiver,
  type AsoProcedureReuse,
  type AsoSignedDocument,
} from "../schema/aso-documents";
import { companyAsoDocument } from "@/shared/domains/pgr/company-registration";
import { companies } from "../schema/companies";
import { employees } from "../schema/employees";
import { esocialEvents } from "../schema/esocial";
import { ges } from "../schema/ges";
import {
  healthExamProcedures as procedures,
  healthExams,
  type HealthExamProcedure,
} from "../schema/health-exams";
import { jobRoles } from "../schema/job-roles";
import { medicos, type Medico } from "../schema/medicos";
import { assignmentInForceTodayTx } from "./pcmso-coordinator-in-force";
import {
  approvedPlanCriticalActivitiesTx,
  approvedPlanItemsTx,
} from "./medical-exam-plans";
import { currentSpecificAptitudesTx } from "./health-exam-specific-aptitudes";
import {
  criticalActivitiesForEmployee,
  criticalActivitiesUnresolved,
} from "@/shared/domains/medicine/specific-aptitudes";
import { assertCompanyModuleTx } from "./company-modules";
import { auditedTenantWrite } from "./audited-write";
import { actorClinicalMedicoIdsTx } from "./clinical-actor";
import { lockMedicalRiskBasisTx } from "./medical-risk-sources";
import { examinerNoteAtTx } from "./examiner-clinical-record";
import { currentGesResolverTx } from "./ges-lineage";
import {
  clinicalRecordStatus,
  examinerClinicalRecordProblem,
} from "@/shared/domains/medicine/aso-clinical-record";

export type AsoDocumentSummary = Omit<AsoDocument, "content">;

async function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

/**
 * Exame do tenant com Medicina ativa na empresa onde foi realizado. A RLS de `health_exams` já
 * esconde exames de funcionários de empresas sem Medicina → NOT_FOUND. Exame com origem não
 * comprovada (`companyId` nulo) só tem a checagem da RLS, pela empresa atual do funcionário.
 */
async function findExam(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
  { lock = false } = {},
) {
  // Só as colunas do ASO: observações clínicas e caminho do atestado nunca são lidos aqui.
  const [exam] = await tx
    .select({
      id: healthExams.id,
      employeeId: healthExams.employeeId,
      companyId: healthExams.companyId,
      doctorId: healthExams.doctorId,
      examType: healthExams.examType,
      performedAt: healthExams.performedAt,
      aptitude: healthExams.aptitude,
      companyOrigin: healthExams.companyOrigin,
      clinicalExamModality: healthExams.clinicalExamModality,
      annulledAt: healthExams.annulledAt,
    })
    .from(healthExams)
    .where(and(eq(healthExams.orgId, orgId), eq(healthExams.id, examId)))
    .limit(1)
    .for(lock ? "update" : "share");
  if (!exam) throw new NotFoundError();
  if (exam.companyId) await assertCompanyModuleTx(tx, orgId, exam.companyId, "medicine");
  return exam;
}

/** Anulação e reativação do exame (NOB-110, F2a): a mesma trava das escritas do ASO (F1). */
export function lockExamForLifecycleTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
) {
  return findExam(tx, orgId, examId, { lock: true });
}

/** Exame com empresa de origem comprovada; sem ela, nada do ASO é gravado (MED-07). */
function originCompany(exam: { companyId: string | null }): string {
  if (!exam.companyId)
    throw new ValidationError(
      "A empresa onde o exame foi realizado não está comprovada. Confirme a origem antes de usar o exame no ASO.",
    );
  return exam.companyId;
}

export type AsoExamFacts = {
  exam: Awaited<ReturnType<typeof findExam>>;
  employee: {
    fullName: string;
    cpf: string;
    companyId: string;
    gesId: string | null;
    gesName: string | null;
    jobRole: string | null;
    /** Função cadastrada (id estável): a declaração de inexistência de riscos casa por ele. */
    jobRoleId: string | null;
    /** Data de desligamento (referência da exceção do Anexo II 4.1.1). */
    dismissalDate: string | null;
    /** NOB-110 (F6a): data de admissão, só para o aviso da NR-7 7.5.8 I (fora do carimbo). */
    admissionDate: string | null;
  };
  company: {
    razaoSocial: string;
    cnpj: string | null;
    /** NOB-110 (F6c1): inscrição escolhida para o ASO e o CAEPF (o carimbo só os lê com CAEPF). */
    registrationType: "cnpj" | "caepf";
    caepf: string | null;
    /** CPF do empregador pessoa física: só o S-2220 lê (nunca entra no ASO). */
    employerCpf: string | null;
    logoPath: string | null;
  };
  examiner: Medico | null;
  procedures: HealthExamProcedure[];
  /** Complementares de outros exames do mesmo trabalhador na mesma empresa do exame (MED-07). */
  priorProcedures: {
    id: string;
    procedureCode: string;
    otherDescription: string | null;
    performedAt: string;
    resultStatus: ProcedureResultStatus;
    resultInterpretation: ProcedureResultInterpretation | null;
    companyId: string;
    /** Exame anterior onde o complementar foi registrado (onde se corrige o resultado). */
    healthExamId: string;
    examPerformedAt: string;
  }[];
  /** Dispensas vigentes (não revogadas) do exame; o efeito é decidido no domínio. */
  waivers: AsoActiveWaiver[];
  /** Aceites de aproveitamento vigentes (não revogados) do exame (NR-7 7.5.17). */
  reuses: AsoActiveReuse[];
  /** Confirmação vigente: a mais recente do examinador atual sobre o registro atual do exame. */
  examinerConclusion: AsoExaminerConclusion | null;
  /** Aptidões para atividades específicas do examinador atual (NR-7 7.5.19.2). */
  specificAptitudes: { activityCode: string; result: "fit" | "unfit" }[];
  /**
   * NOB-110 (F2b): primeira nota clínica do examinador atual no prontuário (ISO), ou `null`. Só a
   * existência e a data. Fora do carimbo dos fatos (`asoExamFactsStamp`): é monotônica e o registro
   * a confere de novo com o exame travado.
   */
  examinerRecordAt: string | null;
};

/** Dados cadastrados do exame para o ASO, numa transação. Nunca lê `notes` para fora daqui. */
export async function loadAsoExamFacts(
  ctx: TenantContext,
  examId: string,
): Promise<AsoExamFacts> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    return examFactsTx(tx, ctx, exam);
  });
}

/** Fatos do exame dentro da transação de quem chama (com o exame já lido, travado ou não). */
async function examFactsTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: Awaited<ReturnType<typeof findExam>>,
): Promise<AsoExamFacts> {
  const [assigned] = await tx
    .select({
      fullName: employees.fullName,
      cpf: employees.cpf,
      companyId: employees.companyId,
      gesId: employees.gesId,
      gesName: ges.name,
      jobRole: jobRoles.title,
      jobRoleId: jobRoles.id,
      dismissalDate: employees.dismissalDate,
      admissionDate: employees.admissionDate,
    })
    .from(employees)
    .leftJoin(ges, and(eq(ges.id, employees.gesId), eq(ges.orgId, employees.orgId)))
    .leftJoin(
      jobRoles,
      and(eq(jobRoles.id, employees.jobRoleId), eq(jobRoles.orgId, employees.orgId)),
    )
    .where(and(eq(employees.orgId, ctx.tenantId), eq(employees.id, exam.employeeId)))
    .limit(1);
  if (!assigned) throw new NotFoundError();
  const current = await currentGesResolverTx(tx, ctx.tenantId, assigned.companyId);
  const employee = { ...assigned, ...current(assigned.gesId, assigned.gesName) };
  const [company] = await tx
    .select({
      razaoSocial: companies.razaoSocial,
      cnpj: companies.cnpj,
      registrationType: companies.registrationType,
      caepf: companies.caepf,
      employerCpf: companies.employerCpf,
      logoPath: companies.logoPath,
    })
    .from(companies)
    .where(
      and(
        eq(companies.orgId, ctx.tenantId),
        eq(companies.id, exam.companyId ?? employee.companyId),
      ),
    )
    .limit(1);
  if (!company) throw new NotFoundError();
  const [examiner] = exam.doctorId
    ? await tx
        .select()
        .from(medicos)
        .where(and(eq(medicos.orgId, ctx.tenantId), eq(medicos.id, exam.doctorId)))
        .limit(1)
    : [];
  const rows = await tx
    .select()
    .from(procedures)
    .where(and(eq(procedures.orgId, ctx.tenantId), eq(procedures.healthExamId, exam.id)))
    .orderBy(asc(procedures.performedAt), asc(procedures.procedureCode));
  // Complementares de outros exames do mesmo trabalhador feitos na MESMA empresa do exame
  // (MED-07): base do "em dia" do periódico e candidatos ao aproveitamento do admissional (NR-7
  // 7.5.17, só com aceite do coordenador). Exame sem origem comprovada não usa nenhum.
  const priorRows = exam.companyId
    ? await tx
        .select({
          id: procedures.id,
          procedureCode: procedures.procedureCode,
          otherDescription: procedures.otherDescription,
          performedAt: procedures.performedAt,
          resultStatus: procedures.resultStatus,
          resultInterpretation: procedures.resultInterpretation,
          companyId: procedures.companyId,
          healthExamId: procedures.healthExamId,
          examPerformedAt: healthExams.performedAt,
        })
        .from(procedures)
        .innerJoin(
          healthExams,
          and(
            eq(healthExams.id, procedures.healthExamId),
            eq(healthExams.orgId, procedures.orgId),
          ),
        )
        .where(
          and(
            eq(procedures.orgId, ctx.tenantId),
            eq(procedures.companyId, exam.companyId),
            eq(healthExams.employeeId, exam.employeeId),
            ne(procedures.healthExamId, exam.id),
            // Exame anulado não é fonte de complementar anterior (NOB-110, F2a).
            isNull(healthExams.annulledAt),
          ),
        )
    : [];
  const activeWaivers = await activeWaiversTx(tx, ctx.tenantId, exam);
  const activeReuses = await activeReusesTx(tx, ctx.tenantId, exam.id);
  const [conclusion] = exam.doctorId
    ? await tx
        .select()
        .from(conclusions)
        .where(
          and(
            eq(conclusions.orgId, ctx.tenantId),
            eq(conclusions.healthExamId, exam.id),
            eq(conclusions.examinerMedicoId, exam.doctorId),
            eq(conclusions.recordedAptitude, exam.aptitude),
          ),
        )
        .orderBy(desc(conclusions.confirmedAt))
        .limit(1)
    : [];
  return {
    exam,
    employee,
    company,
    examiner: examiner ?? null,
    procedures: rows,
    priorProcedures: priorRows,
    waivers: activeWaivers,
    reuses: activeReuses,
    examinerConclusion: conclusion ?? null,
    specificAptitudes: await currentSpecificAptitudesTx(tx, ctx.tenantId, exam),
    examinerRecordAt:
      (await examinerNoteAtTx(tx, ctx.tenantId, exam.id))?.toISOString() ?? null,
  };
}

/**
 * Dispensas do exame ainda não revogadas (a revogação é outra linha que aponta a dispensa). A
 * dispensa do examinador só vale enquanto ele for o examinador do exame: trocado o médico, ela
 * deixa de contar (o novo examinador decide). A do coordenador do PCMSO continua valendo.
 */
async function activeWaiversTx(
  tx: TenantTransaction,
  orgId: string,
  exam: { id: string; doctorId: string | null },
): Promise<AsoActiveWaiver[]> {
  const revoking = alias(waivers, "revoking");
  const revocations = tx
    .select({ one: sql`1` })
    .from(revoking)
    .where(and(eq(revoking.orgId, waivers.orgId), eq(revoking.revokesId, waivers.id)));
  const rows = await tx
    .select({
      id: waivers.id,
      procedureCode: waivers.procedureCode,
      otherDescription: waivers.otherDescription,
      reasonCategory: waivers.reasonCategory,
      normativeRef: waivers.normativeRef,
      authorBasis: waivers.authorBasis,
      recordedAt: waivers.recordedAt,
    })
    .from(waivers)
    .where(
      and(
        eq(waivers.orgId, orgId),
        eq(waivers.healthExamId, exam.id),
        eq(waivers.action, "waived"),
        notExists(revocations),
        exam.doctorId
          ? or(
              eq(waivers.authorBasis, "coordinator"),
              eq(waivers.authorMedicoId, exam.doctorId),
            )
          : eq(waivers.authorBasis, "coordinator"),
      ),
    )
    .orderBy(asc(waivers.recordedAt));
  return rows.map((row) => ({
    id: row.id,
    procedureCode: row.procedureCode,
    otherDescription: row.otherDescription,
    reasonCategory: row.reasonCategory!,
    normativeRef: row.normativeRef,
    authorBasis: row.authorBasis,
    recordedAt: row.recordedAt.toISOString(),
  }));
}

/** Aceites de aproveitamento do exame ainda não revogados (a revogação é outra linha). */
async function activeReusesTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
): Promise<AsoActiveReuse[]> {
  const revoking = alias(reuses, "revoking");
  const revocations = tx
    .select({ one: sql`1` })
    .from(revoking)
    .where(and(eq(revoking.orgId, reuses.orgId), eq(revoking.revokesId, reuses.id)));
  const rows = await tx
    .select({
      id: reuses.id,
      procedureCode: reuses.procedureCode,
      otherDescription: reuses.otherDescription,
      sourceProcedureId: reuses.sourceProcedureId,
      authorMedicoId: reuses.authorMedicoId,
      recordedAt: reuses.recordedAt,
    })
    .from(reuses)
    .where(
      and(
        eq(reuses.orgId, orgId),
        eq(reuses.healthExamId, examId),
        eq(reuses.action, "accepted"),
        notExists(revocations),
      ),
    )
    .orderBy(asc(reuses.recordedAt));
  return rows.map((row) => ({ ...row, recordedAt: row.recordedAt.toISOString() }));
}

// ── Procedimentos realizados ─────────────────────────────────────────────────

export async function listExamProcedures(
  ctx: TenantContext,
  examId: string,
): Promise<HealthExamProcedure[]> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    return tx
      .select()
      .from(procedures)
      .where(
        and(eq(procedures.orgId, ctx.tenantId), eq(procedures.healthExamId, exam.id)),
      )
      .orderBy(asc(procedures.performedAt), asc(procedures.procedureCode));
  });
}

/**
 * A conta da sessão registra a interpretação do resultado neste exame? Só médico (CRM) com acesso
 * clínico efetivo (identidade verificada) que é o examinador do exame ou o coordenador do PCMSO em
 * vigor hoje na empresa do exame. Mesma regra do gatilho `health_exam_procedures_interpretation_guard`.
 */
async function isResultInterpreterTx(
  tx: TenantTransaction,
  orgId: string,
  exam: { doctorId: string | null; companyId: string | null },
): Promise<boolean> {
  const allowed = await actorClinicalMedicoIdsTx(tx, orgId);
  if (!allowed.length) return false;
  const assignment = exam.companyId
    ? await assignmentInForceTodayTx(tx, orgId, exam.companyId)
    : null;
  const candidates = allowed.filter(
    (id) => id === exam.doctorId || id === assignment?.medicoId,
  );
  if (!candidates.length) return false;
  const physicians = await tx
    .select({ id: medicos.id })
    .from(medicos)
    .where(
      and(
        eq(medicos.orgId, orgId),
        inArray(medicos.id, candidates),
        eq(medicos.profession, "physician"),
      ),
    )
    .limit(1);
  return physicians.length > 0;
}

async function assertResultInterpreterTx(
  tx: TenantTransaction,
  orgId: string,
  exam: { doctorId: string | null; companyId: string | null },
) {
  if (!(await isResultInterpreterTx(tx, orgId, exam)))
    throw new ForbiddenError(RESULT_INTERPRETATION_FORBIDDEN_MESSAGE);
}

/** A conta da sessão pode registrar a interpretação dos resultados deste exame? (só para a UI) */
export async function canInterpretResults(
  ctx: TenantContext,
  examId: string,
): Promise<boolean> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    return isResultInterpreterTx(tx, ctx.tenantId, exam);
  });
}

/**
 * Registra um exame complementar realizado; a empresa vem do exame, nunca do cliente. A
 * interpretação (normal/alterado), quando informada, só por ator clínico (examinador do exame ou
 * coordenador do PCMSO em vigor); a equipe registra o complementar sem interpretação.
 */
export async function addExamProcedure(
  ctx: TenantContext,
  examId: string,
  input: ExamProcedureValues,
): Promise<HealthExamProcedure> {
  return auditedTenantWrite(ctx.tenantId, "medicine.exam_procedures.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId);
      if (input.resultStatus === "available" && input.resultInterpretation)
        await assertResultInterpreterTx(tx, ctx.tenantId, exam);
      const [row] = await tx
        .insert(procedures)
        .values({
          orgId: ctx.tenantId,
          companyId: originCompany(exam),
          healthExamId: exam.id,
          procedureCode: input.code,
          otherDescription: input.otherDescription ?? null,
          performedAt: input.performedAt,
          resultStatus: input.resultStatus,
          resultInterpretation:
            input.resultStatus === "available"
              ? (input.resultInterpretation ?? null)
              : null,
          createdBy: ctx.userId,
        })
        .returning();
      return row;
    }),
  );
}

/**
 * Atualiza a situação do resultado e/ou a interpretação (normal/alterado) do complementar. São as
 * únicas colunas com UPDATE para o `app_runtime`; o resultado clínico nunca é gravado aqui.
 * Resultado pendente não tem interpretação: marcar pendente limpa a interpretação (a equipe pode).
 * Registrar ou mudar a interpretação é só do examinador do exame ou do coordenador em vigor
 * (servidor e gatilho do banco).
 */
export async function setExamProcedureResult(
  ctx: TenantContext,
  examId: string,
  procedureId: string,
  update: ProcedureResultUpdate,
): Promise<HealthExamProcedure | null> {
  return auditedTenantWrite(ctx.tenantId, "medicine.exam_procedures.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId);
      const where = and(
        eq(procedures.orgId, ctx.tenantId),
        eq(procedures.healthExamId, exam.id),
        eq(procedures.id, procedureId),
      );
      const [current] = await tx
        .select({
          resultStatus: procedures.resultStatus,
          resultInterpretation: procedures.resultInterpretation,
        })
        .from(procedures)
        .where(where)
        .limit(1)
        .for("update");
      if (!current) return null;
      const resultStatus = update.resultStatus ?? current.resultStatus;
      const resultInterpretation =
        resultStatus === "pending"
          ? null
          : update.resultInterpretation !== undefined
            ? update.resultInterpretation
            : current.resultInterpretation;
      if (resultStatus === "pending" && update.resultInterpretation)
        throw new ValidationError(RESULT_INTERPRETATION_NEEDS_AVAILABLE_MESSAGE);
      if (
        resultInterpretation !== current.resultInterpretation &&
        !(resultInterpretation === null && resultStatus === "pending")
      )
        await assertResultInterpreterTx(tx, ctx.tenantId, exam);
      const [row] = await tx
        .update(procedures)
        .set({ resultStatus, resultInterpretation })
        .where(where)
        .returning();
      return row ?? null;
    }),
  );
}

/** Remove um registro digitado errado. Prévias já arquivadas guardam a própria cópia. */
export async function removeExamProcedure(
  ctx: TenantContext,
  examId: string,
  procedureId: string,
): Promise<boolean> {
  return auditedTenantWrite(ctx.tenantId, "medicine.exam_procedures.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const [anySigned] = await tx
        .select({ id: signed.id })
        .from(signed)
        .where(and(eq(signed.orgId, ctx.tenantId), eq(signed.healthExamId, exam.id)))
        .limit(1);
      if (anySigned) throw new EntityInUseError(PROCEDURE_DELETE_SIGNED_MESSAGE);
      if (await isActiveReuseSourceTx(tx, ctx.tenantId, [procedureId]))
        throw new EntityInUseError(PROCEDURE_DELETE_REUSE_SOURCE_MESSAGE);
      const rows = await tx
        .delete(procedures)
        .where(
          and(
            eq(procedures.orgId, ctx.tenantId),
            eq(procedures.healthExamId, exam.id),
            eq(procedures.id, procedureId),
          ),
        )
        .returning({ id: procedures.id })
        .catch(procedureDeleteRejected);
      return rows.length > 0;
    }),
  );
}

/** Algum destes complementares é fonte de aproveitamento com aceite vigente (não revogado)? */
async function isActiveReuseSourceTx(
  tx: TenantTransaction,
  orgId: string,
  procedureIds: string[],
): Promise<boolean> {
  if (!procedureIds.length) return false;
  const revoking = alias(reuses, "revoking");
  const rows = await tx
    .select({ id: reuses.id })
    .from(reuses)
    .where(
      and(
        eq(reuses.orgId, orgId),
        eq(reuses.action, "accepted"),
        inArray(reuses.sourceProcedureId, procedureIds),
        notExists(
          tx
            .select({ id: revoking.id })
            .from(revoking)
            .where(
              and(eq(revoking.orgId, reuses.orgId), eq(revoking.revokesId, reuses.id)),
            ),
        ),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** Gatilho `health_exam_procedures_delete_guard` (0101): exclusão barrada → IN_USE. */
export function procedureDeleteRejected(error: unknown): never {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    const e = current as { code?: string; constraint_name?: string; message?: string };
    if (e.code === "23503" && e.constraint_name === "health_exam_procedures_in_use")
      throw new EntityInUseError(e.message ?? PROCEDURE_DELETE_SIGNED_MESSAGE);
    current = (current as { cause?: unknown }).cause;
  }
  throw error;
}

// ── Prévias arquivadas ───────────────────────────────────────────────────────

const summary = {
  id: docs.id,
  orgId: docs.orgId,
  companyId: docs.companyId,
  healthExamId: docs.healthExamId,
  version: docs.version,
  status: docs.status,
  contentSha256: docs.contentSha256,
  generatedBy: docs.generatedBy,
  generatedAt: docs.generatedAt,
};

/** Prévias do ASO do exame, da mais recente à mais antiga (sem o conteúdo). */
export async function listAsoDocuments(
  ctx: TenantContext,
  examId: string,
): Promise<AsoDocumentSummary[]> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    return tx
      .select(summary)
      .from(docs)
      .where(and(eq(docs.orgId, ctx.tenantId), eq(docs.healthExamId, exam.id)))
      .orderBy(desc(docs.version));
  });
}

export async function getAsoDocument(
  ctx: TenantContext,
  id: string,
): Promise<AsoDocument> {
  return actorTx(ctx, async (tx) => {
    const [doc] = await tx
      .select()
      .from(docs)
      .where(and(eq(docs.orgId, ctx.tenantId), eq(docs.id, id)))
      .limit(1);
    if (!doc) throw new NotFoundError();
    await assertCompanyModuleTx(tx, ctx.tenantId, doc.companyId, "medicine");
    return doc;
  });
}

/**
 * NOB-110 (P1-01): fatos para emitir a versão para assinatura do ASO (fluxo A), só leitura: o
 * examinador do exame, se a conta da sessão é ele com identidade verificada (mesma função central
 * do registro), anulação, registro clínico do examinador e a versão mais recente das prévias.
 */
export async function loadAsoSigningFacts(ctx: TenantContext, examId: string) {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    const allowed = exam.doctorId ? await actorClinicalMedicoIdsTx(tx, ctx.tenantId) : [];
    const [{ last }] = await tx
      .select({ last: max(docs.version) })
      .from(docs)
      .where(and(eq(docs.orgId, ctx.tenantId), eq(docs.healthExamId, exam.id)));
    return {
      hasExaminer: exam.doctorId !== null,
      actorIsExaminer: exam.doctorId !== null && allowed.includes(exam.doctorId),
      annulled: exam.annulledAt !== null,
      clinicalRecordProblem: examinerClinicalRecordProblem(
        await examinerNoteAtTx(tx, ctx.tenantId, exam.id),
        "signed_aso",
      ),
      latestVersion: last ?? null,
    };
  });
}

/** Arquiva uma nova versão (imutável). A RLS exige exame com médico examinador. */
export async function insertAsoDocument(
  ctx: TenantContext,
  examId: string,
  input: { content: unknown; contentSha256: string },
): Promise<AsoDocumentSummary> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.aso_documents.generate_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const exam = await findExam(tx, ctx.tenantId, examId);
        // NOB-110 (auditoria C-02): resultado pendente registrado agora (conferido na transação,
        // depois da composição montada fora dela) deixa o ASO pendente: não há prévia.
        if (await registeredPendingTx(tx, ctx.tenantId, exam.id))
          throw new ValidationError(ASO_RESULT_PENDING_MESSAGE);
        const [{ last }] = await tx
          .select({ last: max(docs.version) })
          .from(docs)
          .where(and(eq(docs.orgId, ctx.tenantId), eq(docs.healthExamId, exam.id)));
        const [created] = await tx
          .insert(docs)
          .values({
            orgId: ctx.tenantId,
            companyId: originCompany(exam),
            healthExamId: exam.id,
            version: (last ?? 0) + 1,
            content: input.content,
            contentSha256: input.contentSha256,
            generatedBy: ctx.userId,
          })
          .returning(summary)
          .catch((error: unknown) => {
            // C-09: o gatilho do backstop do fluxo A recusou (pendência apurada pelo banco).
            examinerPrerequisitesRejected(error);
            throw error;
          });
        return created;
      }),
  );
}

/**
 * Exame com prévia, ASO assinado arquivado, dispensa médica ou aceite de aproveitamento de
 * complementar (NOB-110, atos clínicos)? Bloqueia a exclusão do exame e do funcionário: o histórico é preservado (MED-11,
 * MED-18).
 */
export async function hasAsoDocumentsTx(
  tx: TenantTransaction,
  orgId: string,
  filter: { examId: string } | { employeeId: string },
): Promise<boolean> {
  for (const table of [docs, signed, waivers, reuses]) {
    const rows =
      "examId" in filter
        ? await tx
            .select({ id: table.id })
            .from(table)
            .where(and(eq(table.orgId, orgId), eq(table.healthExamId, filter.examId)))
            .limit(1)
        : await tx
            .select({ id: table.id })
            .from(table)
            .innerJoin(healthExams, eq(healthExams.id, table.healthExamId))
            .where(
              and(eq(table.orgId, orgId), eq(healthExams.employeeId, filter.employeeId)),
            )
            .limit(1);
    if (rows.length > 0) return true;
  }
  // Complementar deste exame (ou do funcionário) aproveitado com aceite vigente em outro exame.
  const own = await tx
    .select({ id: procedures.id })
    .from(procedures)
    .innerJoin(healthExams, eq(healthExams.id, procedures.healthExamId))
    .where(
      and(
        eq(procedures.orgId, orgId),
        "examId" in filter
          ? eq(procedures.healthExamId, filter.examId)
          : eq(healthExams.employeeId, filter.employeeId),
      ),
    );
  return isActiveReuseSourceTx(
    tx,
    orgId,
    own.map((p) => p.id),
  );
}

// ── Empresa de origem (MED-07) ───────────────────────────────────────────────

/**
 * Confirma a origem de exame anterior ao controle (empresa nula): o responsável pelo escritório
 * atesta, com justificativa, que o exame foi realizado na empresa atual do funcionário. Nada é
 * inferido; a confirmação guarda autor, data e motivo, e a empresa não muda depois (trigger).
 */
export async function confirmExamCompanyOrigin(
  ctx: TenantContext,
  examId: string,
  note: string,
): Promise<{ id: string; companyId: string; companyOrigin: "confirmed" }> {
  if (ctx.role !== "owner")
    throw new ForbiddenError(
      "Somente o responsável pelo escritório pode confirmar a empresa de origem de um exame.",
    );
  return auditedTenantWrite(ctx.tenantId, "medicine.exam_origin.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      if (exam.companyId)
        throw new ValidationError("A empresa de origem deste exame já está registrada.");
      const [employee] = await tx
        .select({ companyId: employees.companyId })
        .from(employees)
        .where(and(eq(employees.orgId, ctx.tenantId), eq(employees.id, exam.employeeId)))
        .limit(1);
      if (!employee) throw new NotFoundError();
      await assertCompanyModuleTx(tx, ctx.tenantId, employee.companyId, "medicine");
      const [row] = await tx
        .update(healthExams)
        .set({
          companyId: employee.companyId,
          companyOrigin: "confirmed",
          companyOriginConfirmedBy: ctx.userId,
          companyOriginConfirmedAt: new Date(),
          companyOriginNote: note,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(healthExams.orgId, ctx.tenantId),
            eq(healthExams.id, exam.id),
            isNull(healthExams.companyId),
          ),
        )
        .returning({ id: healthExams.id, companyId: healthExams.companyId });
      if (!row?.companyId) throw new NotFoundError();
      return {
        id: row.id,
        companyId: row.companyId,
        companyOrigin: "confirmed" as const,
      };
    }),
  );
}

// ── Confirmação do examinador ("apto com restrição") ─────────────────────────

export async function listExaminerConclusions(
  ctx: TenantContext,
  examId: string,
): Promise<AsoExaminerConclusion[]> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    return tx
      .select()
      .from(conclusions)
      .where(
        and(eq(conclusions.orgId, ctx.tenantId), eq(conclusions.healthExamId, exam.id)),
      )
      .orderBy(desc(conclusions.confirmedAt));
  });
}

/**
 * O médico examinador do exame, pela conta vinculada a ele (NOB-149), confirma apto ou inapto
 * quando o exame registra "apto com restrição". Papel no escritório não substitui o vínculo; a
 * RLS repete a regra.
 */
export async function confirmExaminerConclusion(
  ctx: TenantContext,
  examId: string,
  conclusion: "fit" | "unfit",
  /** Pré-requisitos clínicos pendentes (NOB-110), conferidos depois da autorização. */
  prerequisiteProblem: string | null = null,
): Promise<AsoExaminerConclusion> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.aso_examiner_conclusions.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
        if (exam.aptitude !== "fit_with_restrictions")
          throw new ValidationError(
            "A confirmação do examinador só é usada quando o exame registra “apto com restrição”.",
          );
        if (!exam.doctorId)
          throw new ValidationError("O exame não tem médico examinador informado.");
        const companyId = originCompany(exam);
        // NOB-158: só com identidade verificada (função central), nunca o vínculo sozinho.
        const clinical = await actorClinicalMedicoIdsTx(tx, ctx.tenantId);
        if (!clinical.includes(exam.doctorId))
          throw new ForbiddenError(
            "Somente o médico examinador deste exame, com acesso vinculado e identidade verificada, pode confirmar apto ou inapto.",
          );
        // NOB-110 (F2a/F2b): exame anulado não recebe confirmação (o gatilho da 0108 repete).
        if (exam.annulledAt) throw new ValidationError(ASO_EXAM_ANNULLED_MESSAGE);
        // NOB-110: com complementar previsto pendente ou exame clínico não presencial, o ASO
        // está pendente e não há conclusão a confirmar.
        if (prerequisiteProblem) throw new ValidationError(prerequisiteProblem);
        // NOB-110 (auditoria C-02): o pendente registrado é conferido de novo com o exame travado.
        if (await registeredPendingTx(tx, ctx.tenantId, exam.id))
          throw new ValidationError(ASO_RESULT_PENDING_MESSAGE);
        // NOB-110 (F2b, D3.1/D3.2; NR-7 7.6.1, CEM art. 87): sem o registro clínico do atendimento
        // pelo próprio examinador, não há conclusão a confirmar. O gatilho da 0110 repete a regra.
        const recordProblem = examinerClinicalRecordProblem(
          await examinerNoteAtTx(tx, ctx.tenantId, exam.id),
          "conclusion",
        );
        if (recordProblem) throw new ValidationError(recordProblem);
        const [row] = await tx
          .insert(conclusions)
          .values({
            orgId: ctx.tenantId,
            companyId,
            healthExamId: exam.id,
            conclusion,
            recordedAptitude: exam.aptitude,
            examinerMedicoId: exam.doctorId,
            confirmedBy: ctx.userId,
          })
          .returning()
          .catch((error: unknown) => {
            examinerPrerequisitesRejected(error);
            throw error;
          });
        return row;
      }),
  );
}

// ── Dispensa fundamentada de complementar previsto (NOB-110) ─────────────────

export type AsoProcedureWaiverItem = Omit<AsoProcedureWaiver, "recordedAt"> & {
  recordedAt: string;
  authorName: string | null;
  /** Dispensa revogada por outra linha (a revogação não aparece como dispensa vigente). */
  revokedById: string | null;
  /**
   * Dispensa do examinador anterior: o médico do exame foi trocado e ela não conta mais (o novo
   * examinador decide). Só em dispensa não revogada.
   */
  supersededByExaminerChange: boolean;
};

/** Histórico de dispensas e revogações do exame, do mais antigo ao mais recente. */
export async function listProcedureWaivers(
  ctx: TenantContext,
  examId: string,
): Promise<AsoProcedureWaiverItem[]> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    const rows = await tx
      .select({ waiver: waivers, authorName: medicos.name })
      .from(waivers)
      .leftJoin(
        medicos,
        and(eq(medicos.id, waivers.authorMedicoId), eq(medicos.orgId, waivers.orgId)),
      )
      .where(and(eq(waivers.orgId, ctx.tenantId), eq(waivers.healthExamId, exam.id)))
      .orderBy(asc(waivers.recordedAt));
    return rows.map(({ waiver, authorName }) => ({
      ...waiver,
      recordedAt: waiver.recordedAt.toISOString(),
      authorName: authorName ?? null,
      revokedById: rows.find((r) => r.waiver.revokesId === waiver.id)?.waiver.id ?? null,
      supersededByExaminerChange:
        waiver.action === "waived" &&
        waiver.authorBasis === "examiner" &&
        waiver.authorMedicoId !== exam.doctorId,
    }));
  });
}

const WAIVER_FORBIDDEN =
  "Só o médico responsável pelo PCMSO em vigor hoje na empresa do exame, pela conta vinculada e com identidade verificada, dispensa um exame previsto, e só por exceção prevista na NR-7. O médico examinador segue o PCMSO e não dispensa (NR-7 7.5.4 d); papel no escritório não substitui.";
const WAIVER_REVOKE_FORBIDDEN =
  "Só o médico examinador deste exame ou o médico responsável pelo PCMSO em vigor, pela conta vinculada e com identidade verificada, revoga uma dispensa. Papel no escritório não substitui.";

/**
 * Quem pode REVOGAR uma dispensa no exame (regra anterior, mantida): médico (CRM) com acesso clínico
 * efetivo (NOB-158), examinador do exame ou coordenador com designação em vigor hoje na empresa do
 * exame. Mesma regra da policy `aso_procedure_waivers_insert` para `revoked`.
 */
async function waiverRevokerTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: { doctorId: string | null; companyId: string | null },
): Promise<{ medicoId: string; basis: "examiner" | "coordinator" }> {
  const clinical = await actorClinicalMedicoIdsTx(tx, ctx.tenantId);
  const candidates: { medicoId: string; basis: "examiner" | "coordinator" }[] = [];
  if (exam.doctorId && clinical.includes(exam.doctorId))
    candidates.push({ medicoId: exam.doctorId, basis: "examiner" });
  if (exam.companyId && clinical.length) {
    const assignment = await assignmentInForceTodayTx(tx, ctx.tenantId, exam.companyId);
    if (assignment && clinical.includes(assignment.medicoId))
      candidates.push({ medicoId: assignment.medicoId, basis: "coordinator" });
  }
  for (const candidate of candidates) {
    const [medico] = await tx
      .select({ profession: medicos.profession })
      .from(medicos)
      .where(and(eq(medicos.orgId, ctx.tenantId), eq(medicos.id, candidate.medicoId)))
      .limit(1);
    // Psicólogo (CRP) não dispensa exame médico, nem como examinador cadastrado por engano.
    if (medico?.profession === "physician") return candidate;
  }
  throw new ForbiddenError(WAIVER_REVOKE_FORBIDDEN);
}

/**
 * Médico responsável pelo PCMSO em vigor hoje na empresa, pela conta da sessão: médico (CRM) com
 * acesso clínico efetivo (NOB-158) e designação vigente sem sobreposição. Único autor da dispensa
 * normativa, do aceite de aproveitamento (NR-7 7.5.17) e da liberação clínica do ASO externo.
 */
async function coordinatorInForceAuthorTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  companyId: string,
  forbidden: string,
): Promise<{ medicoId: string; crm: string | null; registrationUf: string | null }> {
  const clinical = await actorClinicalMedicoIdsTx(tx, ctx.tenantId);
  if (clinical.length) {
    const assignment = await assignmentInForceTodayTx(tx, ctx.tenantId, companyId);
    if (assignment && clinical.includes(assignment.medicoId)) {
      const [medico] = await tx
        .select({
          profession: medicos.profession,
          crm: medicos.crm,
          registrationUf: medicos.registrationUf,
        })
        .from(medicos)
        .where(and(eq(medicos.orgId, ctx.tenantId), eq(medicos.id, assignment.medicoId)))
        .limit(1);
      if (medico?.profession === "physician")
        return {
          medicoId: assignment.medicoId,
          crm: medico.crm,
          registrationUf: medico.registrationUf,
        };
    }
  }
  throw new ForbiddenError(forbidden);
}

function waiverRejected(error: unknown, forbidden = WAIVER_FORBIDDEN): never {
  const code = (error as { cause?: { code?: string } }).cause?.code;
  const message = (error as { cause?: { message?: string } }).cause?.message;
  if (code === "42501") throw new ForbiddenError(forbidden);
  if (code === "23505") throw new ValidationError("Esta dispensa já foi revogada.");
  if (code === "23514" && message && !/violates/.test(message))
    throw new ValidationError(message);
  throw error;
}

const sameDescription = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").trim().toLocaleLowerCase("pt-BR") ===
  (b ?? "").trim().toLocaleLowerCase("pt-BR");

/**
 * Registra a dispensa de um complementar previsto por exceção da NR-7 (lista fechada). `problem`
 * vem do núcleo (previsto neste exame, situação e exceção normativa, conferidos contra o plano
 * aprovado) e só é aplicado depois da autorização. Uma dispensa normativa vigente por
 * procedimento; resultado pendente nunca é dispensado. A RLS e o gatilho conferem de novo.
 */
export async function insertProcedureWaiver(
  ctx: TenantContext,
  examId: string,
  input: ProcedureWaiverValues,
  problem: string | null,
): Promise<AsoProcedureWaiver> {
  return auditedTenantWrite(ctx.tenantId, "medicine.aso_waivers.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const companyId = originCompany(exam);
      const author = await coordinatorInForceAuthorTx(
        tx,
        ctx,
        companyId,
        WAIVER_FORBIDDEN,
      );
      if (problem) throw new ValidationError(problem);
      const otherDescription = input.otherDescription ?? null;
      const pending = await tx
        .select({ id: procedures.id, otherDescription: procedures.otherDescription })
        .from(procedures)
        .where(
          and(
            eq(procedures.orgId, ctx.tenantId),
            eq(procedures.healthExamId, exam.id),
            eq(procedures.procedureCode, input.code),
            eq(procedures.resultStatus, "pending"),
          ),
        );
      if (pending.some((p) => sameDescription(p.otherDescription, otherDescription)))
        throw new ValidationError(
          "O procedimento tem resultado pendente neste exame: resultado pendente não é dispensado. O ASO fica pendente até o resultado estar disponível.",
        );
      const active = await activeWaiversTx(tx, ctx.tenantId, exam);
      // Dispensa anterior à revisão clínica (sem referência normativa) não tem efeito e não impede.
      if (
        active.some(
          (w) =>
            w.normativeRef &&
            w.procedureCode === input.code &&
            sameDescription(w.otherDescription, otherDescription),
        )
      )
        throw new ValidationError(
          "Já há dispensa vigente para este exame. Revogue-a antes de registrar outra.",
        );
      try {
        const [row] = await tx
          .insert(waivers)
          .values({
            orgId: ctx.tenantId,
            companyId,
            healthExamId: exam.id,
            action: "waived",
            procedureCode: input.code,
            otherDescription,
            reasonCategory: input.reasonCategory,
            normativeRef: input.normativeRef,
            justification: input.justification,
            authorMedicoId: author.medicoId,
            authorBasis: "coordinator",
            recordedBy: ctx.userId,
          })
          .returning();
        return row;
      } catch (error) {
        waiverRejected(error);
      }
    }),
  );
}

/** Revoga uma dispensa vigente: nova linha `revoked` com justificativa; a original fica. */
export async function revokeProcedureWaiver(
  ctx: TenantContext,
  examId: string,
  waiverId: string,
  justification: string,
): Promise<AsoProcedureWaiver> {
  return auditedTenantWrite(ctx.tenantId, "medicine.aso_waivers.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const companyId = originCompany(exam);
      const author = await waiverRevokerTx(tx, ctx, exam);
      const [target] = await tx
        .select()
        .from(waivers)
        .where(
          and(
            eq(waivers.orgId, ctx.tenantId),
            eq(waivers.healthExamId, exam.id),
            eq(waivers.id, waiverId),
          ),
        )
        .limit(1);
      if (!target) throw new NotFoundError();
      if (target.action !== "waived")
        throw new ValidationError("Só uma dispensa pode ser revogada.");
      try {
        const [row] = await tx
          .insert(waivers)
          .values({
            orgId: ctx.tenantId,
            companyId,
            healthExamId: exam.id,
            action: "revoked",
            procedureCode: target.procedureCode,
            otherDescription: target.otherDescription,
            reasonCategory: null,
            justification,
            revokesId: target.id,
            authorMedicoId: author.medicoId,
            authorBasis: author.basis,
            recordedBy: ctx.userId,
          })
          .returning();
        return row;
      } catch (error) {
        waiverRejected(error, WAIVER_REVOKE_FORBIDDEN);
      }
    }),
  );
}

// ── Aproveitamento de complementar no admissional (NR-7 7.5.17) ──────────────

const REUSE_FORBIDDEN =
  "Só o médico responsável pelo PCMSO em vigor hoje na empresa do exame, pela conta vinculada e com identidade verificada, aceita o aproveitamento de complementar anterior (NR-7 7.5.17, a critério do médico responsável). Examinador, psicólogo, owner e equipe não aceitam.";

export type AsoProcedureReuseItem = Omit<AsoProcedureReuse, "recordedAt"> & {
  recordedAt: string;
  authorName: string | null;
  /** Aceite revogado por outra linha. */
  revokedById: string | null;
};

/** Histórico de aceites e revogações de aproveitamento do exame, do mais antigo ao mais recente. */
export async function listProcedureReuses(
  ctx: TenantContext,
  examId: string,
): Promise<AsoProcedureReuseItem[]> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    const rows = await tx
      .select({ reuse: reuses, authorName: medicos.name })
      .from(reuses)
      .leftJoin(
        medicos,
        and(eq(medicos.id, reuses.authorMedicoId), eq(medicos.orgId, reuses.orgId)),
      )
      .where(and(eq(reuses.orgId, ctx.tenantId), eq(reuses.healthExamId, exam.id)))
      .orderBy(asc(reuses.recordedAt));
    return rows.map(({ reuse, authorName }) => ({
      ...reuse,
      recordedAt: reuse.recordedAt.toISOString(),
      authorName: authorName ?? null,
      revokedById: rows.find((r) => r.reuse.revokesId === reuse.id)?.reuse.id ?? null,
    }));
  });
}

function reuseRejected(error: unknown): never {
  const code = (error as { cause?: { code?: string } }).cause?.code;
  const message = (error as { cause?: { message?: string } }).cause?.message;
  if (code === "42501") throw new ForbiddenError(REUSE_FORBIDDEN);
  if (code === "23505")
    throw new ValidationError(
      "Este aceite já foi revogado, ou já há aproveitamento vigente deste procedimento neste exame.",
    );
  if (code === "23514" && message && !/violates/.test(message))
    throw new ValidationError(message);
  throw error;
}

/**
 * Aceite explícito do aproveitamento de complementar anterior no admissional (NR-7 7.5.17) pelo
 * médico responsável pelo PCMSO em vigor. O complementar de origem é lido aqui (nunca do cliente):
 * outro exame do MESMO trabalhador, na MESMA empresa (MED-07, decisão do produto), resultado
 * disponível, nos 90 dias anteriores. `problem` vem do núcleo (previsto neste exame e ainda não
 * atendido) e só é aplicado depois da autorização. A RLS confere de novo.
 */
export async function insertProcedureReuse(
  ctx: TenantContext,
  examId: string,
  input: ProcedureReuseValues,
  problem: string | null,
): Promise<AsoProcedureReuse> {
  return auditedTenantWrite(ctx.tenantId, "medicine.aso_reuses.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const companyId = originCompany(exam);
      const author = await coordinatorInForceAuthorTx(
        tx,
        ctx,
        companyId,
        REUSE_FORBIDDEN,
      );
      if (problem) throw new ValidationError(problem);
      const [source] = await tx
        .select({
          id: procedures.id,
          procedureCode: procedures.procedureCode,
          otherDescription: procedures.otherDescription,
          performedAt: procedures.performedAt,
          resultStatus: procedures.resultStatus,
          companyId: procedures.companyId,
          healthExamId: procedures.healthExamId,
          employeeId: healthExams.employeeId,
        })
        .from(procedures)
        .innerJoin(
          healthExams,
          and(
            eq(healthExams.id, procedures.healthExamId),
            eq(healthExams.orgId, procedures.orgId),
          ),
        )
        .where(
          and(
            eq(procedures.orgId, ctx.tenantId),
            eq(procedures.id, input.sourceProcedureId),
            isNull(healthExams.annulledAt),
          ),
        )
        .limit(1);
      if (
        !source ||
        source.employeeId !== exam.employeeId ||
        source.healthExamId === exam.id
      )
        throw new ValidationError(
          "O complementar a aproveitar precisa ser de outro exame deste mesmo trabalhador.",
        );
      const sourceProblem = reuseCandidateProblem(exam, source);
      if (sourceProblem) throw new ValidationError(sourceProblem);
      try {
        const [row] = await tx
          .insert(reuses)
          .values({
            orgId: ctx.tenantId,
            companyId,
            healthExamId: exam.id,
            action: "accepted",
            sourceProcedureId: source.id,
            procedureCode: source.procedureCode,
            otherDescription: source.otherDescription,
            justification: input.justification,
            authorMedicoId: author.medicoId,
            recordedBy: ctx.userId,
          })
          .returning();
        return row;
      } catch (error) {
        reuseRejected(error);
      }
    }),
  );
}

/** Revoga um aceite vigente: nova linha `revoked` com justificativa; o aceite original fica. */
export async function revokeProcedureReuse(
  ctx: TenantContext,
  examId: string,
  reuseId: string,
  justification: string,
): Promise<AsoProcedureReuse> {
  return auditedTenantWrite(ctx.tenantId, "medicine.aso_reuses.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const companyId = originCompany(exam);
      const author = await coordinatorInForceAuthorTx(
        tx,
        ctx,
        companyId,
        REUSE_FORBIDDEN,
      );
      const [target] = await tx
        .select()
        .from(reuses)
        .where(
          and(
            eq(reuses.orgId, ctx.tenantId),
            eq(reuses.healthExamId, exam.id),
            eq(reuses.id, reuseId),
          ),
        )
        .limit(1);
      if (!target) throw new NotFoundError();
      if (target.action !== "accepted")
        throw new ValidationError("Só um aceite de aproveitamento pode ser revogado.");
      try {
        const [row] = await tx
          .insert(reuses)
          .values({
            orgId: ctx.tenantId,
            companyId,
            healthExamId: exam.id,
            action: "revoked",
            sourceProcedureId: target.sourceProcedureId,
            procedureCode: target.procedureCode,
            otherDescription: target.otherDescription,
            justification,
            revokesId: target.id,
            authorMedicoId: author.medicoId,
            recordedBy: ctx.userId,
          })
          .returning();
        return row;
      } catch (error) {
        reuseRejected(error);
      }
    }),
  );
}

// ── ASO assinado arquivado (NOB-163) ─────────────────────────────────────────

type ReleaseRow = AsoExternalRelease & { authorName: string | null };

function toSignedItem(
  row: AsoSignedDocument,
  all: AsoSignedDocument[],
  releaseRows: ReleaseRow[] = [],
  /**
   * Estado de HOJE do exame (derivado na leitura; o documento não muda). `fingerprint`: impressão
   * digital do conjunto de complementares de hoje (`aso_exam_review_fingerprint`), comparada com a
   * gravada em cada liberação (A1).
   */
  now: {
    reviewNeeded: boolean;
    resultPending: boolean;
    fingerprint: string | null;
    /**
     * NOB-110 (auditoria C-02): complementar com resultado pendente REGISTRADO no exame ou no
     * aproveitado (`aso_exam_has_pending_result`), em qualquer fluxo.
     */
    registeredPending?: boolean;
    /**
     * NOB-110 (F2b): primeira nota clínica do examinador atual (`null` = sem nota). Ausente = não
     * apurado (o item sai sem `clinicalRecordStatus`).
     */
    examinerRecordAt?: Date | null;
  } = {
    reviewNeeded: false,
    resultPending: false,
    fingerprint: null,
  },
): AsoSignedItem {
  const { inForce: active, superseded } = externalReleaseInForce(
    releaseRows.filter((r) => r.signedAsoId === row.id),
    now.fingerprint,
  );
  const replacedById = all.find((other) => other.replacesId === row.id)?.id ?? null;
  const externalStatus = externalConferenceStatus(
    row,
    active,
    now.reviewNeeded && replacedById === null,
    now.resultPending && replacedById === null,
    superseded !== null,
  );
  return {
    id: row.id,
    origin: row.origin,
    previewDocumentId: row.previewDocumentId,
    signatureMethod: row.signatureMethod,
    verificationReference: row.verificationReference,
    signerName: row.signerName,
    signerRegistration: row.signerRegistration,
    signerUf: row.signerUf,
    conclusion: row.conclusion,
    signedOn: row.signedOn,
    fileSha256: row.fileSha256,
    sizeBytes: row.sizeBytes,
    replacesId: row.replacesId,
    replaceReason: row.replaceReason,
    registeredBy: row.registeredBy,
    registeredAt: row.registeredAt.toISOString(),
    replacedById,
    docFacts:
      row.docWorkerName !== null
        ? {
            workerName: row.docWorkerName,
            workerCpfMasked: maskCpf(row.docWorkerCpf),
            companyCnpj: row.docCompanyCnpj ?? "",
            companyRegistrationType: row.docCompanyRegistrationType ?? "cnpj",
            examType: row.docExamType ?? "",
            examDate: row.docExamDate ?? "",
            specificAptitudes: row.docSpecificAptitudes ?? null,
          }
        : null,
    clinicalPendencies: (row.clinicalPendencies as ExternalAsoDivergence[] | null) ?? [],
    resultPending: now.registeredPending === true,
    // F2b: situação do registro clínico derivada na leitura (nada é gravado para o legado).
    ...(now.examinerRecordAt !== undefined
      ? {
          clinicalRecordStatus: clinicalRecordStatus(
            { origin: row.origin, registeredAt: row.registeredAt },
            now.examinerRecordAt,
          ),
        }
      : {}),
    externalStatus,
    effective: externalConferenceEffective(externalStatus),
    activeRelease: active
      ? {
          id: active.id,
          kind: active.kind,
          releasedByMedicoId: active.releasedByMedicoId,
          releasedByName: active.authorName,
          justification: active.justification,
          recordedAt: active.recordedAt.toISOString(),
        }
      : null,
    // A1: impressão digital do conjunto de complementares de hoje, que a tela envia na liberação.
    ...(row.origin === "external_clinic" && row.docWorkerName !== null
      ? { reviewFingerprint: now.fingerprint }
      : {}),
    supersededRelease: superseded
      ? {
          id: superseded.id,
          kind: superseded.kind,
          releasedByName: superseded.authorName,
          recordedAt: superseded.recordedAt.toISOString(),
        }
      : null,
  };
}

async function signedOfExamTx(tx: TenantTransaction, orgId: string, examId: string) {
  return tx
    .select()
    .from(signed)
    .where(and(eq(signed.orgId, orgId), eq(signed.healthExamId, examId)))
    .orderBy(asc(signed.registeredAt));
}

async function releasesOfExamTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
): Promise<ReleaseRow[]> {
  const rows = await tx
    .select({ release: releases, authorName: medicos.name })
    .from(releases)
    .leftJoin(
      medicos,
      and(eq(medicos.id, releases.releasedByMedicoId), eq(medicos.orgId, releases.orgId)),
    )
    .where(and(eq(releases.orgId, orgId), eq(releases.healthExamId, examId)))
    .orderBy(asc(releases.recordedAt));
  return rows.map(({ release, authorName }) => ({
    ...release,
    authorName: authorName ?? null,
  }));
}

/**
 * ASOs assinados do exame com a situação DERIVADA do estado atual do exame (fluxo B conferido):
 * complementar previsto não atendido ou qualquer resultado pendente → `pending_result`; a revisar
 * (alterado ou sem interpretação) sem liberação → `pending_clinical_review`. Mesmas regras das
 * funções `aso_exam_has_pending_result` e `aso_exam_needs_clinical_review` do banco, usadas pela
 * policy de entrega (0101); o "previsto não registrado" depende do plano e é só do app.
 */
/**
 * NOB-140 (S-2220): os ASOs assinados do exame, com vigência e efetividade, lidos DENTRO da
 * transação de quem grava o evento. O exame é lido com FOR SHARE: o registro de um ASO substituto
 * (FOR UPDATE no exame) espera esta transação, ou esta espera ele, então a conferência vale até o
 * commit.
 */
export async function signedAsosOfExamForS2220Tx(
  tx: TenantTransaction,
  ctx: TenantContext,
  examId: string,
) {
  const exam = await findExam(tx, ctx.tenantId, examId);
  return { exam, ...(await signedItemsWithExamStateTx(tx, ctx, exam)) };
}

/**
 * ASOs assinados com a situação de hoje e os dados do exame relidos na transação de quem chama
 * (exame já lido com FOR SHARE ou FOR UPDATE). Usado pela gravação do S-2220 e pela entrega (A2/A3).
 */
async function signedItemsWithExamStateTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: Awaited<ReturnType<typeof findExam>>,
) {
  const { rows, items } = await signedItemsOfExamTx(tx, ctx, exam);
  // NOB-110 (A2/A3): os dados do exame relidos AQUI, com o exame travado, e o carimbo deles. O
  // fluxo B tem a desatualização refeita na transação (6 campos + aptidões); a do fluxo A depende da
  // composição do ASO (riscos e plano, lidos fora da transação) e é garantida pelo carimbo: quem
  // grava compara com o carimbo dos dados usados na conferência.
  const facts = await examFactsTx(tx, ctx, exam);
  const current = currentSignedAso(rows);
  const withOutdated =
    current && current.origin === "external_clinic" && current.docWorkerName !== null
      ? await (async () => {
          const outdated = externalAsoOutdated(
            externalDocFactsOf(current),
            [],
            await externalExamFactsTx(tx, ctx.tenantId, exam),
          );
          return items.map((item) =>
            item.id === current.id
              ? { ...item, outdated, outdatedComparable: true }
              : item,
          );
        })()
      : items;
  return { rows, items: withOutdated, facts, factsStamp: asoExamFactsStamp(facts) };
}

/** Os campos do documento externo como impressos (fluxo B conferido). */
function externalDocFactsOf(row: AsoSignedDocument): ExternalAsoDocFacts {
  return {
    workerName: row.docWorkerName ?? "",
    workerCpf: row.docWorkerCpf ?? "",
    companyCnpj: row.docCompanyCnpj ?? "",
    examType: (row.docExamType ?? "") as ExternalAsoDocFacts["examType"],
    examDate: row.docExamDate ?? "",
    signerName: row.signerName,
    signerRegistration: row.signerRegistration,
    signerUf: row.signerUf,
    conclusion: row.conclusion,
    specificAptitudes:
      (row.docSpecificAptitudes as ExternalAsoDocFacts["specificAptitudes"]) ?? null,
  };
}

/** Carimbo dos dados do exame (A2/A3), lido numa transação própria, antes da conferência. */
export async function loadAsoExamFactsStamp(
  ctx: TenantContext,
  examId: string,
): Promise<string> {
  return asoExamFactsStamp(await loadAsoExamFacts(ctx, examId));
}

/**
 * NOB-110 (auditoria C-01): carimbo de tudo o que a conferência do registro do ASO assinado usa —
 * os fatos do exame (`asoExamFactsStamp`: exame, trabalhador com GES/função, empresa, examinador,
 * complementares do exame e anteriores, dispensas e aproveitamentos vigentes, conclusão do
 * examinador e aptidões específicas), a profissão do examinador, o plano aprovado aplicável (itens e
 * atividades críticas) e a prévia mais recente do exame. O núcleo o lê ANTES de montar a composição
 * e de enviar o arquivo; o registro o relê com o escopo travado (`lockRegistrationScopeTx`) e recusa
 * se mudou: a composição conferida é a do estado em que o ASO é gravado.
 */
async function registrationStampTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: Awaited<ReturnType<typeof findExam>>,
): Promise<string> {
  const facts = await examFactsTx(tx, ctx, exam);
  const companyId = exam.companyId ?? facts.employee.companyId;
  const planItems = await approvedPlanItemsTx(tx, ctx.tenantId, companyId);
  const planActivities = await approvedPlanCriticalActivitiesTx(
    tx,
    ctx.tenantId,
    companyId,
  );
  const [latestPreview] = await tx
    .select({ id: docs.id })
    .from(docs)
    .where(and(eq(docs.orgId, ctx.tenantId), eq(docs.healthExamId, exam.id)))
    .orderBy(desc(docs.version))
    .limit(1);
  const ids = (rows: readonly { id: string }[] | null) =>
    rows === null ? null : rows.map((r) => r.id).sort();
  return JSON.stringify([
    asoExamFactsStamp(facts),
    facts.examiner?.profession ?? null,
    ids(planItems),
    ids(planActivities),
    latestPreview?.id ?? null,
  ]);
}

/** Carimbo do registro (C-01), numa transação própria: o núcleo o lê antes da composição. */
export async function loadAsoRegistrationStamp(
  ctx: TenantContext,
  examId: string,
): Promise<string> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    return registrationStampTx(tx, ctx, exam);
  });
}

/**
 * NOB-110 (auditoria C-01): protocolo de trava do registro do ASO assinado, antes de qualquer
 * leitura. Ordem fixa (sem ciclo com as demais escritas):
 * 1. trava consultiva da base médica da empresa (`lockMedicalRiskBasisTx`, a mesma da aprovação do
 *    plano de exames): nenhum plano novo é aprovado no meio do registro;
 * 2. `FOR UPDATE` em TODOS os exames do trabalhador na empresa do exame, em ordem de id (o próprio
 *    exame incluído): toda escrita em complementares, dispensas, aproveitamentos, conclusão do
 *    examinador, aptidões específicas e prévias trava o exame dela antes (FOR SHARE ou FOR UPDATE),
 *    então espera este registro — inclusive a do complementar de outro exame que é aproveitado aqui
 *    ou que conta como "em dia";
 * 3. `FOR SHARE` no trabalhador (GES, função, desligamento e identidade usados na composição).
 * Tudo na mesma conexão da transação (sem conexão aninhada).
 */
async function lockRegistrationScopeTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  examId: string,
) {
  const [identity] = await tx
    .select({ employeeId: healthExams.employeeId, companyId: healthExams.companyId })
    .from(healthExams)
    .where(and(eq(healthExams.orgId, ctx.tenantId), eq(healthExams.id, examId)))
    .limit(1);
  if (!identity) throw new NotFoundError();
  if (identity.companyId)
    await lockMedicalRiskBasisTx(tx, ctx.tenantId, identity.companyId);
  await tx
    .select({ id: healthExams.id })
    .from(healthExams)
    .where(
      and(
        eq(healthExams.orgId, ctx.tenantId),
        identity.companyId
          ? and(
              eq(healthExams.employeeId, identity.employeeId),
              eq(healthExams.companyId, identity.companyId),
            )
          : eq(healthExams.id, examId),
      ),
    )
    .orderBy(asc(healthExams.id))
    .for("update");
  await tx
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.orgId, ctx.tenantId), eq(employees.id, identity.employeeId)))
    .for("share");
}

/**
 * Impressão digital do conjunto de complementares que a liberação do ASO externo revisa (A1): a
 * mesma função do banco que o gatilho grava na liberação e a policy de entrega compara (0106).
 */
async function reviewFingerprintTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
): Promise<string | null> {
  const [row] = (await tx.execute(
    sql`select public.aso_exam_review_fingerprint(${orgId}, ${examId}::uuid) as fingerprint`,
  )) as unknown as { fingerprint: string | null }[];
  return row?.fingerprint ?? null;
}

async function signedItemsOfExamTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: Awaited<ReturnType<typeof findExam>>,
) {
  const rows = await signedOfExamTx(tx, ctx.tenantId, exam.id);
  const releaseRows = await releasesOfExamTx(tx, ctx.tenantId, exam.id);
  const conferred = rows.some(
    (r) => r.origin === "external_clinic" && r.docWorkerName !== null,
  );
  // NOB-110 (auditoria C-03): a efetividade do ASO já registrado usa só fatos do PRÓPRIO exame —
  // complementar registrado com resultado pendente (`aso_exam_has_pending_result`, a mesma função
  // da policy de entrega) e complementar a revisar. O plano aprovado e o GES de hoje não entram: o
  // "previsto não registrado" é conferido no registro e na liberação, nunca depois.
  const registeredPending = rows.length
    ? await registeredPendingTx(tx, ctx.tenantId, exam.id)
    : false;
  const now = {
    reviewNeeded:
      conferred && exam.companyId
        ? (await alteredOfExamTx(tx, ctx, exam)).length > 0
        : false,
    resultPending: registeredPending,
    fingerprint: conferred ? await reviewFingerprintTx(tx, ctx.tenantId, exam.id) : null,
    registeredPending,
    // F2b: só quando há ASO do fluxo A (o B é sempre "não se aplica").
    examinerRecordAt: rows.some((r) => r.origin === "examiner")
      ? await examinerNoteAtTx(tx, ctx.tenantId, exam.id)
      : null,
  };
  return {
    rows,
    items: rows.map((row) => toSignedItem(row, rows, releaseRows, now)),
  };
}

/**
 * Dados cadastrados do exame que o ASO externo precisa reproduzir (conferência de 6 campos,
 * NOB-163 P4): trabalhador (nome e CPF), CNPJ da empresa do exame, tipo, data, aptidão registrada
 * e o médico examinador. Nunca lê observações clínicas.
 */
async function externalExamFactsTx(
  tx: TenantTransaction,
  orgId: string,
  exam: Awaited<ReturnType<typeof findExam>>,
): Promise<ExternalAsoExamFacts> {
  const [employee] = await tx
    .select({ fullName: employees.fullName, cpf: employees.cpf })
    .from(employees)
    .where(and(eq(employees.orgId, orgId), eq(employees.id, exam.employeeId)))
    .limit(1);
  const [company] = exam.companyId
    ? await tx
        .select({
          cnpj: companies.cnpj,
          registrationType: companies.registrationType,
          caepf: companies.caepf,
        })
        .from(companies)
        .where(and(eq(companies.orgId, orgId), eq(companies.id, exam.companyId)))
        .limit(1)
    : [];
  // NOB-110 (F6c1): o documento externo confere com a inscrição escolhida (CNPJ ou CAEPF).
  const companyDocument = company ? companyAsoDocument(company) : null;
  const [examiner] = exam.doctorId
    ? await tx
        .select({ name: medicos.name, crm: medicos.crm, uf: medicos.registrationUf })
        .from(medicos)
        .where(and(eq(medicos.orgId, orgId), eq(medicos.id, exam.doctorId)))
        .limit(1)
    : [];
  return {
    workerName: employee?.fullName ?? "",
    workerCpf: employee?.cpf ?? "",
    companyCnpj: companyDocument?.ok ? companyDocument.number : null,
    companyRegistrationType: companyDocument?.type ?? "cnpj",
    examType: exam.examType,
    performedAt: exam.performedAt,
    aptitude: exam.aptitude,
    examiner: examiner ?? null,
    // NR-7 7.5.19.2: aptidões específicas registradas pelo examinador atual (conferidas com as do
    // documento externo, quando ele as traz).
    recordedSpecificAptitudes: await currentSpecificAptitudesTx(tx, orgId, exam),
  };
}

/** Dados do exame para a conferência do ASO externo (prévia sem gravar e aviso de desatualização). */
export async function loadExternalExamFacts(
  ctx: TenantContext,
  examId: string,
): Promise<ExternalAsoExamFacts> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    return externalExamFactsTx(tx, ctx.tenantId, exam);
  });
}

/** ASOs assinados do exame, do mais antigo ao mais recente, com a cadeia de substituição. */
export async function listSignedAsos(
  ctx: TenantContext,
  examId: string,
): Promise<AsoSignedItem[]> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    return (await signedItemsOfExamTx(tx, ctx, exam)).items;
  });
}

/** Registro para download (o caminho nunca vem do cliente). */
export async function getSignedAso(
  ctx: TenantContext,
  id: string,
): Promise<AsoSignedDocument> {
  return actorTx(ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(signed)
      .where(and(eq(signed.orgId, ctx.tenantId), eq(signed.id, id)))
      .limit(1);
    if (!row) throw new NotFoundError();
    await assertCompanyModuleTx(tx, ctx.tenantId, row.companyId, "medicine");
    return row;
  });
}

/**
 * Complementares do exame na transação de quem chama (com o exame travado): os previstos não
 * atendidos (NOB-110: plano aprovado por tipo de exame, aproveitamento aceito, em dia e dispensa
 * normativa — mesma conta de `plannedComplementaryStatus` da conferência), qualquer complementar com
 * resultado PENDENTE (no exame ou aproveitado) e os a revisar: alterados ou sem interpretação
 * (NOB-163, P4).
 */
/** Complementares a revisar (alterado ou sem interpretação), só com os fatos do exame (C-03). */
async function alteredOfExamTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: Awaited<ReturnType<typeof findExam>>,
) {
  const data = await examFactsTx(tx, ctx, exam);
  return alteredComplementary({
    procedures: data.procedures.map((p) => ({
      procedureCode: p.procedureCode,
      otherDescription: p.otherDescription,
      performedAt: p.performedAt,
      resultStatus: p.resultStatus,
      resultInterpretation: p.resultInterpretation,
    })),
    priorProcedures: data.priorProcedures,
    reuses: data.reuses,
  });
}

async function complementaryStateTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: Awaited<ReturnType<typeof findExam>>,
  companyId: string,
) {
  const data = await examFactsTx(tx, ctx, exam);
  const planItems = await approvedPlanItemsTx(tx, ctx.tenantId, companyId);
  const planActivities = await approvedPlanCriticalActivitiesTx(
    tx,
    ctx.tenantId,
    companyId,
  );
  const procedureFacts = data.procedures.map((p) => ({
    procedureCode: p.procedureCode,
    otherDescription: p.otherDescription,
    performedAt: p.performedAt,
    resultStatus: p.resultStatus,
    resultInterpretation: p.resultInterpretation,
  }));
  const reusedFacts = {
    procedures: procedureFacts,
    priorProcedures: data.priorProcedures,
    reuses: data.reuses,
  };
  const pending = pendingComplementaryForExternalAso(
    reusedFacts,
    plannedComplementaryStatus({
      exam: {
        examType: exam.examType,
        performedAt: exam.performedAt,
        aptitude: exam.aptitude,
        companyId: exam.companyId,
        clinicalExamModality: exam.clinicalExamModality ?? null,
      },
      employee: data.employee,
      procedures: procedureFacts,
      priorProcedures: data.priorProcedures,
      waivers: data.waivers,
      reuses: data.reuses,
      plannedProcedures: plannedProceduresForEmployee(planItems, data.employee),
    }),
  );
  const altered = alteredComplementary(reusedFacts);
  // NR-7 7.5.3/7.5.19.2: atividades críticas do plano aprovado para o GES/função do trabalhador.
  const requiredSpecificActivities =
    criticalActivitiesForEmployee(planActivities, data.employee) ?? [];
  const specificActivitiesUnresolved = criticalActivitiesUnresolved(
    planActivities,
    data.employee,
  );
  return { pending, altered, requiredSpecificActivities, specificActivitiesUnresolved };
}

export type SignedAsoFile = {
  id: string;
  storagePath: string;
  sha256: string;
  sizeBytes: number;
};

/**
 * Registra o ASO assinado já gravado no storage. Confere no servidor (e a RLS confere de novo):
 * - fluxo A: examinador do exame com identidade verificada, CRM/UF do cadastro dele, prévia do
 *   mesmo exame, a mais recente, com o SHA-256 da composição atual (`examinerCheck.previewSha256`,
 *   calculado pelo núcleo; `null` = conferência com bloqueio) e conclusão igual à da prévia. A
 *   composição foi montada fora desta transação: o carimbo dos fatos lido ANTES dela
 *   (`examinerCheck.factsStamp`) é relido aqui, com o escopo travado, e qualquer mudança recusa
 *   (NOB-110, auditoria C-01) — a composição conferida é a do estado gravado;
 * - fluxo B: equipe do escritório (o portão do escritório já barrou cliente);
 * - um ASO vigente por exame: com vigente, o novo precisa substituí-lo, com motivo.
 */
export async function insertSignedAso(
  ctx: TenantContext,
  examId: string,
  input: AsoSignedInput,
  file: SignedAsoFile,
  checkSignedOn: (performedAt: string) => string | null,
  /** Fluxo A: o que o núcleo apurou fora da transação (`null` no fluxo B). */
  examinerCheck: {
    /** SHA-256 da composição atual; `null` = conferência com bloqueio. */
    previewSha256: string | null;
    /** Pré-requisitos clínicos pendentes (NOB-110), conferidos depois da autorização. */
    prerequisiteProblem: string | null;
    /** Carimbo do registro (`loadAsoRegistrationStamp`), lido antes da composição. */
    factsStamp: string;
  } | null,
): Promise<AsoSignedItem> {
  return auditedTenantWrite(ctx.tenantId, "medicine.aso_signed.register_rejected", () =>
    actorTx(ctx, async (tx) => {
      await lockRegistrationScopeTx(tx, ctx, examId);
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const companyId = originCompany(exam);
      const dateProblem = checkSignedOn(exam.performedAt);
      if (dateProblem) throw new ValidationError(dateProblem);

      // Fluxo B: o signatário como consta no documento da clínica externa.
      let signer = { registration: input.signerRegistration, uf: input.signerUf };
      // Fluxo A (F2b): primeira nota clínica do examinador, lida com o exame travado.
      let examinerRecordAt: Date | null = null;
      // Fluxo B (NOB-163, P4): conferência de 6 campos (inclusive a conclusão) e dos complementares
      // previstos com o exame travado. Divergência ou complementar previsto pendente recusa o
      // registro; complementar alterado ou sem interpretação é a única pendência clínica. Mesmo
      // com o signatário sendo o coordenador em vigor, fica pendente: a avaliação do próprio
      // examinador é um ato da conta dele (`examiner_attestation`), nunca automático.
      let clinical: ExternalAsoDivergence[] = [];
      if (input.origin === "external_clinic") {
        // Exame clínico remoto: recusado, não liberável; sem modalidade: informar antes.
        const modalityProblem = externalAsoModalityProblem(exam.clinicalExamModality);
        if (modalityProblem) throw new ValidationError(modalityProblem);
        // Fonte da verdade: releitura com o exame travado (FOR UPDATE) — complementares previstos
        // (plano aprovado, aproveitamento aceito, em dia e dispensa normativa), interpretação dos
        // resultados, aptidão e modalidade. A leitura do núcleo antes do upload é só falha
        // antecipada.
        const state = await complementaryStateTx(tx, ctx, exam, companyId);
        const facts = {
          ...(await externalExamFactsTx(tx, ctx.tenantId, exam)),
          pendingComplementary: state.pending,
          alteredComplementary: state.altered,
          requiredSpecificActivities: state.requiredSpecificActivities,
          specificActivitiesUnresolved: state.specificActivitiesUnresolved,
        };
        const divergences = externalAsoDivergences(
          {
            workerName: input.docWorkerName!,
            workerCpf: input.docWorkerCpf!,
            companyCnpj: input.docCompanyCnpj!,
            examType: input.docExamType!,
            examDate: input.docExamDate!,
            signerName: input.signerName,
            signerRegistration: input.signerRegistration,
            signerUf: input.signerUf,
            conclusion: input.conclusion,
            specificAptitudes: input.docSpecificAptitudes ?? [],
          },
          facts,
        );
        if (registrationDivergences(divergences).length)
          throw new ValidationError(externalAsoRefusalMessage(divergences));
        clinical = clinicalDivergences(divergences);
      }
      if (input.origin === "examiner") {
        if (!exam.doctorId)
          throw new ValidationError("O exame não tem médico examinador informado.");
        const allowed = await actorClinicalMedicoIdsTx(tx, ctx.tenantId);
        if (!allowed.includes(exam.doctorId))
          throw new ForbiddenError(
            "Só o médico examinador do exame, pela conta vinculada e com identidade verificada, registra o ASO assinado por ele.",
          );
        const [examiner] = await tx
          .select({ crm: medicos.crm, uf: medicos.registrationUf })
          .from(medicos)
          .where(and(eq(medicos.orgId, ctx.tenantId), eq(medicos.id, exam.doctorId)))
          .limit(1);
        // Conferência de consistência, tolerante só à formatação do número (NOB-110): quem
        // registra já foi decidido acima pelo vínculo verificado; o CRM nunca autoriza sozinho.
        const match = examiner
          ? compareProfessionalRegistration(examiner, {
              registration: input.signerRegistration,
              uf: input.signerUf,
            })
          : "mismatch";
        if (examiner && match === "registered_not_canonical")
          throw new ValidationError(
            registeredNotCanonicalMessage("do médico examinador", examiner.crm),
          );
        if (!examiner || match !== "match")
          throw new ValidationError(
            "O CRM/UF do signatário não é o do médico examinador do exame.",
          );
        // Grava o signatário como está no cadastro (é o que a prévia assinada imprime e o que a
        // RLS confere, por igualdade exata, contra `medicos`).
        signer = { registration: examiner.crm, uf: examiner.uf ?? input.signerUf };
        const [preview] = await tx
          .select({
            content: docs.content,
            version: docs.version,
            contentSha256: docs.contentSha256,
          })
          .from(docs)
          .where(
            and(
              eq(docs.orgId, ctx.tenantId),
              eq(docs.healthExamId, exam.id),
              eq(docs.id, input.previewDocumentId!),
            ),
          )
          .limit(1);
        if (!preview) throw new ValidationError("A prévia informada não é deste exame.");
        if (!examinerCheck)
          throw new ValidationError(ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE, {
            "exam.changed": ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE,
          });
        // NOB-110 (auditoria C-01): os fatos relidos com o escopo travado são os mesmos de quando a
        // composição foi montada? Senão, a conferência (prévia × composição, pendências) não vale
        // para o estado que seria gravado: recusa, e o núcleo remove o arquivo enviado.
        if ((await registrationStampTx(tx, ctx, exam)) !== examinerCheck.factsStamp)
          throw new ValidationError(ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE, {
            "exam.changed": ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE,
          });
        // NOB-110: o ASO está pendente (complementar previsto ou exame clínico não presencial).
        if (examinerCheck.prerequisiteProblem)
          throw new ValidationError(examinerCheck.prerequisiteProblem);
        // NOB-110 (F2b, D3.1/D3.2/D3.4; NR-7 7.6.1, CEM art. 87): o ASO do fluxo A (inclusive a
        // substituição) só é registrado com o registro clínico do atendimento feito pelo próprio
        // examinador do exame. Lido com o exame travado; a nota é só de inclusão (monotônica). O
        // gatilho da 0110 repete a regra no banco.
        examinerRecordAt = await examinerNoteAtTx(tx, ctx.tenantId, exam.id);
        const recordProblem = examinerClinicalRecordProblem(
          examinerRecordAt,
          "signed_aso",
        );
        if (recordProblem) throw new ValidationError(recordProblem);
        // A prévia assinada é a mais recente do exame e ainda é a composição atual dos dados
        // (mesma regra do PCMSO): prévia antiga ou desatualizada não vira ASO oficial. A geração
        // de prévia lê o exame com FOR SHARE; aqui ele está com FOR UPDATE, então não há prévia
        // nova entre esta conferência e o registro.
        const [{ last }] = await tx
          .select({ last: max(docs.version) })
          .from(docs)
          .where(and(eq(docs.orgId, ctx.tenantId), eq(docs.healthExamId, exam.id)));
        if (
          preview.version !== last ||
          !examinerCheck.previewSha256 ||
          preview.contentSha256 !== examinerCheck.previewSha256
        )
          throw new ValidationError(ASO_SIGNED_PREVIEW_STALE_MESSAGE);
        const previewConclusion = (
          preview.content as { conclusion?: { result?: string } }
        ).conclusion?.result;
        if (previewConclusion !== input.conclusion)
          throw new ValidationError(
            "A conclusão informada não é a da prévia assinada. Gere uma nova prévia se a conclusão do exame mudou.",
          );
      }

      // NOB-110 (F2a/F2b): exame anulado não recebe ASO assinado (o gatilho da 0108 repete).
      if (exam.annulledAt) throw new ValidationError(ASO_EXAM_ANNULLED_MESSAGE);
      const existing = await signedOfExamTx(tx, ctx.tenantId, exam.id);
      const currents = signedCurrentRows(existing);
      if (currents.length > 1) throw new DuplicateError(SIGNED_CURRENT_AMBIGUOUS_MESSAGE);
      const current = currents[0] ?? null;
      if (current && input.replacesId !== current.id)
        throw new ValidationError(
          "O exame já tem ASO assinado vigente. Para corrigir, registre a substituição do documento vigente, com motivo.",
        );
      if (!current && input.replacesId)
        throw new ValidationError(
          "O documento a substituir não é o ASO vigente deste exame.",
        );
      // NOB-140: o S-2220 em RASCUNHO do ASO substituído deixa de valer junto com ele (mesma
      // transação). Evento fora de rascunho (pendente, enviado…) nunca é apagado: a geração do
      // substituto é que recusa, porque seria retificação.
      if (input.replacesId)
        await tx
          .delete(esocialEvents)
          .where(
            and(
              eq(esocialEvents.orgId, ctx.tenantId),
              eq(esocialEvents.eventType, "S-2220"),
              eq(esocialEvents.status, "draft"),
              eq(esocialEvents.referenceId, input.replacesId),
            ),
          );

      try {
        const [row] = await tx
          .insert(signed)
          .values({
            id: file.id,
            orgId: ctx.tenantId,
            companyId,
            healthExamId: exam.id,
            origin: input.origin,
            previewDocumentId: input.previewDocumentId ?? null,
            signatureMethod: input.signatureMethod,
            verificationReference: input.verificationReference,
            signerName: input.signerName,
            signerRegistration: signer.registration,
            signerUf: signer.uf,
            conclusion: input.conclusion,
            signedOn: input.signedOn,
            storagePath: file.storagePath,
            fileSha256: file.sha256,
            sizeBytes: file.sizeBytes,
            replacesId: input.replacesId ?? null,
            replaceReason: input.replaceReason,
            registeredBy: ctx.userId,
            docWorkerName: input.docWorkerName,
            docWorkerCpf: input.docWorkerCpf,
            docCompanyCnpj: input.docCompanyCnpj,
            docExamType: input.docExamType,
            docExamDate: input.docExamDate,
            docSpecificAptitudes: input.docSpecificAptitudes,
            clinicalReleaseRequired: clinical.length > 0,
            clinicalPendencies: clinical.length ? clinical : null,
          })
          .returning();
        return toSignedItem(row, [...existing, row], [], {
          reviewNeeded: false,
          resultPending: false,
          fingerprint: null,
          examinerRecordAt,
        });
      } catch (error) {
        signedAsoInsertRejected(error);
      }
    }),
  );
}

// ── Liberação clínica do ASO externo pelo coordenador (NOB-163, P4) ──────────

export type AsoExternalReleaseItem = Omit<
  AsoExternalRelease,
  "recordedAt" | "reviewedFingerprint"
> & {
  recordedAt: string;
  authorName: string | null;
  /** Liberação revogada por outra linha. */
  revokedById: string | null;
};

/**
 * Quem libera a pendência clínica do ASO externo: só o médico (CRM) com acesso clínico efetivo
 * (NOB-158) que é o coordenador do PCMSO em vigor hoje na empresa do exame. O examinador do exame,
 * outros médicos, psicólogo, owner e equipe não. Mesma regra da policy `aso_external_releases_insert`.
 */
const externalReleaseAuthorTx = (
  tx: TenantTransaction,
  ctx: TenantContext,
  companyId: string,
) => coordinatorInForceAuthorTx(tx, ctx, companyId, EXTERNAL_RELEASE_FORBIDDEN_MESSAGE);

/**
 * Tipo do ato do coordenador em vigor sobre o ASO externo (NOB-163, revisão 0101):
 * - signatário do documento (mesmo CRM/UF) → `examiner_attestation`: a avaliação dos resultados
 *   pelo próprio médico examinador, registrada pela conta dele (nunca automática);
 * - examinador do exame (por `medico_id`) sem ser o signatário → recusa (ninguém revisa a própria
 *   conclusão, e só o signatário atesta);
 * - outro médico → `coordinator_release`.
 * A policy de inclusão repete as regras.
 */
function externalReleaseKindFor(
  author: { medicoId: string; crm: string | null; registrationUf: string | null },
  exam: { doctorId: string | null },
  signer: { signerRegistration: string; signerUf: string } | null,
): ExternalReleaseKind {
  // Mesma normalização da policy (separadores fora; UF aparada, em maiúsculas).
  const number = (value: string | null) => (value ?? "").replace(/[-./\s]/g, "");
  const uf = (value: string | null) => (value ?? "").trim().toUpperCase();
  if (
    signer &&
    number(author.crm) !== "" &&
    number(author.crm) === number(signer.signerRegistration) &&
    uf(author.registrationUf) === uf(signer.signerUf)
  )
    return "examiner_attestation";
  if (exam.doctorId === author.medicoId)
    throw new ForbiddenError(EXTERNAL_RELEASE_SELF_MESSAGE);
  return "coordinator_release";
}

/**
 * A conta da sessão é o médico responsável pelo PCMSO em vigor hoje na empresa do exame? Só orienta
 * a UI (dispensa normativa e aceite de aproveitamento); o servidor e a RLS conferem de novo.
 */
export async function isCoordinatorInForce(
  ctx: TenantContext,
  examId: string,
): Promise<boolean> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    if (!exam.companyId) return false;
    try {
      await coordinatorInForceAuthorTx(tx, ctx, exam.companyId, REUSE_FORBIDDEN);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenError) return false;
      throw error;
    }
  });
}

/**
 * O que a conta da sessão pode registrar sobre a pendência clínica do ASO externo vigente deste
 * exame (só para a UI): `coordinator_release`, `examiner_attestation` (é o signatário) ou `null`.
 */
export async function canReleaseExternalAso(
  ctx: TenantContext,
  examId: string,
): Promise<ExternalReleaseKind | null> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    if (!exam.companyId) return null;
    try {
      const author = await externalReleaseAuthorTx(tx, ctx, exam.companyId);
      const current = signedCurrentRows(
        await signedOfExamTx(tx, ctx.tenantId, exam.id),
      ).find((row) => row.origin === "external_clinic");
      return externalReleaseKindFor(author, exam, current ?? null);
    } catch (error) {
      if (error instanceof ForbiddenError) return null;
      throw error;
    }
  });
}

function toReleaseItem(
  { reviewedFingerprint: _fingerprint, ...row }: ReleaseRow,
  all: ReleaseRow[],
): AsoExternalReleaseItem {
  // A impressão digital (hash de situação/interpretação dos complementares) não sai do servidor.
  return {
    ...row,
    recordedAt: row.recordedAt.toISOString(),
    revokedById: all.find((other) => other.revokesId === row.id)?.id ?? null,
  };
}

async function signedOfExamByIdTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
  signedId: string,
) {
  const [row] = await tx
    .select()
    .from(signed)
    .where(
      and(
        eq(signed.orgId, orgId),
        eq(signed.healthExamId, examId),
        eq(signed.id, signedId),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

/** Histórico de liberações e revogações de um ASO assinado do exame, do mais antigo ao mais recente. */
export async function listExternalReleases(
  ctx: TenantContext,
  examId: string,
  signedId: string,
): Promise<AsoExternalReleaseItem[]> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    await signedOfExamByIdTx(tx, ctx.tenantId, exam.id, signedId);
    const rows = (await releasesOfExamTx(tx, ctx.tenantId, exam.id)).filter(
      (r) => r.signedAsoId === signedId,
    );
    return rows.map((row) => toReleaseItem(row, rows));
  });
}

function releaseRejected(error: unknown): never {
  const cause = (
    error as { cause?: { code?: string; constraint_name?: string; message?: string } }
  ).cause;
  const code = cause?.code;
  if (code === "23514" && cause?.constraint_name === "aso_external_releases_conference")
    throw new ValidationError(`${EXTERNAL_RELEASE_STALE_MESSAGE}: ${cause.message}`);
  if (code === "23514" && cause?.constraint_name === "aso_external_releases_fingerprint")
    throw new ValidationError(EXTERNAL_RELEASE_STATE_CHANGED_MESSAGE, {
      reviewedFingerprint: EXTERNAL_RELEASE_STATE_CHANGED_MESSAGE,
    });
  if (code === "42501") throw new ForbiddenError(EXTERNAL_RELEASE_FORBIDDEN_MESSAGE);
  if (code === "23505")
    throw new ValidationError(
      "Esta liberação já foi revogada, ou já há liberação vigente para este ASO.",
    );
  if (code === "23514")
    throw new ValidationError("A revogação precisa apontar uma liberação deste ASO.");
  throw error;
}

/**
 * Liberação clínica do ASO externo com pendência (complementar alterado ou sem interpretação,
 * registrada ou derivada depois do registro) — ou, quando o coordenador em vigor é o signatário, a
 * avaliação dos resultados pelo próprio examinador. Só inclusão; o documento assinado NÃO é alterado
 * (signatário, conclusão e autoria continuam do examinador). Com o exame travado, confere de novo
 * os 6 campos do documento contra o exame atual (inclusive a conclusão): divergência recusa.
 */
export async function insertExternalRelease(
  ctx: TenantContext,
  examId: string,
  signedId: string,
  justification: string,
  /** A1: impressão digital do conjunto de complementares que o coordenador viu ao abrir a tela. */
  reviewedFingerprint: string,
): Promise<AsoExternalReleaseItem> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.aso_external_release.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
        const companyId = originCompany(exam);
        const author = await externalReleaseAuthorTx(tx, ctx, companyId);
        const target = await signedOfExamByIdTx(tx, ctx.tenantId, exam.id, signedId);
        const kind = externalReleaseKindFor(author, exam, target);
        if (target.origin !== "external_clinic" || target.docWorkerName === null)
          throw new ValidationError(
            "Este ASO não tem pendência clínica a liberar: só ASO de clínica externa conferido (6 campos) com complementar a revisar é liberado pelo coordenador.",
          );
        const { rows, items } = await signedItemsOfExamTx(tx, ctx, exam);
        if (rows.some((r) => r.replacesId === target.id))
          throw new ValidationError(
            "Este ASO foi substituído: só o ASO vigente do exame é liberado.",
          );
        const targetItem = items.find((i) => i.id === target.id);
        if (targetItem?.activeRelease)
          throw new ValidationError(
            "Já há liberação clínica vigente para este ASO. Revogue-a antes de registrar outra.",
          );
        // A1: o coordenador revisou o conjunto que a tela mostrou; com o exame travado, ele precisa
        // ser o de hoje (o gatilho confere de novo e o valor gravado é o do cliente).
        if (targetItem?.reviewFingerprint !== reviewedFingerprint)
          throw new ValidationError(EXTERNAL_RELEASE_STATE_CHANGED_MESSAGE, {
            reviewedFingerprint: EXTERNAL_RELEASE_STATE_CHANGED_MESSAGE,
          });
        // Releitura com o exame travado (P3/P4): exame clínico presencial, os 6 campos do documento
        // ainda conferem com o exame (inclusive a conclusão × aptidão: linha legada ou exame editado
        // depois do registro), nenhum complementar previsto faltando ou com resultado pendente, e
        // ainda há complementar a revisar. Fora disso não há o que liberar: corrija o exame ou
        // substitua o ASO.
        const modalityProblem = externalAsoModalityProblem(exam.clinicalExamModality);
        if (modalityProblem)
          throw new ValidationError(
            `${EXTERNAL_RELEASE_STALE_MESSAGE}: ${modalityProblem}`,
          );
        const drift = registrationDivergences(
          externalAsoDivergences(
            {
              workerName: target.docWorkerName,
              workerCpf: target.docWorkerCpf ?? "",
              companyCnpj: target.docCompanyCnpj ?? "",
              // Texto do documento (o gatilho já conferiu no registro); comparado como está.
              examType: (target.docExamType ?? "") as ExternalAsoDocFacts["examType"],
              examDate: target.docExamDate ?? "",
              signerName: target.signerName,
              signerRegistration: target.signerRegistration,
              signerUf: target.signerUf,
              conclusion: target.conclusion,
              specificAptitudes:
                (target.docSpecificAptitudes as ExternalAsoDocFacts["specificAptitudes"]) ??
                null,
            },
            await externalExamFactsTx(tx, ctx.tenantId, exam),
          ),
        );
        if (drift.length)
          throw new ValidationError(
            `${EXTERNAL_RELEASE_STALE_MESSAGE}: o documento não confere com o exame atual. ${drift
              .map(describeDivergence)
              .join(" ")} Corrija o exame ou substitua o ASO.`,
          );
        const state = await complementaryStateTx(tx, ctx, exam, companyId);
        if (state.pending.length)
          throw new ValidationError(
            `${EXTERNAL_RELEASE_STALE_MESSAGE}: complementar previsto ${state.pending
              .map(
                (p) =>
                  `${p.procedureCode} ${p.label} (${p.state === "missing" ? "não registrado" : "resultado pendente"})`,
              )
              .join(
                ", ",
              )}. O ASO fica pendente até o exame ser realizado, com resultado disponível.`,
          );
        // Nada a liberar (conferido, sem complementar a revisar): mensagem clara em vez do 403 da RLS
        // (que só aceita liberação com pendência registrada ou derivada hoje).
        if (!target.clinicalReleaseRequired && !state.altered.length)
          throw new ValidationError(EXTERNAL_RELEASE_NOTHING_TO_RELEASE_MESSAGE);
        // A1: liberação anterior que não cobre mais o conjunto de hoje (por exemplo, o alterado
        // passou a normal depois dela) pode ser renovada pelo coordenador, que revisa o estado atual.
        if (!state.altered.length && !targetItem?.supersededRelease)
          throw new ValidationError(
            `${EXTERNAL_RELEASE_STALE_MESSAGE}: não há complementar com resultado alterado ou sem interpretação neste exame. Pendência registrada antes da revisão clínica (por exemplo, conclusão diferente da aptidão) não é liberável: corrija o exame e substitua o ASO.`,
          );
        try {
          // A1: a liberação superada (revisou outro conjunto de complementares) é revogada na mesma
          // transação, pelo mesmo coordenador: fica no histórico e o banco mantém uma só vigente.
          const superseded = targetItem?.supersededRelease;
          if (superseded)
            await tx.insert(releases).values({
              orgId: ctx.tenantId,
              companyId,
              healthExamId: exam.id,
              signedAsoId: target.id,
              action: "revoked",
              kind: superseded.kind,
              justification: EXTERNAL_RELEASE_SUPERSEDED_REVOCATION,
              revokesId: superseded.id,
              releasedByMedicoId: author.medicoId,
              recordedBy: ctx.userId,
            });
          const [row] = await tx
            .insert(releases)
            .values({
              orgId: ctx.tenantId,
              companyId,
              healthExamId: exam.id,
              signedAsoId: target.id,
              action: "released",
              kind,
              justification,
              releasedByMedicoId: author.medicoId,
              recordedBy: ctx.userId,
              reviewedFingerprint,
            })
            .returning();
          return toReleaseItem({ ...row, authorName: null }, []);
        } catch (error) {
          releaseRejected(error);
        }
      }),
  );
}

/** Revoga a liberação vigente: nova linha `revoked` com justificativa; o ASO volta a ficar pendente. */
export async function revokeExternalRelease(
  ctx: TenantContext,
  examId: string,
  signedId: string,
  releaseId: string,
  justification: string,
): Promise<AsoExternalReleaseItem> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.aso_external_release.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
        const companyId = originCompany(exam);
        const author = await externalReleaseAuthorTx(tx, ctx, companyId);
        const target = await signedOfExamByIdTx(tx, ctx.tenantId, exam.id, signedId);
        const [release] = await tx
          .select()
          .from(releases)
          .where(
            and(
              eq(releases.orgId, ctx.tenantId),
              eq(releases.signedAsoId, target.id),
              eq(releases.id, releaseId),
            ),
          )
          .limit(1);
        if (!release) throw new NotFoundError();
        if (release.action !== "released")
          throw new ValidationError("Só uma liberação pode ser revogada.");
        try {
          const [row] = await tx
            .insert(releases)
            .values({
              orgId: ctx.tenantId,
              companyId,
              healthExamId: exam.id,
              signedAsoId: target.id,
              action: "revoked",
              kind: release.kind,
              justification,
              revokesId: release.id,
              releasedByMedicoId: author.medicoId,
              recordedBy: ctx.userId,
            })
            .returning();
          return toReleaseItem({ ...row, authorName: null }, []);
        } catch (error) {
          releaseRejected(error);
        }
      }),
  );
}

// ── Entrega do ASO ao trabalhador (NOB-165) ──────────────────────────────────

/** Registro de entrega sem o caminho do comprovante (que nunca sai do servidor). */
export type AsoDeliveryItem = Omit<
  AsoDelivery,
  "evidencePath" | "occurredAt" | "recordedAt"
> & {
  occurredAt: string;
  recordedAt: string;
  hasEvidence: boolean;
  /**
   * Só na resposta do registro de um pedido de via física (auditoria C-04): o pedido foi
   * registrado, mas o ASO vigente ainda não pode ser entregue — a orientação diz o que resolver.
   */
  pendingNotice?: string;
};

function toDeliveryItem(row: AsoDelivery): AsoDeliveryItem {
  const { evidencePath, ...rest } = row;
  return {
    ...rest,
    occurredAt: row.occurredAt.toISOString(),
    recordedAt: row.recordedAt.toISOString(),
    hasEvidence: evidencePath !== null,
  };
}

/** Eventos de entrega do exame (todas as versões do ASO assinado), do mais antigo ao mais recente. */
export async function listAsoDeliveries(
  ctx: TenantContext,
  examId: string,
): Promise<{ deliveries: AsoDeliveryItem[]; signed: AsoSignedItem[] }> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    const rows = await tx
      .select()
      .from(deliveries)
      .where(
        and(eq(deliveries.orgId, ctx.tenantId), eq(deliveries.healthExamId, exam.id)),
      )
      .orderBy(asc(deliveries.recordedAt));
    const { items } = await signedItemsOfExamTx(tx, ctx, exam);
    return { deliveries: rows.map(toDeliveryItem), signed: items };
  });
}

/** Registro para baixar o comprovante (o caminho sai do registro do tenant). */
export async function getAsoDelivery(
  ctx: TenantContext,
  id: string,
): Promise<AsoDelivery> {
  return actorTx(ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.orgId, ctx.tenantId), eq(deliveries.id, id)))
      .limit(1);
    if (!row) throw new NotFoundError();
    await assertCompanyModuleTx(tx, ctx.tenantId, row.companyId, "medicine");
    return row;
  });
}

export type AsoDeliveryEvidenceFile = {
  path: string;
  sha256: string;
  sizeBytes: number;
  contentType: AsoDeliveryEvidenceType;
  kind: AsoDeliveryEvidenceKindValue;
};

function deliveryRejected(error: unknown): never {
  const code = (error as { cause?: { code?: string } }).cause?.code;
  if (code === "42501")
    throw new ForbiddenError(
      "Registro recusado pelo banco: só a equipe do escritório registra a entrega, para o ASO assinado vigente, efetivo e ainda conferindo com o exame.",
    );
  if (code === "23505") throw new ValidationError("Este registro já foi corrigido.");
  throw error;
}

/**
 * Registra uma entrega ou um pedido de via física para o ASO assinado **vigente** do exame (nunca a
 * prévia): o documento e o hash são lidos do banco, não do cliente. A RLS confere de novo.
 */
export async function insertAsoDelivery(
  ctx: TenantContext,
  examId: string,
  id: string,
  input: AsoDeliveryInput,
  evidence: AsoDeliveryEvidenceFile | null,
  checkOccurredAt: (signedOn: string) => string | null,
): Promise<AsoDeliveryItem> {
  return auditedTenantWrite(ctx.tenantId, "medicine.aso_delivery.register_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const companyId = originCompany(exam);
      const current = await deliverableCurrentTx(tx, ctx, exam, input.kind);
      const problem = checkOccurredAt(current.signedOn);
      if (problem) throw new ValidationError(problem);
      try {
        const [row] = await tx
          .insert(deliveries)
          .values({
            id,
            orgId: ctx.tenantId,
            companyId,
            healthExamId: exam.id,
            employeeId: exam.employeeId,
            signedDocumentId: current.id,
            documentSha256: current.fileSha256,
            kind: input.kind,
            method: input.kind === "made_available" ? input.method! : null,
            channelDescription: input.channelDescription,
            occurredAt: input.occurredAt,
            evidenceReference: input.evidenceReference,
            evidenceKind: evidence?.kind ?? null,
            evidencePath: evidence?.path ?? null,
            evidenceSha256: evidence?.sha256 ?? null,
            evidenceSizeBytes: evidence?.sizeBytes ?? null,
            evidenceContentType: evidence?.contentType ?? null,
            recordedBy: ctx.userId,
          })
          .returning();
        // NOB-110 (auditoria C-04): o pedido fica registrado; se o ASO ainda não pode ser entregue,
        // a resposta orienta a resolver a pendência sem declarar o documento válido.
        const handOverProblem =
          input.kind === "physical_copy_requested"
            ? await handOverProblemTx(tx, ctx, exam, current)
            : null;
        return {
          ...toDeliveryItem(row),
          ...(handOverProblem
            ? { pendingNotice: physicalCopyPendingNotice(handOverProblem) }
            : {}),
        };
      } catch (error) {
        deliveryRejected(error);
      }
    }),
  );
}

/**
 * ASO assinado vigente que pode receber o registro (`kind`), na transação de quem chama — a mesma
 * conferência antes do upload do comprovante (`assertAsoDeliverable`) e, com o exame travado, na
 * gravação:
 * - um só vigente; sem ASO assinado não há entrega nem pedido (a prévia não é ASO);
 * - DISPONIBILIZAR (`made_available`) exige ASO efetivo e ainda correspondente aos fatos do exame
 *   (`handOverProblemTx`);
 * - NOB-110 (auditoria C-04): o PEDIDO de via física (`physical_copy_requested`) é SEMPRE
 *   registrado, mesmo com pendência ou divergência — é a manifestação do trabalhador (NR-7
 *   7.5.19), não um ato clínico nem a entrega. Registrar o pedido não torna o ASO válido.
 */
async function deliverableCurrentTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: Awaited<ReturnType<typeof findExam>>,
  kind: AsoDeliveryInput["kind"],
): Promise<AsoSignedDocument> {
  const current = await currentSignedForDeliveryTx(tx, ctx, exam);
  if (kind !== "made_available") return current;
  const problem = await handOverProblemTx(tx, ctx, exam, current);
  if (problem) throw new ValidationError(problem);
  return current;
}

async function currentSignedForDeliveryTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: Awaited<ReturnType<typeof findExam>>,
): Promise<AsoSignedDocument> {
  const signedRows = await signedOfExamTx(tx, ctx.tenantId, exam.id);
  const currents = signedCurrentRows(signedRows);
  if (currents.length > 1) throw new DuplicateError(SIGNED_CURRENT_AMBIGUOUS_MESSAGE);
  const current = currents[0];
  if (!current)
    throw new ValidationError(
      "O exame não tem ASO assinado registrado. A prévia não é ASO e não pode ser entregue.",
    );
  return current;
}

/**
 * Por que o ASO vigente não pode ser DISPONIBILIZADO agora (`null` = pode):
 * - não efetivo (fluxo B: resultado pendente registrado, liberação aguardada, revisão clínica);
 * - NOB-110 (auditoria C-02): resultado pendente registrado depois do ASO do fluxo A;
 * - NOB-110 (A3, decisão de produto): não corresponde mais aos fatos INTRÍNSECOS do exame
 *   (`deliveryOutdatedTx`). Riscos do PGR, GES/função atuais, dados da empresa e itens do plano não
 *   impedem (ficam como aviso, MED-11).
 */
async function handOverProblemTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: Awaited<ReturnType<typeof findExam>>,
  current: AsoSignedDocument,
): Promise<string | null> {
  const { items } = await signedItemsWithExamStateTx(tx, ctx, exam);
  const item = items.find((i) => i.id === current.id);
  if (!item?.effective) return externalNotEffectiveDeliveryMessage(item?.externalStatus);
  if (current.origin === "examiner" && item.resultPending)
    return ASO_RESULT_PENDING_DELIVERY_MESSAGE;
  if (await deliveryOutdatedTx(tx, ctx.tenantId, exam, current, item))
    return ASO_OUTDATED_DELIVERY_MESSAGE;
  return null;
}

/**
 * NOB-110 (A3): o ASO vigente não corresponde mais aos fatos intrínsecos do exame?
 * - fluxo A: impressão digital gravada no registro (`exam_fingerprint`) × a de hoje
 *   (`aso_exam_intrinsic_fingerprint`, a mesma da policy de entrega);
 * - fluxo B conferido: os 6 campos, o nome normalizado e as aptidões específicas (refeitos na
 *   transação) e o exame clínico presencial — a liberação clínica (A1) já entrou em `effective`;
 * - fluxo B legado (sem os campos do documento): conclusão × apto/inapto registrado.
 */
async function deliveryOutdatedTx(
  tx: TenantTransaction,
  orgId: string,
  exam: Awaited<ReturnType<typeof findExam>>,
  current: AsoSignedDocument,
  item: AsoSignedItem,
): Promise<boolean> {
  if (current.origin === "examiner") {
    // C-10: ASO v1 (sem versão) não cobria dispensas; dispensa ou revogação depois do registro.
    if (
      current.examFingerprintVersion === null &&
      (await waiverChangedAfterTx(tx, orgId, exam.id, current.registeredAt))
    )
      return true;
    return (
      current.examFingerprint !== null &&
      current.examFingerprint !==
        (await intrinsicFingerprintTx(tx, orgId, exam.id, current.examFingerprintVersion))
    );
  }
  if (current.docWorkerName !== null)
    return (
      item.outdated === true ||
      externalAsoModalityProblem(exam.clinicalExamModality) !== null
    );
  return (
    (exam.aptitude === "fit" || exam.aptitude === "unfit") &&
    exam.aptitude !== current.conclusion
  );
}

/**
 * NOB-110 (auditoria C-02): o exame tem complementar com resultado PENDENTE registrado — no próprio
 * exame (previsto ou não) ou no aproveitado com aceite vigente? A mesma função do banco que o
 * gatilho do registro e a policy de entrega usam (`aso_exam_has_pending_result`, 0101).
 */
async function registeredPendingTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
): Promise<boolean> {
  const [row] = (await tx.execute(
    sql`select public.aso_exam_has_pending_result(${orgId}, ${examId}::uuid) as pending`,
  )) as unknown as { pending: boolean }[];
  return row?.pending === true;
}

/**
 * NOB-110 (auditoria C-10): no ASO do fluxo A com impressão v1 (sem versão), que não cobria
 * dispensas, houve dispensa ou revogação registrada depois do registro do ASO? A mesma condição da
 * policy de entrega. O documento e a impressão histórica não mudam.
 */
async function waiverChangedAfterTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
  registeredAt: Date,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: waivers.id })
    .from(waivers)
    .where(
      and(
        eq(waivers.orgId, orgId),
        eq(waivers.healthExamId, examId),
        gt(waivers.recordedAt, registeredAt),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Impressão digital dos fatos intrínsecos do exame (A3, 0106) pela regra da VERSÃO gravada no ASO
 * (auditoria M-02, 0107): NULL = v1, 2 = v2 — a mesma função da policy de entrega. Impressões
 * históricas nunca são recalculadas.
 */
async function intrinsicFingerprintTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
  version: number | null,
): Promise<string | null> {
  const [row] = (await tx.execute(
    sql`select public.aso_exam_intrinsic_fingerprint_at(${orgId}, ${examId}::uuid, ${version}::smallint) as fingerprint`,
  )) as unknown as { fingerprint: string | null }[];
  return row?.fingerprint ?? null;
}

/**
 * Conferência antes do upload do comprovante (sem arquivo órfão): a mesma de `insertAsoDelivery`,
 * sem travar o exame (a gravação confere de novo, travada).
 */
export async function assertAsoDeliverable(
  ctx: TenantContext,
  examId: string,
  kind: AsoDeliveryInput["kind"],
): Promise<void> {
  await actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    await deliverableCurrentTx(tx, ctx, exam, kind);
  });
}

/** Corrige um registro anterior (entrega ou pedido) com motivo; o original é preservado. */
export async function voidAsoDelivery(
  ctx: TenantContext,
  examId: string,
  deliveryId: string,
  reason: string,
  newId: string,
): Promise<AsoDeliveryItem> {
  return auditedTenantWrite(ctx.tenantId, "medicine.aso_delivery.void_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const [target] = await tx
        .select()
        .from(deliveries)
        .where(
          and(
            eq(deliveries.orgId, ctx.tenantId),
            eq(deliveries.healthExamId, exam.id),
            eq(deliveries.id, deliveryId),
          ),
        )
        .limit(1);
      if (!target) throw new NotFoundError();
      if (target.kind === "voided")
        throw new ValidationError(
          "Uma correção não é corrigida: registre a entrega de novo.",
        );
      try {
        const [row] = await tx
          .insert(deliveries)
          .values({
            id: newId,
            orgId: ctx.tenantId,
            companyId: target.companyId,
            healthExamId: exam.id,
            employeeId: target.employeeId,
            signedDocumentId: target.signedDocumentId,
            documentSha256: target.documentSha256,
            kind: "voided",
            occurredAt: new Date(),
            voidsId: target.id,
            voidReason: reason,
            recordedBy: ctx.userId,
          })
          .returning();
        return toDeliveryItem(row);
      } catch (error) {
        deliveryRejected(error);
      }
    }),
  );
}

/**
 * Conferência humana do comprovante (NOB-167): ato separado do upload, registrado pelo usuário da
 * sessão, ligado ao comprovante exato (id, hash e tipo copiados do registro conferido, nunca do
 * cliente). Recusa comprovante inexistente, sem arquivo, corrigido ou já conferido; o banco confere
 * de novo (FK composta, trigger de comprovante corrigido, policy de documento vigente).
 */
export async function insertAsoEvidenceReview(
  ctx: TenantContext,
  examId: string,
  deliveryId: string,
  input: AsoEvidenceReviewInput,
  newId: string,
): Promise<AsoDeliveryItem> {
  return auditedTenantWrite(ctx.tenantId, "medicine.aso_delivery.review_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const [target] = await tx
        .select()
        .from(deliveries)
        .where(
          and(
            eq(deliveries.orgId, ctx.tenantId),
            eq(deliveries.healthExamId, exam.id),
            eq(deliveries.id, deliveryId),
          ),
        )
        .limit(1);
      if (!target) throw new NotFoundError();
      if (
        target.kind !== "made_available" ||
        !target.evidencePath ||
        !target.evidenceSha256 ||
        !target.evidenceKind
      )
        throw new ValidationError(
          "Só um comprovante anexado a uma entrega pode ser conferido.",
        );
      if (
        input.method === "signature_witnessed" &&
        target.evidenceKind !== "signed_receipt"
      )
        throw new ValidationError(
          "Assinatura presenciada só vale para recibo assinado pelo trabalhador.",
        );
      const [voided] = await tx
        .select({ id: deliveries.id })
        .from(deliveries)
        .where(
          and(
            eq(deliveries.orgId, ctx.tenantId),
            eq(deliveries.healthExamId, exam.id),
            eq(deliveries.voidsId, target.id),
          ),
        )
        .limit(1);
      if (voided)
        throw new ValidationError("Comprovante corrigido não pode ser conferido.");
      try {
        const [row] = await tx
          .insert(deliveries)
          .values({
            id: newId,
            orgId: ctx.tenantId,
            companyId: target.companyId,
            healthExamId: exam.id,
            employeeId: target.employeeId,
            signedDocumentId: target.signedDocumentId,
            documentSha256: target.documentSha256,
            kind: "evidence_reviewed",
            occurredAt: new Date(),
            reviewsId: target.id,
            reviewedEvidenceSha256: target.evidenceSha256,
            reviewedEvidenceKind: target.evidenceKind,
            reviewMethod: input.method,
            reviewResult: input.result,
            reviewReference: input.reference,
            recordedBy: ctx.userId,
          })
          .returning();
        return toDeliveryItem(row);
      } catch (error) {
        const code = (error as { cause?: { code?: string } }).cause?.code;
        if (code === "23505")
          throw new ValidationError("Este comprovante já foi conferido.");
        if (code === "42501")
          throw new ForbiddenError(
            "Conferência recusada pelo banco: só a equipe do escritório confere, para comprovante válido do ASO assinado vigente.",
          );
        throw error;
      }
    }),
  );
}
