import "server-only";

import { and, asc, desc, eq, isNull, max, ne, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  pendingPlannedComplementary,
  plannedComplementaryStatus,
  plannedProceduresForEmployee,
  type AsoActiveWaiver,
  type ExamProcedureValues,
  type ProcedureResultStatus,
  type ProcedureWaiverValues,
} from "@/shared/domains/medicine/aso";
import {
  ASO_SIGNED_PREVIEW_STALE_MESSAGE,
  type AsoSignedInput,
  type AsoSignedItem,
  signedCurrentRows,
  SIGNED_CURRENT_AMBIGUOUS_MESSAGE,
} from "@/shared/domains/medicine/aso-signed";
import {
  activeExternalRelease,
  clinicalDivergences,
  externalAsoDivergences,
  externalAsoRefusalMessage,
  externalConferenceEffective,
  externalConferenceStatus,
  externalAsoModalityProblem,
  EXTERNAL_ASO_NOT_EFFECTIVE_DELIVERY_MESSAGE,
  EXTERNAL_RELEASE_FORBIDDEN_MESSAGE,
  EXTERNAL_RELEASE_SELF_MESSAGE,
  maskCpf,
  registrationDivergences,
  type ExternalAsoDivergence,
  type ExternalAsoExamFacts,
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
import { NotFoundError } from "@/shared/errors/not-found-error";
import { signedAsoInsertRejected } from "./aso-signed-errors";
import { ValidationError } from "@/shared/errors/validation-error";

import { withOrg, type TenantTransaction } from "../with-org";
import {
  asoDocuments as docs,
  asoExaminerConclusions as conclusions,
  asoProcedureWaivers as waivers,
  asoSignedDocuments as signed,
  asoDeliveries as deliveries,
  asoExternalReleases as releases,
  type AsoDelivery,
  type AsoExternalRelease,
  type AsoDocument,
  type AsoExaminerConclusion,
  type AsoProcedureWaiver,
  type AsoSignedDocument,
} from "../schema/aso-documents";
import { companies } from "../schema/companies";
import { employees } from "../schema/employees";
import { ges } from "../schema/ges";
import {
  healthExamProcedures as procedures,
  healthExams,
  type HealthExamProcedure,
} from "../schema/health-exams";
import { jobRoles } from "../schema/job-roles";
import { medicos, type Medico } from "../schema/medicos";
import { assignmentInForceTodayTx } from "./pcmso-coordinator-in-force";
import { approvedPlanItemsTx } from "./medical-exam-plans";
import { assertCompanyModuleTx } from "./company-modules";
import { auditedTenantWrite } from "./audited-write";
import { actorClinicalMedicoIdsTx } from "./clinical-actor";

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
    })
    .from(healthExams)
    .where(and(eq(healthExams.orgId, orgId), eq(healthExams.id, examId)))
    .limit(1)
    .for(lock ? "update" : "share");
  if (!exam) throw new NotFoundError();
  if (exam.companyId) await assertCompanyModuleTx(tx, orgId, exam.companyId, "medicine");
  return exam;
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
  };
  company: { razaoSocial: string; cnpj: string | null; logoPath: string | null };
  examiner: Medico | null;
  procedures: HealthExamProcedure[];
  /** Complementares de outros exames do mesmo trabalhador na mesma empresa do exame (MED-07). */
  priorProcedures: {
    procedureCode: string;
    otherDescription: string | null;
    performedAt: string;
    resultStatus: ProcedureResultStatus;
    companyId: string;
    /** Exame anterior onde o complementar foi registrado (onde se corrige o resultado). */
    healthExamId: string;
    examPerformedAt: string;
  }[];
  /** Dispensas fundamentadas vigentes (não revogadas) do exame. */
  waivers: AsoActiveWaiver[];
  /** Confirmação vigente: a mais recente do examinador atual sobre o registro atual do exame. */
  examinerConclusion: AsoExaminerConclusion | null;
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
  const [employee] = await tx
    .select({
      fullName: employees.fullName,
      cpf: employees.cpf,
      companyId: employees.companyId,
      gesId: employees.gesId,
      gesName: ges.name,
      jobRole: jobRoles.title,
      jobRoleId: jobRoles.id,
    })
    .from(employees)
    .leftJoin(ges, and(eq(ges.id, employees.gesId), eq(ges.orgId, employees.orgId)))
    .leftJoin(
      jobRoles,
      and(eq(jobRoles.id, employees.jobRoleId), eq(jobRoles.orgId, employees.orgId)),
    )
    .where(and(eq(employees.orgId, ctx.tenantId), eq(employees.id, exam.employeeId)))
    .limit(1);
  if (!employee) throw new NotFoundError();
  const [company] = await tx
    .select({
      razaoSocial: companies.razaoSocial,
      cnpj: companies.cnpj,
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
  // Aproveitamento (NR-7 7.5.17): só complementares de outros exames do mesmo trabalhador feitos
  // na MESMA empresa do exame (MED-07); exame sem origem comprovada não aproveita nada.
  const priorRows = exam.companyId
    ? await tx
        .select({
          procedureCode: procedures.procedureCode,
          otherDescription: procedures.otherDescription,
          performedAt: procedures.performedAt,
          resultStatus: procedures.resultStatus,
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
          ),
        )
    : [];
  const activeWaivers = await activeWaiversTx(tx, ctx.tenantId, exam);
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
    examinerConclusion: conclusion ?? null,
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
    authorBasis: row.authorBasis,
    recordedAt: row.recordedAt.toISOString(),
  }));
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

/** Registra um exame complementar realizado; a empresa vem do exame, nunca do cliente. */
export async function addExamProcedure(
  ctx: TenantContext,
  examId: string,
  input: ExamProcedureValues,
): Promise<HealthExamProcedure> {
  return auditedTenantWrite(ctx.tenantId, "medicine.exam_procedures.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId);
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
          createdBy: ctx.userId,
        })
        .returning();
      return row;
    }),
  );
}

/**
 * Atualiza só a situação do resultado do complementar (pendente → disponível ou o inverso). A
 * coluna é a única com UPDATE para o `app_runtime`; o resultado clínico nunca é gravado aqui.
 */
export async function setExamProcedureResultStatus(
  ctx: TenantContext,
  examId: string,
  procedureId: string,
  resultStatus: ProcedureResultStatus,
): Promise<HealthExamProcedure | null> {
  return auditedTenantWrite(ctx.tenantId, "medicine.exam_procedures.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId);
      const [row] = await tx
        .update(procedures)
        .set({ resultStatus })
        .where(
          and(
            eq(procedures.orgId, ctx.tenantId),
            eq(procedures.healthExamId, exam.id),
            eq(procedures.id, procedureId),
          ),
        )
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
      const exam = await findExam(tx, ctx.tenantId, examId);
      const rows = await tx
        .delete(procedures)
        .where(
          and(
            eq(procedures.orgId, ctx.tenantId),
            eq(procedures.healthExamId, exam.id),
            eq(procedures.id, procedureId),
          ),
        )
        .returning({ id: procedures.id });
      return rows.length > 0;
    }),
  );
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
          .returning(summary);
        return created;
      }),
  );
}

/**
 * Exame com prévia, ASO assinado arquivado ou dispensa médica de complementar (NOB-110, ato
 * clínico)? Bloqueia a exclusão do exame e do funcionário: o histórico é preservado (MED-11,
 * MED-18).
 */
export async function hasAsoDocumentsTx(
  tx: TenantTransaction,
  orgId: string,
  filter: { examId: string } | { employeeId: string },
): Promise<boolean> {
  for (const table of [docs, signed, waivers]) {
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
  return false;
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
        // NOB-110: com complementar previsto pendente ou exame clínico não presencial, o ASO
        // está pendente e não há conclusão a confirmar.
        if (prerequisiteProblem) throw new ValidationError(prerequisiteProblem);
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
          .returning();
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
  "Só o médico examinador deste exame ou o médico responsável pelo PCMSO em vigor, pela conta vinculada e com identidade verificada, dispensa um exame previsto. Papel no escritório não substitui.";

/**
 * Quem pode dispensar (ou revogar a dispensa) no exame: médico (CRM) com acesso clínico efetivo
 * (NOB-158), examinador do exame ou coordenador com designação em vigor hoje na empresa do exame.
 * Mesma regra da policy `aso_procedure_waivers_insert`.
 */
async function waiverAuthorTx(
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
  throw new ForbiddenError(WAIVER_FORBIDDEN);
}

function waiverRejected(error: unknown): never {
  const code = (error as { cause?: { code?: string } }).cause?.code;
  if (code === "42501") throw new ForbiddenError(WAIVER_FORBIDDEN);
  if (code === "23505") throw new ValidationError("Esta dispensa já foi revogada.");
  throw error;
}

/**
 * Registra a dispensa fundamentada de um complementar previsto (`isPlanned` conferido pelo núcleo
 * contra o plano aprovado). Uma dispensa vigente por procedimento; a RLS confere o autor de novo.
 */
export async function insertProcedureWaiver(
  ctx: TenantContext,
  examId: string,
  input: ProcedureWaiverValues,
  isPlanned: boolean,
): Promise<AsoProcedureWaiver> {
  return auditedTenantWrite(ctx.tenantId, "medicine.aso_waivers.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const companyId = originCompany(exam);
      const author = await waiverAuthorTx(tx, ctx, exam);
      if (!isPlanned)
        throw new ValidationError(
          "Só um exame previsto no plano aprovado para o grupo e a função do trabalhador pode ser dispensado.",
        );
      const otherDescription = input.otherDescription ?? null;
      const active = await activeWaiversTx(tx, ctx.tenantId, exam);
      if (
        active.some(
          (w) =>
            w.procedureCode === input.code &&
            (w.otherDescription ?? "").trim().toLocaleLowerCase("pt-BR") ===
              (otherDescription ?? "").trim().toLocaleLowerCase("pt-BR"),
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
            justification: input.justification,
            authorMedicoId: author.medicoId,
            authorBasis: author.basis,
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
      const author = await waiverAuthorTx(tx, ctx, exam);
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
        waiverRejected(error);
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
): AsoSignedItem {
  const active = activeExternalRelease(
    releaseRows.filter((r) => r.signedAsoId === row.id),
  );
  const externalStatus = externalConferenceStatus(row, active !== null);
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
    replacedById: all.find((other) => other.replacesId === row.id)?.id ?? null,
    docFacts:
      row.docWorkerName !== null
        ? {
            workerName: row.docWorkerName,
            workerCpfMasked: maskCpf(row.docWorkerCpf),
            companyCnpj: row.docCompanyCnpj ?? "",
            examType: row.docExamType ?? "",
            examDate: row.docExamDate ?? "",
          }
        : null,
    clinicalPendencies: (row.clinicalPendencies as ExternalAsoDivergence[] | null) ?? [],
    externalStatus,
    effective: externalConferenceEffective(externalStatus),
    activeRelease: active
      ? {
          id: active.id,
          releasedByMedicoId: active.releasedByMedicoId,
          releasedByName: active.authorName,
          justification: active.justification,
          recordedAt: active.recordedAt.toISOString(),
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

async function signedItemsOfExamTx(tx: TenantTransaction, orgId: string, examId: string) {
  const rows = await signedOfExamTx(tx, orgId, examId);
  const releaseRows = await releasesOfExamTx(tx, orgId, examId);
  return { rows, items: rows.map((row) => toSignedItem(row, rows, releaseRows)) };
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
        .select({ cnpj: companies.cnpj })
        .from(companies)
        .where(and(eq(companies.orgId, orgId), eq(companies.id, exam.companyId)))
        .limit(1)
    : [];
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
    companyCnpj: company?.cnpj ?? null,
    examType: exam.examType,
    performedAt: exam.performedAt,
    aptitude: exam.aptitude,
    examiner: examiner ?? null,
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
    return (await signedItemsOfExamTx(tx, ctx.tenantId, exam.id)).items;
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
 * Complementares previstos não atendidos (NOB-110: plano aprovado, aproveitamento na mesma empresa
 * e dispensa vigente), lidos na transação de quem chama — no registro do ASO externo, com o exame
 * travado. Mesma conta de `plannedComplementaryStatus` usada na conferência.
 */
async function pendingComplementaryTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: Awaited<ReturnType<typeof findExam>>,
  companyId: string,
) {
  const data = await examFactsTx(tx, ctx, exam);
  const planItems = await approvedPlanItemsTx(tx, ctx.tenantId, companyId);
  return pendingPlannedComplementary(
    plannedComplementaryStatus({
      exam: {
        examType: exam.examType,
        performedAt: exam.performedAt,
        aptitude: exam.aptitude,
        companyId: exam.companyId,
        clinicalExamModality: exam.clinicalExamModality ?? null,
      },
      procedures: data.procedures.map((p) => ({
        procedureCode: p.procedureCode,
        otherDescription: p.otherDescription,
        performedAt: p.performedAt,
        resultStatus: p.resultStatus,
      })),
      priorProcedures: data.priorProcedures,
      waivers: data.waivers,
      plannedProcedures: plannedProceduresForEmployee(planItems, data.employee),
    }),
  );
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
 *   mesmo exame, a mais recente, com o SHA-256 da composição atual (`currentPreviewSha256`,
 *   calculado pelo núcleo; `null` = conferência com bloqueio) e conclusão igual à da prévia;
 * - fluxo B: equipe do escritório (o portão do escritório já barrou cliente);
 * - um ASO vigente por exame: com vigente, o novo precisa substituí-lo, com motivo.
 */
export async function insertSignedAso(
  ctx: TenantContext,
  examId: string,
  input: AsoSignedInput,
  file: SignedAsoFile,
  checkSignedOn: (performedAt: string) => string | null,
  currentPreviewSha256: string | null,
  /** Fluxo A: pré-requisitos clínicos pendentes (NOB-110), conferidos depois da autorização. */
  prerequisiteProblem: string | null = null,
): Promise<AsoSignedItem> {
  return auditedTenantWrite(ctx.tenantId, "medicine.aso_signed.register_rejected", () =>
    actorTx(ctx, async (tx) => {
      const exam = await findExam(tx, ctx.tenantId, examId, { lock: true });
      const companyId = originCompany(exam);
      const dateProblem = checkSignedOn(exam.performedAt);
      if (dateProblem) throw new ValidationError(dateProblem);

      // Fluxo B: o signatário como consta no documento da clínica externa.
      let signer = { registration: input.signerRegistration, uf: input.signerUf };
      // Fluxo B (NOB-163, P4): conferência de 6 campos com o exame travado. Divergência de cadastro
      // recusa o registro; pendência clínica é aceita, mas o ASO só é efetivo após a liberação.
      let clinical: ExternalAsoDivergence[] = [];
      if (input.origin === "external_clinic") {
        // Exame clínico remoto: recusado, não liberável; sem modalidade: informar antes.
        const modalityProblem = externalAsoModalityProblem(exam.clinicalExamModality);
        if (modalityProblem) throw new ValidationError(modalityProblem);
        // Fonte da verdade: releitura com o exame travado (FOR UPDATE) — complementares previstos
        // (plano aprovado, aproveitamento e dispensa vigente), aptidão e modalidade. A leitura do
        // núcleo antes do upload é só falha antecipada.
        const facts = {
          ...(await externalExamFactsTx(tx, ctx.tenantId, exam)),
          pendingComplementary: await pendingComplementaryTx(tx, ctx, exam, companyId),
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
        // NOB-110: o ASO está pendente (complementar previsto ou exame clínico não presencial).
        if (prerequisiteProblem) throw new ValidationError(prerequisiteProblem);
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
          !currentPreviewSha256 ||
          preview.contentSha256 !== currentPreviewSha256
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
            clinicalReleaseRequired: clinical.length > 0,
            clinicalPendencies: clinical.length ? clinical : null,
          })
          .returning();
        return toSignedItem(row, [...existing, row]);
      } catch (error) {
        signedAsoInsertRejected(error);
      }
    }),
  );
}

// ── Liberação clínica do ASO externo pelo coordenador (NOB-163, P4) ──────────

export type AsoExternalReleaseItem = Omit<AsoExternalRelease, "recordedAt"> & {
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
async function externalReleaseAuthorTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  companyId: string,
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
  throw new ForbiddenError(EXTERNAL_RELEASE_FORBIDDEN_MESSAGE);
}

/**
 * Autoliberação (NOB-163): o coordenador não libera a conclusão de um exame em que ele é o
 * examinador (por `medico_id`), nem um ASO externo assinado com o CRM/UF dele — ninguém revisa a
 * própria conclusão. A policy de inclusão repete as duas regras.
 */
function assertNotSelfRelease(
  author: { medicoId: string; crm: string | null; registrationUf: string | null },
  exam: { doctorId: string | null },
  signer: { signerRegistration: string; signerUf: string } | null,
) {
  if (exam.doctorId === author.medicoId)
    throw new ForbiddenError(EXTERNAL_RELEASE_SELF_MESSAGE);
  // Mesma normalização da policy (separadores fora; UF aparada, em maiúsculas).
  const number = (value: string | null) => (value ?? "").replace(/[-./\s]/g, "");
  const uf = (value: string | null) => (value ?? "").trim().toUpperCase();
  if (
    signer &&
    number(author.crm) !== "" &&
    number(author.crm) === number(signer.signerRegistration) &&
    uf(author.registrationUf) === uf(signer.signerUf)
  )
    throw new ForbiddenError(EXTERNAL_RELEASE_SELF_MESSAGE);
}

/** A conta da sessão pode liberar pendência clínica de ASO externo neste exame? (só para a UI) */
export async function canReleaseExternalAso(
  ctx: TenantContext,
  examId: string,
): Promise<boolean> {
  return actorTx(ctx, async (tx) => {
    const exam = await findExam(tx, ctx.tenantId, examId);
    if (!exam.companyId) return false;
    try {
      const author = await externalReleaseAuthorTx(tx, ctx, exam.companyId);
      assertNotSelfRelease(author, exam, null);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenError) return false;
      throw error;
    }
  });
}

function toReleaseItem(row: ReleaseRow, all: ReleaseRow[]): AsoExternalReleaseItem {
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
  const code = (error as { cause?: { code?: string } }).cause?.code;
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
 * Liberação clínica do ASO externo com pendência (conclusão × aptidão do exame). Só inclusão; o
 * documento assinado NÃO é alterado (signatário, conclusão e autoria continuam do examinador).
 */
export async function insertExternalRelease(
  ctx: TenantContext,
  examId: string,
  signedId: string,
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
        assertNotSelfRelease(author, exam, target);
        if (target.origin !== "external_clinic" || !target.clinicalReleaseRequired)
          throw new ValidationError(
            "Este ASO não tem pendência clínica a liberar: só ASO de clínica externa conferido com pendência clínica é liberado pelo coordenador.",
          );
        const { rows, items } = await signedItemsOfExamTx(tx, ctx.tenantId, exam.id);
        if (rows.some((r) => r.replacesId === target.id))
          throw new ValidationError(
            "Este ASO foi substituído: só o ASO vigente do exame é liberado.",
          );
        if (items.find((i) => i.id === target.id)?.activeRelease)
          throw new ValidationError(
            "Já há liberação clínica vigente para este ASO. Revogue-a antes de registrar outra.",
          );
        try {
          const [row] = await tx
            .insert(releases)
            .values({
              orgId: ctx.tenantId,
              companyId,
              healthExamId: exam.id,
              signedAsoId: target.id,
              action: "released",
              justification,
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
    const { items } = await signedItemsOfExamTx(tx, ctx.tenantId, exam.id);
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
      "Registro recusado pelo banco: só a equipe do escritório registra a entrega, para o ASO assinado vigente do exame.",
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
      const signedRows = await signedOfExamTx(tx, ctx.tenantId, exam.id);
      const currents = signedCurrentRows(signedRows);
      if (currents.length > 1) throw new DuplicateError(SIGNED_CURRENT_AMBIGUOUS_MESSAGE);
      const current = currents[0];
      if (!current)
        throw new ValidationError(
          "O exame não tem ASO assinado registrado. A prévia não é ASO e não pode ser entregue.",
        );
      // NOB-163 (P4): ASO externo com pendência clínica sem liberação não é efetivo — nem entrega
      // nem pedido de via física (correções e revisões de evidência seguem por outros caminhos).
      if (input.kind === "made_available" || input.kind === "physical_copy_requested") {
        const { items } = await signedItemsOfExamTx(tx, ctx.tenantId, exam.id);
        if (!items.find((i) => i.id === current.id)?.effective)
          throw new ValidationError(EXTERNAL_ASO_NOT_EFFECTIVE_DELIVERY_MESSAGE);
      }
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
        return toDeliveryItem(row);
      } catch (error) {
        deliveryRejected(error);
      }
    }),
  );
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
