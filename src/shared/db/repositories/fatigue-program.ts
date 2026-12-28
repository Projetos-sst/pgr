import "server-only";

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import { lineageGesIds } from "@/shared/domains/pgr/ges-lineage";
import {
  buildFatigueAggregates,
  checkinDateError,
  closedFatigueMonths,
  fatiguePublishedMonthCheckinError,
  fatiguePublishedWindowChangeError,
  currentPublishedVersion,
  newDraftError,
  nextVersionNumber,
  normalizeCheckinAnswers,
  publishVersionError,
  versionChangeError,
  FATIGUE_LATE_GRACE_DAYS,
  type FatigueAggregateQuestion,
  type FatigueChannel,
  type FatigueCheckinValues,
  type FatigueGroupKind,
  type FatigueCellStatus,
  type FatigueProgramValues,
  type FatiguePublishedWindow,
  type FatigueQuestionKind,
  type FatigueQuestionnaireDraftValues,
  type FatigueScope,
  type FatigueVersionStatus,
} from "@/shared/domains/medicine/fatigue-program";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { withOrg, type TenantTransaction } from "../with-org";
import { companies } from "../schema/companies";
import { employees } from "../schema/employees";
import {
  fatigueAggregatePublications as publications,
  fatigueCheckinAnswers as answers,
  fatigueCheckins as checkins,
  fatiguePrograms as programs,
  fatigueQuestionnaireVersions as versions,
  fatigueQuestions as questions,
  type FatigueProgram,
} from "../schema/fatigue-program";
import { ges } from "../schema/ges";
import { healthExams } from "../schema/health-exams";
import { medicos } from "../schema/medicos";
import { activeHealthExam } from "./health-exams";
import { auditedTenantWrite } from "./audited-write";
import { actorClinicalMedicoIdsTx } from "./clinical-actor";
import { assertCompanyModuleTx } from "./company-modules";
import { assertActorIsCompanyCoordinator } from "./medico-user-links";
import { effectiveGesMapTx } from "./ges-lineage";
import { assignmentInForceTodayTx } from "./pcmso-coordinator-in-force";

/**
 * Programa de fadiga (NOB-142). Três níveis de acesso, repetidos pela RLS da 0105:
 * - programa, questionário e agregados: o escritório (owner, colaborador) lê;
 * - configuração e questionário: só o coordenador do PCMSO em vigor, verificado, grava;
 * - check-ins individuais: só a equipe de saúde (examinador de exame do trabalhador na empresa ou
 *   coordenador), verificada, lê e grava. Os demais recebem 403 aqui e zero linhas no banco.
 */
async function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

/** Empresa do tenant (outro tenant → 404) com Medicina habilitada (senão 403). */
async function companyTx(tx: TenantTransaction, orgId: string, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
  await assertCompanyModuleTx(tx, orgId, companyId, "medicine");
}

export type FatigueProgramView = {
  id: string;
  companyId: string;
  enabled: boolean;
  objective: string;
  scope: FatigueScope;
  targetGesIds: string[];
  periodStart: string;
  periodEnd: string | null;
  minGroupSize: number;
  responsibleMedicoId: string;
  responsibleName: string | null;
  updatedAt: string;
};

async function programTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
): Promise<FatigueProgramView | null> {
  const [row] = await tx
    .select({ program: programs, responsibleName: medicos.name })
    .from(programs)
    .leftJoin(
      medicos,
      and(
        eq(medicos.id, programs.responsibleMedicoId),
        eq(medicos.orgId, programs.orgId),
      ),
    )
    .where(and(eq(programs.orgId, orgId), eq(programs.companyId, companyId)))
    .limit(1);
  if (!row) return null;
  return toProgramView(row.program, row.responsibleName);
}

function toProgramView(
  p: FatigueProgram,
  responsibleName: string | null,
): FatigueProgramView {
  return {
    id: p.id,
    companyId: p.companyId,
    enabled: p.enabled,
    objective: p.objective,
    scope: p.scope,
    targetGesIds: p.targetGesIds,
    periodStart: p.periodStart,
    periodEnd: p.periodEnd,
    minGroupSize: p.minGroupSize,
    responsibleMedicoId: p.responsibleMedicoId,
    responsibleName,
    updatedAt: p.updatedAt.toISOString(),
  };
}

async function requireProgramTx(tx: TenantTransaction, orgId: string, companyId: string) {
  const program = await programTx(tx, orgId, companyId);
  if (!program)
    throw new ValidationError(
      "O programa de fadiga desta empresa ainda não foi configurado pelo médico coordenador.",
    );
  return program;
}

/**
 * NOB-110 (auditoria C-05): meses do programa com agregado publicado e a janela de cada um (só as
 * colunas que o `app_runtime` lê: a coorte fica fora do GRANT).
 */
async function publishedWindowsTx(
  tx: TenantTransaction,
  orgId: string,
  programId: string,
): Promise<FatiguePublishedWindow[]> {
  const rows = await tx
    .selectDistinct({
      month: publications.month,
      windowStart: publications.windowStart,
      windowEnd: publications.windowEnd,
    })
    .from(publications)
    .where(and(eq(publications.orgId, orgId), eq(publications.programId, programId)));
  return rows.map((r) => ({ ...r, month: r.month.slice(0, 7) }));
}

/** GES da empresa (para o público-alvo e os rótulos dos agregados). */
async function companyGesTx(tx: TenantTransaction, orgId: string, companyId: string) {
  return tx
    .select({ id: ges.id, name: ges.name })
    .from(ges)
    .where(and(eq(ges.orgId, orgId), eq(ges.companyId, companyId)))
    .orderBy(asc(ges.name));
}

/**
 * Programa da empresa (ou `null`), se a conta pode configurá-lo e os GES da empresa para o
 * formulário. Escritório lê.
 */
export async function getFatigueProgram(ctx: TenantContext, companyId: string) {
  return actorTx(ctx, async (tx) => {
    await companyTx(tx, ctx.tenantId, companyId);
    const program = await programTx(tx, ctx.tenantId, companyId);
    // A conta age como coordenador agora? (só decide o que a tela oferece; o servidor e a RLS
    // conferem de novo em cada gravação.)
    const canConfigure = await assertActorIsCompanyCoordinator(tx, ctx, companyId).then(
      () => true,
      (error: unknown) => {
        if (error instanceof ForbiddenError) return false;
        throw error;
      },
    );
    return {
      program,
      canConfigure,
      ges: await companyGesTx(tx, ctx.tenantId, companyId),
    };
  });
}

/** Cria ou altera o programa. Só o coordenador em vigor, verificado, em nome dele. */
export async function saveFatigueProgram(
  ctx: TenantContext,
  companyId: string,
  values: FatigueProgramValues,
): Promise<FatigueProgramView> {
  return auditedTenantWrite(ctx.tenantId, "medicine.fatigue_program.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      await companyTx(tx, ctx.tenantId, companyId);
      const { medicoId } = await assertActorIsCompanyCoordinator(tx, ctx, companyId);
      if (values.targetGesIds.length) {
        const found = await tx
          .select({ id: ges.id })
          .from(ges)
          .where(
            and(
              eq(ges.orgId, ctx.tenantId),
              eq(ges.companyId, companyId),
              inArray(ges.id, values.targetGesIds),
            ),
          );
        if (found.length !== values.targetGesIds.length)
          throw new ReferenceNotFoundError(
            "GES do público-alvo não pertence a esta empresa.",
          );
      }
      const fields = {
        enabled: values.enabled,
        objective: values.objective,
        scope: values.scope,
        targetGesIds: values.targetGesIds,
        periodStart: values.periodStart,
        periodEnd: values.periodEnd,
        minGroupSize: values.minGroupSize,
        responsibleMedicoId: medicoId,
        updatedBy: ctx.userId,
      };
      const existing = await programTx(tx, ctx.tenantId, companyId);
      if (existing) {
        // C-05: o período não muda a janela de mês já publicado (o gatilho da 0107 repete).
        const windowError = fatiguePublishedWindowChangeError(
          await publishedWindowsTx(tx, ctx.tenantId, existing.id),
          values,
        );
        if (windowError)
          throw new ValidationError(windowError, { periodStart: windowError });
        const [updated] = await tx
          .update(programs)
          .set({ ...fields, updatedAt: new Date() })
          .where(and(eq(programs.orgId, ctx.tenantId), eq(programs.id, existing.id)))
          .returning();
        if (!updated) throw new NotFoundError();
      } else {
        await tx.insert(programs).values({
          ...fields,
          orgId: ctx.tenantId,
          companyId,
          createdBy: ctx.userId,
        });
      }
      return (await programTx(tx, ctx.tenantId, companyId))!;
    }),
  );
}

// ---------------------------------------------------------------------------------------------
// Questionário
// ---------------------------------------------------------------------------------------------

export type FatigueQuestionView = {
  id: string;
  position: number;
  kind: FatigueQuestionKind;
  text: string;
  sourceNote: string | null;
};

export type FatigueVersionView = {
  id: string;
  version: number;
  status: FatigueVersionStatus;
  createdByName: string | null;
  createdAt: string;
  publishedByName: string | null;
  publishedAt: string | null;
  questions: FatigueQuestionView[];
};

const createdBy = alias(medicos, "fatigue_version_created_by");
const publishedBy = alias(medicos, "fatigue_version_published_by");

async function versionsTx(
  tx: TenantTransaction,
  orgId: string,
  programId: string,
  versionId?: string,
): Promise<FatigueVersionView[]> {
  const rows = await tx
    .select({
      id: versions.id,
      version: versions.version,
      status: versions.status,
      createdAt: versions.createdAt,
      publishedAt: versions.publishedAt,
      createdByName: createdBy.name,
      publishedByName: publishedBy.name,
    })
    .from(versions)
    .leftJoin(
      createdBy,
      and(
        eq(createdBy.id, versions.createdByMedicoId),
        eq(createdBy.orgId, versions.orgId),
      ),
    )
    .leftJoin(
      publishedBy,
      and(
        eq(publishedBy.id, versions.publishedByMedicoId),
        eq(publishedBy.orgId, versions.orgId),
      ),
    )
    .where(
      and(
        eq(versions.orgId, orgId),
        eq(versions.programId, programId),
        versionId ? eq(versions.id, versionId) : undefined,
      ),
    )
    .orderBy(desc(versions.version));
  if (rows.length === 0) return [];
  const qs = await tx
    .select()
    .from(questions)
    .where(
      and(
        eq(questions.orgId, orgId),
        inArray(
          questions.versionId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(asc(questions.position));
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    status: r.status,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    publishedByName: r.publishedByName,
    publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
    questions: qs
      .filter((q) => q.versionId === r.id)
      .map((q) => ({
        id: q.id,
        position: q.position,
        kind: q.kind,
        text: q.text,
        sourceNote: q.sourceNote,
      })),
  }));
}

async function versionTx(
  tx: TenantTransaction,
  orgId: string,
  programId: string,
  versionId: string,
) {
  const [version] = await versionsTx(tx, orgId, programId, versionId);
  if (!version) throw new NotFoundError();
  return version;
}

/** Versões do questionário (da mais recente), com as perguntas. Escritório lê. */
export async function listFatigueVersions(ctx: TenantContext, companyId: string) {
  return actorTx(ctx, async (tx) => {
    await companyTx(tx, ctx.tenantId, companyId);
    const program = await programTx(tx, ctx.tenantId, companyId);
    return program ? versionsTx(tx, ctx.tenantId, program.id) : [];
  });
}

export async function getFatigueVersion(
  ctx: TenantContext,
  companyId: string,
  versionId: string,
) {
  return actorTx(ctx, async (tx) => {
    await companyTx(tx, ctx.tenantId, companyId);
    const program = await programTx(tx, ctx.tenantId, companyId);
    if (!program) throw new NotFoundError();
    return versionTx(tx, ctx.tenantId, program.id, versionId);
  });
}

async function insertQuestionsTx(
  tx: TenantTransaction,
  orgId: string,
  versionId: string,
  values: FatigueQuestionnaireDraftValues,
) {
  await tx.insert(questions).values(
    values.questions.map((q, index) => ({
      orgId,
      versionId,
      position: index + 1,
      kind: q.kind,
      text: q.text,
      sourceNote: q.sourceNote,
    })),
  );
}

/** Coordenador + programa configurado, na mesma transação. */
async function coordinatorProgramTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  companyId: string,
) {
  await companyTx(tx, ctx.tenantId, companyId);
  const { medicoId } = await assertActorIsCompanyCoordinator(tx, ctx, companyId);
  const program = await requireProgramTx(tx, ctx.tenantId, companyId);
  return { medicoId, program };
}

/**
 * Trava a linha da versão (FOR UPDATE) antes de ler o status: substituir, descartar e publicar o
 * mesmo rascunho em paralelo ficam em fila, e a pergunta nunca entra numa versão já publicada (o
 * gatilho `fatigue_questions_guard` trava a mesma linha). Versão publicada não passa pela policy de
 * UPDATE, então nada é travado e a leitura seguinte recusa a mudança.
 */
async function lockVersionTx(
  tx: TenantTransaction,
  orgId: string,
  programId: string,
  versionId: string,
) {
  await tx
    .select({ id: versions.id })
    .from(versions)
    .where(
      and(
        eq(versions.orgId, orgId),
        eq(versions.programId, programId),
        eq(versions.id, versionId),
      ),
    )
    .for("update");
}

/** Novo rascunho (no máximo um por programa), com as perguntas escritas pelo coordenador. */
export async function createFatigueDraft(
  ctx: TenantContext,
  companyId: string,
  values: FatigueQuestionnaireDraftValues,
): Promise<FatigueVersionView> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.fatigue_questionnaire.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const { medicoId, program } = await coordinatorProgramTx(tx, ctx, companyId);
        const existing = await versionsTx(tx, ctx.tenantId, program.id);
        const blocked = newDraftError(existing);
        if (blocked) throw new ValidationError(blocked);
        const [created] = await tx
          .insert(versions)
          .values({
            orgId: ctx.tenantId,
            companyId,
            programId: program.id,
            version: nextVersionNumber(existing),
            createdByMedicoId: medicoId,
            createdBy: ctx.userId,
          })
          .returning({ id: versions.id });
        await insertQuestionsTx(tx, ctx.tenantId, created.id, values);
        return versionTx(tx, ctx.tenantId, program.id, created.id);
      }),
  );
}

/** Substitui as perguntas do rascunho. Publicada é imutável. */
export async function replaceFatigueDraft(
  ctx: TenantContext,
  companyId: string,
  versionId: string,
  values: FatigueQuestionnaireDraftValues,
): Promise<FatigueVersionView> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.fatigue_questionnaire.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const { program } = await coordinatorProgramTx(tx, ctx, companyId);
        await lockVersionTx(tx, ctx.tenantId, program.id, versionId);
        const version = await versionTx(tx, ctx.tenantId, program.id, versionId);
        const blocked = versionChangeError(version.status);
        if (blocked) throw new ValidationError(blocked);
        await tx
          .delete(questions)
          .where(
            and(eq(questions.orgId, ctx.tenantId), eq(questions.versionId, versionId)),
          );
        await insertQuestionsTx(tx, ctx.tenantId, versionId, values);
        return versionTx(tx, ctx.tenantId, program.id, versionId);
      }),
  );
}

/** Descarta o rascunho. Publicada nunca sai. */
export async function deleteFatigueDraft(
  ctx: TenantContext,
  companyId: string,
  versionId: string,
): Promise<void> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.fatigue_questionnaire.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const { program } = await coordinatorProgramTx(tx, ctx, companyId);
        await lockVersionTx(tx, ctx.tenantId, program.id, versionId);
        const version = await versionTx(tx, ctx.tenantId, program.id, versionId);
        const blocked = versionChangeError(version.status);
        if (blocked) throw new ValidationError(blocked);
        const deleted = await tx
          .delete(versions)
          .where(
            and(
              eq(versions.orgId, ctx.tenantId),
              eq(versions.id, versionId),
              eq(versions.status, "draft"),
            ),
          )
          .returning({ id: versions.id });
        if (deleted.length === 0) throw new NotFoundError();
      }),
  );
}

/** Publica o rascunho: daí em diante a versão é imutável e vale para novos check-ins. */
export async function publishFatigueVersion(
  ctx: TenantContext,
  companyId: string,
  versionId: string,
): Promise<FatigueVersionView> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.fatigue_questionnaire.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const { medicoId, program } = await coordinatorProgramTx(tx, ctx, companyId);
        await lockVersionTx(tx, ctx.tenantId, program.id, versionId);
        const version = await versionTx(tx, ctx.tenantId, program.id, versionId);
        const blocked = publishVersionError({
          status: version.status,
          questionCount: version.questions.length,
        });
        if (blocked) throw new ValidationError(blocked);
        const [updated] = await tx
          .update(versions)
          .set({
            status: "published",
            publishedAt: new Date(),
            publishedBy: ctx.userId,
            publishedByMedicoId: medicoId,
          })
          .where(
            and(
              eq(versions.orgId, ctx.tenantId),
              eq(versions.id, versionId),
              eq(versions.status, "draft"),
            ),
          )
          .returning({ id: versions.id });
        if (!updated) throw new NotFoundError();
        return versionTx(tx, ctx.tenantId, program.id, versionId);
      }),
  );
}

// ---------------------------------------------------------------------------------------------
// Check-ins (equipe de saúde)
// ---------------------------------------------------------------------------------------------

export type FatigueClinicalBasis = "examiner" | "coordinator";

const CLINICAL_DENIED =
  "Os check-ins de fadiga são acessíveis só à equipe de saúde: o médico examinador do trabalhador nesta empresa ou o coordenador do PCMSO, pela conta vinculada e verificada.";

/**
 * Base clínica da conta na empresa (mesmo modelo das condições crônicas, NOB-143): coordenador em
 * vigor ou examinador de algum exame (do trabalhador, quando informado) realizado na empresa.
 */
async function requireFatigueClinicianTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  companyId: string,
  employeeId?: string,
): Promise<{ medicoId: string; basis: FatigueClinicalBasis }> {
  const clinical = await actorClinicalMedicoIdsTx(tx, ctx.tenantId);
  if (clinical.length === 0) throw new ForbiddenError(CLINICAL_DENIED);
  const assignment = await assignmentInForceTodayTx(tx, ctx.tenantId, companyId);
  if (assignment && clinical.includes(assignment.medicoId))
    return { medicoId: assignment.medicoId, basis: "coordinator" };
  const [exam] = await tx
    .select({ doctorId: healthExams.doctorId })
    .from(healthExams)
    .where(
      and(
        eq(healthExams.orgId, ctx.tenantId),
        eq(healthExams.companyId, companyId),
        inArray(healthExams.doctorId, clinical),
        employeeId ? eq(healthExams.employeeId, employeeId) : undefined,
        // Exame anulado não dá acesso de examinador (NOB-110, F2a).
        activeHealthExam(),
      ),
    )
    .limit(1);
  if (exam?.doctorId) return { medicoId: exam.doctorId, basis: "examiner" };
  throw new ForbiddenError(CLINICAL_DENIED);
}

export type FatigueCheckinView = {
  id: string;
  employeeId: string;
  employeeName: string | null;
  checkinDate: string;
  channel: FatigueChannel;
  version: number;
  versionId: string;
  supersedesId: string | null;
  supersededById: string | null;
  recordedByName: string | null;
  recordedAt: string;
  answers: {
    questionId: string;
    position: number;
    kind: FatigueQuestionKind;
    text: string;
    value: number | boolean | string;
  }[];
};

const recordedBy = alias(medicos, "fatigue_checkin_recorded_by");
const superseding = alias(checkins, "fatigue_checkin_superseding");

async function checkinsTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  filter: { employeeId?: string; checkinId?: string } = {},
): Promise<FatigueCheckinView[]> {
  const rows = await tx
    .select({
      id: checkins.id,
      employeeId: checkins.employeeId,
      employeeName: employees.fullName,
      checkinDate: checkins.checkinDate,
      channel: checkins.channel,
      versionId: checkins.versionId,
      version: versions.version,
      supersedesId: checkins.supersedesId,
      supersededById: superseding.id,
      recordedByName: recordedBy.name,
      recordedAt: checkins.recordedAt,
    })
    .from(checkins)
    .innerJoin(
      versions,
      and(eq(versions.id, checkins.versionId), eq(versions.orgId, checkins.orgId)),
    )
    .leftJoin(
      employees,
      and(eq(employees.id, checkins.employeeId), eq(employees.orgId, checkins.orgId)),
    )
    .leftJoin(
      recordedBy,
      and(
        eq(recordedBy.id, checkins.recordedByMedicoId),
        eq(recordedBy.orgId, checkins.orgId),
      ),
    )
    .leftJoin(
      superseding,
      and(
        eq(superseding.supersedesId, checkins.id),
        eq(superseding.orgId, checkins.orgId),
      ),
    )
    .where(
      and(
        eq(checkins.orgId, orgId),
        eq(checkins.companyId, companyId),
        filter.employeeId ? eq(checkins.employeeId, filter.employeeId) : undefined,
        filter.checkinId ? eq(checkins.id, filter.checkinId) : undefined,
      ),
    )
    .orderBy(desc(checkins.checkinDate), desc(checkins.recordedAt))
    .limit(500);
  if (rows.length === 0) return [];
  const answerRows = await tx
    .select({
      checkinId: answers.checkinId,
      questionId: answers.questionId,
      position: questions.position,
      kind: questions.kind,
      text: questions.text,
      valueNumber: answers.valueNumber,
      valueBool: answers.valueBool,
      valueText: answers.valueText,
    })
    .from(answers)
    .innerJoin(
      questions,
      and(eq(questions.id, answers.questionId), eq(questions.orgId, answers.orgId)),
    )
    .where(
      and(
        eq(answers.orgId, orgId),
        inArray(
          answers.checkinId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(asc(questions.position));
  return rows.map((r) => ({
    ...r,
    recordedAt: r.recordedAt.toISOString(),
    answers: answerRows
      .filter((a) => a.checkinId === r.id)
      .map((a) => ({
        questionId: a.questionId,
        position: a.position,
        kind: a.kind,
        text: a.text,
        value: (a.valueNumber ?? a.valueBool ?? a.valueText)!,
      })),
  }));
}

/** Check-ins da empresa (opcionalmente de um trabalhador). Só a equipe de saúde; a RLS filtra. */
export async function listFatigueCheckins(
  ctx: TenantContext,
  companyId: string,
  filter: { employeeId?: string } = {},
) {
  return actorTx(ctx, async (tx) => {
    await companyTx(tx, ctx.tenantId, companyId);
    const access = await requireFatigueClinicianTx(tx, ctx, companyId, filter.employeeId);
    return {
      basis: access.basis,
      checkins: await checkinsTx(tx, ctx.tenantId, companyId, filter),
    };
  });
}

export async function getFatigueCheckin(
  ctx: TenantContext,
  companyId: string,
  checkinId: string,
) {
  return actorTx(ctx, async (tx) => {
    await companyTx(tx, ctx.tenantId, companyId);
    await requireFatigueClinicianTx(tx, ctx, companyId);
    const [row] = await checkinsTx(tx, ctx.tenantId, companyId, { checkinId });
    if (!row) throw new NotFoundError();
    return row;
  });
}

/**
 * Contexto do formulário de check-in (área clínica): programa, versão vigente com as perguntas e
 * trabalhadores do público-alvo que a conta pode atender (coordenador: todos; examinador: os que
 * examinou nesta empresa).
 */
export async function getFatigueCheckinContext(ctx: TenantContext, companyId: string) {
  return actorTx(ctx, async (tx) => {
    await companyTx(tx, ctx.tenantId, companyId);
    const access = await requireFatigueClinicianTx(tx, ctx, companyId);
    const program = await programTx(tx, ctx.tenantId, companyId);
    if (!program)
      return { basis: access.basis, program: null, version: null, employees: [] };
    const version = currentPublishedVersion(
      await versionsTx(tx, ctx.tenantId, program.id),
    );
    const examinedBy =
      access.basis === "examiner"
        ? sql`exists (select 1 from ${healthExams} h where h.org_id = ${employees.orgId} and h.company_id = ${companyId} and h.employee_id = ${employees.id} and h.doctor_id = ${access.medicoId} and h.annulled_at is null)`
        : undefined;
    const people = await tx
      .select({ id: employees.id, name: employees.fullName, gesId: employees.gesId })
      .from(employees)
      .where(
        and(
          eq(employees.orgId, ctx.tenantId),
          eq(employees.companyId, companyId),
          program.scope === "ges"
            ? inArray(
                employees.gesId,
                lineageGesIds(
                  await effectiveGesMapTx(tx, ctx.tenantId, companyId),
                  program.targetGesIds,
                ),
              )
            : undefined,
          examinedBy,
        ),
      )
      .orderBy(asc(employees.fullName))
      .limit(2000);
    return { basis: access.basis, program, version, employees: people };
  });
}

/**
 * Registra o check-in pela equipe de saúde (canal `health_team`), com as respostas conferidas
 * contra a versão publicada vigente. Correção = nova linha com `supersedesId` (só inclusão).
 */
export async function insertFatigueCheckin(
  ctx: TenantContext,
  companyId: string,
  values: FatigueCheckinValues,
): Promise<FatigueCheckinView> {
  return auditedTenantWrite(ctx.tenantId, "medicine.fatigue_checkin.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      await companyTx(tx, ctx.tenantId, companyId);
      const [employee] = await tx
        .select({ id: employees.id, gesId: employees.gesId })
        .from(employees)
        .where(
          and(
            eq(employees.orgId, ctx.tenantId),
            eq(employees.companyId, companyId),
            eq(employees.id, values.employeeId),
          ),
        )
        .limit(1);
      if (!employee)
        throw new ReferenceNotFoundError("Trabalhador não encontrado nesta empresa.");
      const access = await requireFatigueClinicianTx(tx, ctx, companyId, employee.id);
      const program = await requireProgramTx(tx, ctx.tenantId, companyId);
      if (!program.enabled)
        throw new ValidationError(
          "O programa de fadiga está desligado: novos check-ins não são registrados.",
        );
      const targetGesIds =
        program.scope === "ges"
          ? lineageGesIds(
              await effectiveGesMapTx(tx, ctx.tenantId, companyId),
              program.targetGesIds,
            )
          : [];
      if (
        program.scope === "ges" &&
        (!employee.gesId || !targetGesIds.includes(employee.gesId))
      )
        throw new ValidationError("Trabalhador fora do público-alvo do programa.", {
          employeeId: "Fora do público-alvo (GES) do programa.",
        });
      const dateError = checkinDateError(program, values.checkinDate);
      if (dateError) throw new ValidationError(dateError, { checkinDate: dateError });
      const version = currentPublishedVersion(
        await versionsTx(tx, ctx.tenantId, program.id),
      );
      if (!version)
        throw new ValidationError(
          "O questionário ainda não foi publicado pelo médico coordenador.",
        );
      const normalized = normalizeCheckinAnswers(version.questions, values.answers);
      if (!normalized.ok)
        throw new ValidationError(
          "Respostas incompletas ou inválidas.",
          normalized.fields,
        );
      let supersededDate: string | null = null;
      if (values.supersedesId) {
        const [previous] = await checkinsTx(tx, ctx.tenantId, companyId, {
          checkinId: values.supersedesId,
        });
        if (!previous) throw new NotFoundError();
        if (previous.employeeId !== employee.id)
          throw new ValidationError(
            "A correção substitui um check-in do mesmo trabalhador.",
            {
              supersedesId: "Check-in de outro trabalhador.",
            },
          );
        if (previous.supersededById)
          throw new ValidationError(
            "Este check-in já foi corrigido: corrija o registro mais recente.",
            { supersedesId: "Check-in já corrigido." },
          );
        supersededDate = previous.checkinDate;
      }
      // C-05: mês com agregado publicado não recebe check-in nem correção (gatilho da 0107 repete).
      const publishedError = fatiguePublishedMonthCheckinError(
        (await publishedWindowsTx(tx, ctx.tenantId, program.id)).map((p) => p.month),
        [values.checkinDate, supersededDate],
      );
      if (publishedError)
        throw new ValidationError(publishedError, { checkinDate: publishedError });
      const [created] = await tx
        .insert(checkins)
        .values({
          orgId: ctx.tenantId,
          companyId,
          programId: program.id,
          versionId: version.id,
          employeeId: employee.id,
          checkinDate: values.checkinDate,
          channel: values.channel,
          supersedesId: values.supersedesId,
          recordedByMedicoId: access.medicoId,
          recordedBy: ctx.userId,
        })
        .returning({ id: checkins.id });
      if (normalized.answers.length)
        await tx.insert(answers).values(
          normalized.answers.map((a) => ({
            orgId: ctx.tenantId,
            checkinId: created.id,
            questionId: a.questionId,
            valueNumber: a.valueNumber,
            valueBool: a.valueBool,
            valueText: a.valueText,
          })),
        );
      const [row] = await checkinsTx(tx, ctx.tenantId, companyId, {
        checkinId: created.id,
      });
      return row;
    }),
  );
}

// ---------------------------------------------------------------------------------------------
// Agregados (escritório)
// ---------------------------------------------------------------------------------------------

type CellRow = {
  cell_group: FatigueGroupKind;
  cell_ges_id: string | null;
  cell_question_id: string;
  cell_status: FatigueCellStatus;
  cell_workers: number | null;
  cell_yes: number | null;
  cell_no: number | null;
  cell_mean: number | string | null;
  cell_median: number | string | null;
  cell_buckets: number[] | null;
};

export type FatigueAggregatesView = {
  program: FatigueProgramView | null;
  /** Meses fechados disponíveis (AAAA-MM), do mais recente ao mais antigo. */
  months: string[];
  /** Mês exibido (padrão: o fechado mais recente); null sem mês fechado. */
  month: string | null;
  /** Grupo mínimo do mês exibido (o do instantâneo publicado); sem mês, o do programa. */
  minGroupSize: number | null;
  graceDays: number;
  /**
   * NOB-110 (auditoria C-05): instantâneo publicado do mês exibido (gravado na primeira leitura e
   * imutável); `null` sem mês exibido.
   */
  publication: {
    version: number;
    publishedAt: string;
    windowStart: string;
    windowEnd: string;
    rulesVersion: number;
  } | null;
  questions: FatigueAggregateQuestion[];
};

const toNumber = (value: number | string | null) =>
  value === null ? null : Number(value);

/**
 * Agregados de um mês fechado (padrão: o mais recente), por empresa e por GES, calculados e
 * suprimidos pela função do banco (só números agregados, nunca valores individuais) e com a
 * supressão reaplicada pelo app. Mês aberto, no prazo de registro ou fora do período → VALIDATION.
 * NOB-110 (auditoria C-05): a função publica o mês na primeira leitura (instantâneo imutável) e
 * devolve sempre o instantâneo; o app reaplica a supressão com o grupo mínimo do instantâneo.
 */
export async function getFatigueAggregates(
  ctx: TenantContext,
  companyId: string,
  month?: string,
): Promise<FatigueAggregatesView> {
  return actorTx(ctx, async (tx) => {
    await companyTx(tx, ctx.tenantId, companyId);
    const program = await programTx(tx, ctx.tenantId, companyId);
    const empty: FatigueAggregatesView = {
      program,
      months: [],
      month: null,
      minGroupSize: program?.minGroupSize ?? null,
      graceDays: FATIGUE_LATE_GRACE_DAYS,
      publication: null,
      questions: [],
    };
    if (!program) return empty;
    const months = closedFatigueMonths(program);
    if (month && !months.includes(month))
      throw new ValidationError(
        "Só há agregados de mês fechado dentro do período do programa.",
        {
          month: "Mês aberto, ainda no prazo de registro ou fora do período do programa.",
        },
      );
    const selected = month ?? months[0];
    if (!selected) return { ...empty, months };
    const cells = (await tx.execute(
      // Faixas em JSON (o driver não converte int[]).
      sql`select cell_group, cell_ges_id, cell_question_id, cell_status, cell_workers, cell_yes,
            cell_no, cell_mean, cell_median, array_to_json(cell_buckets) as cell_buckets
          from public.fatigue_program_aggregate_cells(${program.id}::uuid, ${`${selected}-01`}::date)`,
    )) as unknown as CellRow[];
    const [publication] = await tx
      .select({
        version: publications.version,
        publishedAt: publications.publishedAt,
        windowStart: publications.windowStart,
        windowEnd: publications.windowEnd,
        rulesVersion: publications.rulesVersion,
        minGroupSize: publications.minGroupSize,
      })
      .from(publications)
      .where(
        and(
          eq(publications.orgId, ctx.tenantId),
          eq(publications.programId, program.id),
          eq(publications.month, `${selected}-01`),
        ),
      )
      .orderBy(desc(publications.version))
      .limit(1);
    const published = (await versionsTx(tx, ctx.tenantId, program.id)).filter(
      (v) => v.status === "published",
    );
    const gesNames = new Map(
      (await companyGesTx(tx, ctx.tenantId, companyId)).map((g) => [g.id, g.name]),
    );
    return {
      ...empty,
      months,
      month: selected,
      minGroupSize: publication?.minGroupSize ?? program.minGroupSize,
      publication: publication
        ? {
            version: publication.version,
            publishedAt: publication.publishedAt.toISOString(),
            windowStart: publication.windowStart,
            windowEnd: publication.windowEnd,
            rulesVersion: publication.rulesVersion,
          }
        : null,
      questions: buildFatigueAggregates({
        questions: published.flatMap((v) =>
          v.questions.map((q) => ({ ...q, version: v.version })),
        ),
        minGroupSize: publication?.minGroupSize ?? program.minGroupSize,
        gesNames,
        cells: cells.map((c) => ({
          group: c.cell_group,
          gesId: c.cell_ges_id,
          questionId: c.cell_question_id,
          status: c.cell_status,
          workers: c.cell_workers,
          yes: c.cell_yes,
          no: c.cell_no,
          mean: toNumber(c.cell_mean),
          median: toNumber(c.cell_median),
          buckets: c.cell_buckets ? c.cell_buckets.map(Number) : null,
        })),
      }),
    };
  });
}
