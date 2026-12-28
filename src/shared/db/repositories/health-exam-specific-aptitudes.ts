import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  SPECIFIC_APTITUDE_FORBIDDEN_MESSAGE,
  type SpecificAptitudesValues,
} from "@/shared/domains/medicine/specific-aptitudes";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { withOrg, type TenantTransaction } from "../with-org";
import { healthExams } from "../schema/health-exams";
import {
  healthExamSpecificAptitudes as aptitudes,
  type HealthExamSpecificAptitude,
} from "../schema/health-exam-specific-aptitudes";
import { medicos } from "../schema/medicos";
import { auditedTenantWrite } from "./audited-write";
import { actorClinicalMedicoIdsTx } from "./clinical-actor";
import { assertCompanyModuleTx } from "./company-modules";

export type SpecificAptitudeItem = Omit<HealthExamSpecificAptitude, "recordedAt"> & {
  recordedAt: string;
  recordedByName: string | null;
  /** Registrada pelo examinador ATUAL do exame (só estas valem para o ASO). */
  byCurrentExaminer: boolean;
};

async function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

/** Exame do tenant com Medicina ativa (a RLS esconde o resto → NOT_FOUND, inclusive outro tenant). */
async function examTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
  { lock = false } = {},
) {
  const [exam] = await tx
    .select({
      id: healthExams.id,
      companyId: healthExams.companyId,
      doctorId: healthExams.doctorId,
    })
    .from(healthExams)
    .where(and(eq(healthExams.orgId, orgId), eq(healthExams.id, examId)))
    .limit(1)
    .for(lock ? "update" : "share");
  if (!exam) throw new NotFoundError();
  if (exam.companyId) await assertCompanyModuleTx(tx, orgId, exam.companyId, "medicine");
  return exam;
}

/**
 * A linha vale para o ASO: do examinador ATUAL e registrada depois da última troca de examinador
 * (evento `examiner_changed` do histórico, gravado pelo gatilho
 * `health_exams_specific_aptitudes_examiner_change`). Comparação no banco, na precisão dele.
 */
const countsForExam = (doctorId: string | null) =>
  doctorId === null
    ? sql<boolean>`false`
    : sql<boolean>`(${aptitudes.recordedByMedicoId} = ${doctorId} and ${aptitudes.recordedAt} >= coalesce(
        (select max(e.occurred_at) from public.health_exam_specific_aptitude_events e
          where e.org_id = ${aptitudes.orgId} and e.health_exam_id = ${aptitudes.healthExamId}
            and e.kind = 'examiner_changed'),
        '-infinity'::timestamptz))`;

/**
 * Aptidões do exame que valem para o ASO, na transação de quem chama: registradas pelo examinador
 * ATUAL depois da última troca de examinador. Trocado o examinador, as anteriores deixam de contar,
 * inclusive se o examinador voltar a ser o anterior (A → B → A): o examinador avalia de novo.
 */
export async function currentSpecificAptitudesTx(
  tx: TenantTransaction,
  orgId: string,
  exam: { id: string; doctorId: string | null },
): Promise<{ activityCode: string; result: "fit" | "unfit" }[]> {
  if (!exam.doctorId) return [];
  return tx
    .select({ activityCode: aptitudes.activityCode, result: aptitudes.result })
    .from(aptitudes)
    .where(
      and(
        eq(aptitudes.orgId, orgId),
        eq(aptitudes.healthExamId, exam.id),
        countsForExam(exam.doctorId),
      ),
    )
    .orderBy(asc(aptitudes.activityCode));
}

async function listTx(
  tx: TenantTransaction,
  orgId: string,
  exam: { id: string; doctorId: string | null },
): Promise<SpecificAptitudeItem[]> {
  const rows = await tx
    .select({
      row: aptitudes,
      recordedByName: medicos.name,
      counts: countsForExam(exam.doctorId),
    })
    .from(aptitudes)
    .leftJoin(
      medicos,
      and(
        eq(medicos.id, aptitudes.recordedByMedicoId),
        eq(medicos.orgId, aptitudes.orgId),
      ),
    )
    .where(and(eq(aptitudes.orgId, orgId), eq(aptitudes.healthExamId, exam.id)))
    .orderBy(asc(aptitudes.activityCode));
  return rows.map(({ row, recordedByName, counts }) => ({
    ...row,
    recordedAt: row.recordedAt.toISOString(),
    recordedByName: recordedByName ?? null,
    byCurrentExaminer: counts === true,
  }));
}

export async function listSpecificAptitudes(
  ctx: TenantContext,
  examId: string,
): Promise<SpecificAptitudeItem[]> {
  return actorTx(ctx, async (tx) => {
    const exam = await examTx(tx, ctx.tenantId, examId);
    return listTx(tx, ctx.tenantId, exam);
  });
}

/** A conta da sessão é o examinador do exame (identidade verificada)? Só orienta a UI. */
export async function canRecordSpecificAptitudes(
  ctx: TenantContext,
  examId: string,
): Promise<boolean> {
  return actorTx(ctx, async (tx) => {
    const exam = await examTx(tx, ctx.tenantId, examId);
    if (!exam.doctorId) return false;
    return (await actorClinicalMedicoIdsTx(tx, ctx.tenantId)).includes(exam.doctorId);
  });
}

/**
 * O médico examinador do exame, pela conta vinculada (identidade verificada), grava o conjunto das
 * aptidões específicas: o que vier é gravado (só muda a linha que mudou), o que não vier é retirado.
 * Owner, equipe e outros médicos: FORBIDDEN (a RLS e o gatilho repetem a regra, 42501).
 */
export async function replaceSpecificAptitudes(
  ctx: TenantContext,
  examId: string,
  values: SpecificAptitudesValues,
): Promise<SpecificAptitudeItem[]> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.specific_aptitudes.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const exam = await examTx(tx, ctx.tenantId, examId, { lock: true });
        if (!exam.doctorId)
          throw new ValidationError("O exame não tem médico examinador informado.");
        const clinical = await actorClinicalMedicoIdsTx(tx, ctx.tenantId);
        if (!clinical.includes(exam.doctorId))
          throw new ForbiddenError(SPECIFIC_APTITUDE_FORBIDDEN_MESSAGE);
        if (!exam.companyId)
          throw new ValidationError(
            "A empresa onde o exame foi realizado não está comprovada. Confirme a origem antes de registrar as aptidões.",
          );
        const companyId = exam.companyId;
        const doctorId = exam.doctorId;
        const existing = await tx
          .select({
            id: aptitudes.id,
            activityCode: aptitudes.activityCode,
            result: aptitudes.result,
            notes: aptitudes.notes,
            counts: countsForExam(doctorId),
          })
          .from(aptitudes)
          .where(
            and(eq(aptitudes.orgId, ctx.tenantId), eq(aptitudes.healthExamId, exam.id)),
          );
        const wanted = new Set(values.aptitudes.map((a) => a.activityCode));
        for (const row of existing)
          if (!wanted.has(row.activityCode as never))
            await tx
              .delete(aptitudes)
              .where(and(eq(aptitudes.orgId, ctx.tenantId), eq(aptitudes.id, row.id)));
        for (const a of values.aptitudes) {
          const current = existing.find((r) => r.activityCode === a.activityCode);
          if (
            current &&
            current.result === a.result &&
            (current.notes ?? null) === a.notes &&
            current.counts === true
          )
            continue;
          if (current)
            await tx
              .update(aptitudes)
              // Autoria e hora: o gatilho fixa a conta da sessão e o relógio do banco.
              .set({
                result: a.result,
                notes: a.notes,
                recordedBy: ctx.userId,
                recordedByMedicoId: doctorId,
                recordedAt: sql`now()`,
              })
              .where(
                and(eq(aptitudes.orgId, ctx.tenantId), eq(aptitudes.id, current.id)),
              );
          else
            await tx.insert(aptitudes).values({
              orgId: ctx.tenantId,
              companyId,
              healthExamId: exam.id,
              activityCode: a.activityCode,
              result: a.result,
              notes: a.notes,
              recordedBy: ctx.userId,
              recordedByMedicoId: doctorId,
            });
        }
        return listTx(tx, ctx.tenantId, exam);
      }),
  );
}
