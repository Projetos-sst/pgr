import "server-only";

import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type { ClinicalAccessBasis } from "@/shared/domains/medicine/clinical-record";
import {
  checkPeriodicityConfirmation,
  chronicAccessDeniedMessage,
  chronicAccessUntil,
  effectiveFollowUpPeriodicity,
  keepsPeriodicityConfirmation,
  PERIODICITY_CONFIRMATION_MESSAGES,
  type ChronicConditionEventView,
  type ChronicConditionsList,
  type ChronicConditionValues,
  type ChronicConditionView,
} from "@/shared/domains/medicine/chronic-conditions";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import type { TenantTransaction } from "../with-org";
import {
  employeeChronicConditionEvents as events,
  employeeChronicConditions as conditions,
  type EmployeeChronicCondition,
} from "../schema/chronic-conditions";
import { healthExams } from "../schema/health-exams";
import { medicos } from "../schema/medicos";
import { auditedTenantWrite } from "./audited-write";
import { actorClinicalMedicoIdsTx } from "./clinical-actor";
import {
  actorTx,
  recordAccessTx,
  requireClinicalAccessTx,
  type ExamRef,
} from "./clinical-records";
import { assignmentInForceTodayTx } from "./pcmso-coordinator-in-force";

/**
 * Condições crônicas do trabalhador (NOB-143), lidas e gravadas pelo prontuário do exame: a conta
 * precisa do acesso clínico ao exame (examinador ou coordenador vinculado, NOB-155) e, para as
 * condições, do acesso mínimo da 0111 (NOB-110 F2c): coordenador do PCMSO em vigor da empresa, ou
 * examinador de exame NÃO anulado do trabalhador nesta empresa nos últimos 30 dias (D4.1; ler e
 * gravar com o mesmo escopo, D4.2). A condição pertence ao trabalhador do exame na empresa onde o
 * exame foi feito (MED-07). As policies repetem a regra no banco pela mesma função
 * (`chronic_access_medico_ids`). Toda leitura e gravação entra na trilha do prontuário, sem
 * conteúdo.
 */
type Access = {
  exam: ExamRef & { companyId: string };
  medicoId: string;
  basis: ClinicalAccessBasis;
  /** Último dia do acesso do examinador; `null` para o coordenador. */
  accessUntil: string | null;
};

/** Profissionais da conta com acesso às condições do trabalhador na empresa (função da 0111). */
async function chronicAccessMedicoIdsTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  employeeId: string,
): Promise<string[]> {
  const rows = (await tx.execute(
    sql`select medico_id from public.chronic_access_medico_ids(${orgId}, ${companyId}::uuid, ${employeeId}::uuid) as r(medico_id)`,
  )) as unknown as { medico_id: string }[];
  return rows.map((r) => r.medico_id);
}

/** Exame NÃO anulado mais recente do trabalhador na empresa feito por um destes profissionais. */
async function latestOwnExamTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  employeeId: string,
  medicoIds: string[],
): Promise<{ doctorId: string; performedAt: string } | null> {
  if (medicoIds.length === 0) return null;
  const [row] = await tx
    .select({ doctorId: healthExams.doctorId, performedAt: healthExams.performedAt })
    .from(healthExams)
    .where(
      and(
        eq(healthExams.orgId, orgId),
        eq(healthExams.companyId, companyId),
        eq(healthExams.employeeId, employeeId),
        inArray(healthExams.doctorId, medicoIds),
        isNull(healthExams.annulledAt),
      ),
    )
    .orderBy(desc(healthExams.performedAt), desc(healthExams.id))
    .limit(1);
  return row?.doctorId ? { doctorId: row.doctorId, performedAt: row.performedAt } : null;
}

async function chronicAccessTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  examId: string,
): Promise<Access> {
  const access = await requireClinicalAccessTx(tx, ctx, examId);
  const companyId = access.exam.companyId;
  if (!companyId)
    throw new ValidationError(
      "Exame sem empresa de origem comprovada: as condições crônicas são registradas pelo prontuário de um exame com empresa de origem.",
    );
  const exam = { ...access.exam, companyId };
  const { employeeId } = exam;
  const allowed = await chronicAccessMedicoIdsTx(tx, ctx.tenantId, companyId, employeeId);
  // Coordenador em vigor tem prioridade (sem prazo).
  const assignment = await assignmentInForceTodayTx(tx, ctx.tenantId, companyId);
  if (assignment && allowed.includes(assignment.medicoId))
    return {
      exam,
      medicoId: assignment.medicoId,
      basis: "coordinator",
      accessUntil: null,
    };
  if (allowed.length > 0) {
    const latest = await latestOwnExamTx(
      tx,
      ctx.tenantId,
      companyId,
      employeeId,
      allowed,
    );
    if (latest)
      return {
        exam,
        medicoId: latest.doctorId,
        basis: "examiner",
        accessUntil: chronicAccessUntil(latest.performedAt),
      };
  }
  // Fora da janela ou só exame anulado: recusa com o prazo encerrado, sem lista nem contagem.
  const clinical = await actorClinicalMedicoIdsTx(tx, ctx.tenantId);
  const latest = await latestOwnExamTx(tx, ctx.tenantId, companyId, employeeId, clinical);
  throw new ForbiddenError(
    chronicAccessDeniedMessage(latest ? chronicAccessUntil(latest.performedAt) : null),
  );
}

const createdBy = alias(medicos, "chronic_created_by");
const updatedBy = alias(medicos, "chronic_updated_by");
const confirmedBy = alias(medicos, "chronic_confirmed_by");

const viewColumns = {
  id: conditions.id,
  description: conditions.description,
  icd10Code: conditions.icd10Code,
  diagnosedOn: conditions.diagnosedOn,
  status: conditions.status,
  notes: conditions.notes,
  followUpPeriodicityMonths: conditions.followUpPeriodicityMonths,
  periodicityConfirmedAt: conditions.periodicityConfirmedAt,
  confirmedByName: confirmedBy.name,
  createdByName: createdBy.name,
  createdAt: conditions.createdAt,
  updatedByName: updatedBy.name,
  updatedAt: conditions.updatedAt,
};

type ViewRow = {
  id: string;
  description: string;
  icd10Code: string | null;
  diagnosedOn: string | null;
  status: EmployeeChronicCondition["status"];
  notes: string | null;
  followUpPeriodicityMonths: number | null;
  periodicityConfirmedAt: Date | null;
  confirmedByName: string | null;
  createdByName: string | null;
  createdAt: Date;
  updatedByName: string | null;
  updatedAt: Date;
};

function toView(r: ViewRow): ChronicConditionView {
  return {
    id: r.id,
    description: r.description,
    icd10Code: r.icd10Code,
    diagnosedOn: r.diagnosedOn,
    status: r.status,
    notes: r.notes,
    followUpPeriodicity: {
      suggestedMonths: r.followUpPeriodicityMonths,
      confirmed: !!r.periodicityConfirmedAt,
      confirmedAt: r.periodicityConfirmedAt
        ? r.periodicityConfirmedAt.toISOString()
        : null,
      confirmedByName: r.periodicityConfirmedAt ? r.confirmedByName : null,
      effectiveMonths: effectiveFollowUpPeriodicity(r),
    },
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    updatedByName: r.updatedByName,
    updatedAt: r.updatedAt.toISOString(),
  };
}

function scope(access: Access, conditionId?: string) {
  return and(
    eq(conditions.companyId, access.exam.companyId),
    eq(conditions.employeeId, access.exam.employeeId),
    conditionId ? eq(conditions.id, conditionId) : undefined,
  );
}

async function listTx(
  tx: TenantTransaction,
  orgId: string,
  access: Access,
  conditionId?: string,
): Promise<ChronicConditionView[]> {
  const rows = await tx
    .select(viewColumns)
    .from(conditions)
    .leftJoin(
      createdBy,
      and(
        eq(createdBy.id, conditions.createdByMedicoId),
        eq(createdBy.orgId, conditions.orgId),
      ),
    )
    .leftJoin(
      updatedBy,
      and(
        eq(updatedBy.id, conditions.updatedByMedicoId),
        eq(updatedBy.orgId, conditions.orgId),
      ),
    )
    .leftJoin(
      confirmedBy,
      and(
        eq(confirmedBy.id, conditions.periodicityConfirmedByMedicoId),
        eq(confirmedBy.orgId, conditions.orgId),
      ),
    )
    .where(and(eq(conditions.orgId, orgId), scope(access, conditionId)))
    // Ativas e controladas primeiro; depois as resolvidas; mais recentes antes.
    .orderBy(
      sql`case ${conditions.status} when 'resolved' then 1 else 0 end`,
      desc(conditions.updatedAt),
      desc(conditions.id),
    );
  return rows.map(toView);
}

function snapshotOf(row: {
  description: string;
  icd10Code: string | null;
  diagnosedOn: string | null;
  status: string;
  notes: string | null;
  followUpPeriodicityMonths: number | null;
  periodicityConfirmedAt: Date | null;
}) {
  return {
    description: row.description,
    icd10Code: row.icd10Code,
    diagnosedOn: row.diagnosedOn,
    status: row.status,
    notes: row.notes,
    followUpPeriodicityMonths: row.followUpPeriodicityMonths,
    periodicityConfirmed: !!row.periodicityConfirmedAt,
  };
}

async function eventTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  access: Access,
  row: EmployeeChronicCondition,
  kind: ChronicConditionEventView["kind"],
) {
  await tx.insert(events).values({
    orgId: ctx.tenantId,
    companyId: row.companyId,
    conditionId: row.id,
    kind,
    snapshot: snapshotOf(row),
    medicoId: access.medicoId,
    actorUserId: ctx.userId,
  });
}

/**
 * Condições do trabalhador do exame, na empresa do exame, com a base do acesso e o prazo do
 * examinador (`accessUntil`). Leitura registrada na trilha.
 */
export async function listChronicConditions(
  ctx: TenantContext,
  examId: string,
): Promise<ChronicConditionsList> {
  return actorTx(ctx, async (tx) => {
    const access = await chronicAccessTx(tx, ctx, examId);
    await recordAccessTx(tx, ctx, access, "chronic_read");
    return {
      basis: access.basis,
      accessUntil: access.accessUntil,
      conditions: await listTx(tx, ctx.tenantId, access),
    };
  });
}

/** Uma condição com o histórico (retratos de cada mudança). Leitura registrada na trilha. */
export async function getChronicCondition(
  ctx: TenantContext,
  examId: string,
  conditionId: string,
): Promise<ChronicConditionView & { events: ChronicConditionEventView[] }> {
  return actorTx(ctx, async (tx) => {
    const access = await chronicAccessTx(tx, ctx, examId);
    const [view] = await listTx(tx, ctx.tenantId, access, conditionId);
    if (!view) throw new NotFoundError();
    await recordAccessTx(tx, ctx, access, "chronic_read");
    const history = await tx
      .select({
        id: events.id,
        kind: events.kind,
        snapshot: events.snapshot,
        medicoName: medicos.name,
        occurredAt: events.occurredAt,
      })
      .from(events)
      .leftJoin(
        medicos,
        and(eq(medicos.id, events.medicoId), eq(medicos.orgId, events.orgId)),
      )
      .where(and(eq(events.orgId, ctx.tenantId), eq(events.conditionId, conditionId)))
      .orderBy(asc(events.occurredAt), asc(events.id));
    return {
      ...view,
      events: history.map((e) => ({
        ...e,
        snapshot: e.snapshot as Record<string, unknown>,
        occurredAt: e.occurredAt.toISOString(),
      })),
    };
  });
}

async function viewById(
  tx: TenantTransaction,
  orgId: string,
  access: Access,
  id: string,
) {
  const [view] = await listTx(tx, orgId, access, id);
  return view!;
}

export async function createChronicCondition(
  ctx: TenantContext,
  examId: string,
  input: ChronicConditionValues,
): Promise<ChronicConditionView> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.chronic_conditions.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const access = await chronicAccessTx(tx, ctx, examId);
        const [row] = await tx
          .insert(conditions)
          .values({
            orgId: ctx.tenantId,
            companyId: access.exam.companyId,
            employeeId: access.exam.employeeId,
            description: input.description,
            icd10Code: input.icd10Code,
            diagnosedOn: input.diagnosedOn,
            status: input.status,
            notes: input.notes,
            followUpPeriodicityMonths: input.followUpPeriodicityMonths,
            createdByMedicoId: access.medicoId,
            createdBy: ctx.userId,
            updatedByMedicoId: access.medicoId,
            updatedBy: ctx.userId,
          })
          .returning();
        await eventTx(tx, ctx, access, row, "created");
        await recordAccessTx(tx, ctx, access, "chronic_recorded");
        return viewById(tx, ctx.tenantId, access, row.id);
      }),
  );
}

async function lockedConditionTx(
  tx: TenantTransaction,
  orgId: string,
  access: Access,
  conditionId: string,
) {
  const [row] = await tx
    .select()
    .from(conditions)
    .where(and(eq(conditions.orgId, orgId), scope(access, conditionId)))
    .for("update")
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

/**
 * Edita os campos clínicos. Mudar a periodicidade sugerida desfaz a confirmação: o novo valor só
 * vale depois de nova confirmação médica.
 */
export async function updateChronicCondition(
  ctx: TenantContext,
  examId: string,
  conditionId: string,
  input: ChronicConditionValues,
): Promise<ChronicConditionView> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.chronic_conditions.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const access = await chronicAccessTx(tx, ctx, examId);
        const current = await lockedConditionTx(tx, ctx.tenantId, access, conditionId);
        const keep = keepsPeriodicityConfirmation(
          current,
          input.followUpPeriodicityMonths,
        );
        const [row] = await tx
          .update(conditions)
          .set({
            description: input.description,
            icd10Code: input.icd10Code,
            diagnosedOn: input.diagnosedOn,
            status: input.status,
            notes: input.notes,
            followUpPeriodicityMonths: input.followUpPeriodicityMonths,
            ...(keep
              ? {}
              : {
                  periodicityConfirmedBy: null,
                  periodicityConfirmedByMedicoId: null,
                  periodicityConfirmedAt: null,
                }),
            updatedByMedicoId: access.medicoId,
            updatedBy: ctx.userId,
          })
          .where(and(eq(conditions.orgId, ctx.tenantId), eq(conditions.id, current.id)))
          .returning();
        await eventTx(tx, ctx, access, row, "updated");
        await recordAccessTx(tx, ctx, access, "chronic_recorded");
        return viewById(tx, ctx.tenantId, access, row.id);
      }),
  );
}

/** O médico da conta confirma a periodicidade sugerida que está vendo; só então ela vale. */
export async function confirmChronicPeriodicity(
  ctx: TenantContext,
  examId: string,
  conditionId: string,
  confirmedMonths: number,
): Promise<ChronicConditionView> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.chronic_conditions.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const access = await chronicAccessTx(tx, ctx, examId);
        const current = await lockedConditionTx(tx, ctx.tenantId, access, conditionId);
        const check = checkPeriodicityConfirmation(current, confirmedMonths);
        if (!check.ok)
          throw new ValidationError(PERIODICITY_CONFIRMATION_MESSAGES[check.reason]);
        const [row] = await tx
          .update(conditions)
          .set({
            periodicityConfirmedBy: ctx.userId,
            periodicityConfirmedByMedicoId: access.medicoId,
            periodicityConfirmedAt: new Date(),
            updatedByMedicoId: access.medicoId,
            updatedBy: ctx.userId,
          })
          .where(and(eq(conditions.orgId, ctx.tenantId), eq(conditions.id, current.id)))
          .returning();
        await eventTx(tx, ctx, access, row, "periodicity_confirmed");
        await recordAccessTx(tx, ctx, access, "chronic_recorded");
        return viewById(tx, ctx.tenantId, access, row.id);
      }),
  );
}
