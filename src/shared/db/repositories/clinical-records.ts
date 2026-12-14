import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import {
  OWNER_VISIBLE_CLINICAL_ACCESS_ACTIONS,
  type ClinicalAccessBasis,
  type ClinicalAccessEventView,
  type ClinicalNoteView,
  type ClinicalRecordView,
  type WorkRestrictionValues,
  type WorkRestrictionView,
} from "@/shared/domains/medicine/clinical-record";
import { NotFoundError } from "@/shared/errors/not-found-error";

import { withOrg, type TenantTransaction } from "../with-org";
import {
  clinicalRecordAccessEvents as accessEvents,
  healthExamClinicalNotes as clinicalNotes,
  healthExamWorkRestrictions as workRestrictions,
} from "../schema/clinical-records";
import { healthExams } from "../schema/health-exams";
import { medicos } from "../schema/medicos";
import type { ExaminerClinicalRecordView } from "@/shared/domains/medicine/aso-clinical-record";
import { auditedTenantWrite } from "./audited-write";
import { examinerNoteAtTx } from "./examiner-clinical-record";
import { actorClinicalMedicoIdsTx } from "./clinical-actor";
import { assignmentInForceTodayTx } from "./pcmso-coordinator-in-force";

/** Transação com o ator da sessão: as policies do prontuário conferem o vínculo da conta. */
export async function actorTx<T>(
  ctx: TenantContext,
  fn: (tx: TenantTransaction) => Promise<T>,
) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

const IMMUNIZATION_RECORD_FK_CONSTRAINTS = [
  "fk_immunization_records_employee",
  "fk_immunization_records_company",
];

const CLINICAL_FK_CONSTRAINTS = [
  "fk_health_exam_clinical_notes_exam",
  "fk_health_exam_work_restrictions_exam",
  // NOB-139: área clínica do afastamento barra a cascata da exclusão do funcionário.
  "fk_absence_clinical_notes_absence",
  // NOB-110: dispensa médica de complementar é ato clínico; barra a exclusão do exame (backstop do
  // `hasAsoDocumentsTx`).
  "fk_aso_procedure_waivers_exam",
  // NOB-143: condições crônicas do prontuário barram a exclusão do funcionário e da empresa.
  // NOB-110 (M-03): FK composta por org; a simples fica em base com legado incoerente.
  "fk_employee_chronic_conditions_employee_org",
  "fk_employee_chronic_conditions_employee",
  "fk_employee_chronic_conditions_company",
  // NOB-142: check-ins de fadiga (dado clínico) barram a exclusão do funcionário e da empresa.
  "fk_fatigue_checkins_employee_org",
  "fk_fatigue_checkins_employee",
  "fk_fatigue_checkins_program",
  "fk_fatigue_checkins_version",
  "fk_fatigue_checkin_answers_question",
  // NOB-110 (F2a, 0108): exame, complementar, aptidões, cadeia do ASO, afastamento e acidente não
  // saem por cascata (NR-7 7.6.1 e 7.6.1.1). A mensagem é genérica: não diz qual registro existe.
  "fk_health_exams_employee",
  "fk_health_exams_company",
  "fk_health_exam_procedures_exam",
  "fk_health_exam_specific_aptitudes_exam",
  "fk_health_exam_specific_aptitude_events_exam",
  "fk_aso_documents_company",
  "fk_aso_examiner_conclusions_company",
  "fk_aso_signed_company",
  "fk_aso_deliveries_company",
  "fk_aso_procedure_waivers_company",
  "fk_aso_procedure_reuses_company",
  "fk_aso_external_releases_company",
  "fk_employee_absences_employee",
  "fk_employee_absences_company",
  "fk_accidents_company",
  // NOB-110 (F2d, 0112): complementar sem exame clínico (e, por ele, os recibos de entrega do
  // resultado) não sai por cascata com o funcionário nem com a empresa.
  "fk_standalone_procedures_employee",
  "fk_standalone_procedures_company",
  // NOB-110 (F5a, 0114): meta nominal congelada do cronograma anual (plano aprovado do ciclo).
  "fk_pcmso_schedule_exam_targets_employee",
  // NOB-110 (F6a, 0115): histórico de lotação e avaliação da mudança de riscos (NR-7 7.5.10) ficam
  // sob guarda; o funcionário e a empresa não saem por cascata.
  "fk_employee_assignment_changes_employee",
  "fk_employee_assignment_changes_company",
  "fk_assignment_change_risk_assessments_change",
  // NOB-110 (F6b, 0117): comunicação da Medicina ao PGR fica sob guarda com a empresa.
  "fk_medical_pgr_communications_company",
  // NOB-110 (F6b, 0118): indicação de CAT fica sob guarda com o trabalhador e a empresa.
  "fk_medical_cat_notices_employee",
  "fk_medical_cat_notices_company",
  // NOB-110 (F6b, 0119): termo de transferência de prontuários e sua lista nominal.
  "fk_custody_transfers_company",
  "fk_custody_transfers_from",
  "fk_custody_transfers_to",
  "fk_custody_transfer_items_employee",
  // NOB-110 (F6c2, 0122): registros de imunização (dado de saúde) ficam sob guarda com o
  // trabalhador e a empresa. O requisito por GES é configuração e cai com o GES (CASCADE).
  ...IMMUNIZATION_RECORD_FK_CONSTRAINTS,
];

/**
 * A exclusão esbarrou na FK RESTRICT do prontuário ou da comunicação de restrição (NOB-155)? O RH
 * não lê essas tabelas (RLS), então o banco é quem barra; a aplicação só traduz para IN_USE.
 */
export function isClinicalHistoryFkViolation(error: unknown): boolean {
  return clinicalHistoryFkConstraint(error) !== null;
}

/** A FK barrada é a do registro de imunização (NOB-110 F6c2)? Mensagem própria na exclusão. */
export function isImmunizationRecordFkViolation(error: unknown): boolean {
  const constraint = clinicalHistoryFkConstraint(error);
  return constraint !== null && IMMUNIZATION_RECORD_FK_CONSTRAINTS.includes(constraint);
}

function clinicalHistoryFkConstraint(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    if (typeof current === "object" && current !== null && "code" in current) {
      const { code, constraint_name: constraint } = current as {
        code: unknown;
        constraint_name?: unknown;
      };
      if (
        code === "23503" &&
        typeof constraint === "string" &&
        CLINICAL_FK_CONSTRAINTS.includes(constraint)
      )
        return constraint;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

export type ExamRef = {
  id: string;
  employeeId: string;
  doctorId: string | null;
  companyId: string | null;
};

/** Exame do tenant (a RLS de módulo de `health_exams` também vale). Outro tenant → 404. */
async function examTx(tx: TenantTransaction, orgId: string, examId: string) {
  const [exam] = await tx
    .select({
      id: healthExams.id,
      employeeId: healthExams.employeeId,
      doctorId: healthExams.doctorId,
      companyId: healthExams.companyId,
    })
    .from(healthExams)
    .where(and(eq(healthExams.orgId, orgId), eq(healthExams.id, examId)))
    .limit(1);
  if (!exam) throw new NotFoundError();
  return exam;
}

/**
 * Base do acesso clínico da conta da sessão ao exame: vínculo aberto (NOB-149), médico ativo,
 * associação viva, e o médico é o examinador do exame ou o coordenador com designação em vigor
 * hoje, única (NOB-109), da empresa onde o exame foi realizado (MED-07). Exame sem origem
 * comprovada → só o examinador. Mesma regra das policies (`clinicianFor`).
 */
async function clinicalAccessTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  exam: ExamRef,
): Promise<{ medicoId: string; basis: ClinicalAccessBasis } | null> {
  // NOB-158: só profissionais com identidade verificada (função central do banco).
  const clinical = await actorClinicalMedicoIdsTx(tx, ctx.tenantId);
  if (exam.doctorId && clinical.includes(exam.doctorId))
    return { medicoId: exam.doctorId, basis: "examiner" };
  if (!exam.companyId || clinical.length === 0) return null;
  // Coordenador = designação em vigor hoje e única (NOB-109), não a "aberta".
  const assignment = await assignmentInForceTodayTx(tx, ctx.tenantId, exam.companyId);
  return assignment && clinical.includes(assignment.medicoId)
    ? { medicoId: assignment.medicoId, basis: "coordinator" }
    : null;
}

const DENIED =
  "O prontuário clínico é acessível só ao médico examinador do exame ou ao coordenador do PCMSO da empresa, pela conta vinculada.";

export async function requireClinicalAccessTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  examId: string,
) {
  const exam = await examTx(tx, ctx.tenantId, examId);
  const access = await clinicalAccessTx(tx, ctx, exam);
  if (!access) throw new ForbiddenError(DENIED);
  return { exam, ...access };
}

export async function recordAccessTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  access: { exam: ExamRef; medicoId: string; basis: ClinicalAccessBasis },
  action:
    | "read"
    | "note_added"
    | "restriction_recorded"
    | "chronic_read"
    | "chronic_recorded",
) {
  // Só identificadores e a ação: nenhum conteúdo clínico na trilha.
  await tx.insert(accessEvents).values({
    orgId: ctx.tenantId,
    healthExamId: access.exam.id,
    medicoId: access.medicoId,
    basis: access.basis,
    action,
    actorUserId: ctx.userId,
  });
}

/** A conta da sessão pode abrir o prontuário? Sem registrar acesso (só decide o que a tela mostra). */
export async function getClinicalAccess(
  ctx: TenantContext,
  examId: string,
): Promise<{ allowed: boolean; basis: ClinicalAccessBasis | null }> {
  return actorTx(ctx, async (tx) => {
    const exam = await examTx(tx, ctx.tenantId, examId);
    const access = await clinicalAccessTx(tx, ctx, exam);
    return { allowed: !!access, basis: access?.basis ?? null };
  });
}

async function listNotesTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
): Promise<ClinicalNoteView[]> {
  const rows = await tx
    .select({
      id: clinicalNotes.id,
      origin: clinicalNotes.origin,
      content: clinicalNotes.content,
      authorName: medicos.name,
      authorRegistration: medicos.crm,
      recordedAt: clinicalNotes.recordedAt,
    })
    .from(clinicalNotes)
    .leftJoin(
      medicos,
      and(
        eq(medicos.id, clinicalNotes.authoredByMedicoId),
        eq(medicos.orgId, clinicalNotes.orgId),
      ),
    )
    .where(and(eq(clinicalNotes.orgId, orgId), eq(clinicalNotes.healthExamId, examId)))
    .orderBy(desc(clinicalNotes.recordedAt), desc(clinicalNotes.id));
  return rows.map((r) => ({ ...r, recordedAt: r.recordedAt.toISOString() }));
}

/** Lê o prontuário do exame e registra a leitura na trilha, na mesma transação. */
export async function readClinicalRecord(
  ctx: TenantContext,
  examId: string,
): Promise<ClinicalRecordView> {
  return actorTx(ctx, async (tx) => {
    const access = await requireClinicalAccessTx(tx, ctx, examId);
    await recordAccessTx(tx, ctx, access, "read");
    const examinerRecordAt = await examinerNoteAtTx(tx, ctx.tenantId, examId);
    return {
      basis: access.basis,
      notes: await listNotesTx(tx, ctx.tenantId, examId),
      examinerRecordAt: examinerRecordAt?.toISOString() ?? null,
    };
  });
}

/**
 * NOB-110 (F2b, NR-7 7.6.1; CEM art. 87): o médico examinador do exame já registrou o atendimento
 * no prontuário? A equipe do escritório lê (o ASO do fluxo A depende disso), sem conteúdo, autor
 * nem quantidade de notas: só a existência e a data da primeira nota do examinador atual. Não entra
 * na trilha de acesso ao prontuário (nada do prontuário é aberto). Outro tenant → 404.
 */
export async function getExaminerClinicalRecord(
  ctx: TenantContext,
  examId: string,
): Promise<ExaminerClinicalRecordView> {
  return actorTx(ctx, async (tx) => {
    const exam = await examTx(tx, ctx.tenantId, examId);
    const at = exam.doctorId ? await examinerNoteAtTx(tx, ctx.tenantId, exam.id) : null;
    return {
      examinerRecord: at ? "present" : "missing",
      firstRecordedAt: at?.toISOString() ?? null,
      examinerAssigned: exam.doctorId !== null,
    };
  });
}

/** Nova observação clínica (só inclusão), em nome do médico da conta vinculada. */
export async function addClinicalNote(
  ctx: TenantContext,
  examId: string,
  content: string,
): Promise<ClinicalNoteView> {
  return auditedTenantWrite(ctx.tenantId, "medicine.clinical_notes.write_rejected", () =>
    actorTx(ctx, async (tx) => {
      const access = await requireClinicalAccessTx(tx, ctx, examId);
      const [row] = await tx
        .insert(clinicalNotes)
        .values({
          orgId: ctx.tenantId,
          healthExamId: access.exam.id,
          origin: "clinician",
          content,
          authoredByMedicoId: access.medicoId,
          recordedBy: ctx.userId,
        })
        .returning({ id: clinicalNotes.id });
      await recordAccessTx(tx, ctx, access, "note_added");
      const notes = await listNotesTx(tx, ctx.tenantId, examId);
      return notes.find((n) => n.id === row.id)!;
    }),
  );
}

async function listRestrictionsTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
): Promise<WorkRestrictionView[]> {
  const rows = await tx
    .select({
      id: workRestrictions.id,
      kind: workRestrictions.kind,
      restriction: workRestrictions.restriction,
      authorName: medicos.name,
      recordedAt: workRestrictions.recordedAt,
    })
    .from(workRestrictions)
    .leftJoin(
      medicos,
      and(
        eq(medicos.id, workRestrictions.authoredByMedicoId),
        eq(medicos.orgId, workRestrictions.orgId),
      ),
    )
    .where(
      and(eq(workRestrictions.orgId, orgId), eq(workRestrictions.healthExamId, examId)),
    )
    .orderBy(desc(workRestrictions.recordedAt), desc(workRestrictions.id));
  return rows.map((r) => ({ ...r, recordedAt: r.recordedAt.toISOString() }));
}

/**
 * Comunicações de restrição ao trabalho do exame, da mais recente (vigente) à mais antiga. É o
 * que o RH lê do médico: a restrição funcional, sem diagnóstico.
 */
export async function listWorkRestrictions(
  ctx: TenantContext,
  examId: string,
): Promise<WorkRestrictionView[]> {
  return actorTx(ctx, async (tx) => {
    await examTx(tx, ctx.tenantId, examId);
    return listRestrictionsTx(tx, ctx.tenantId, examId);
  });
}

/** O médico examinador ou coordenador registra (ou retira) a restrição comunicada ao RH. */
export async function recordWorkRestriction(
  ctx: TenantContext,
  examId: string,
  input: WorkRestrictionValues,
): Promise<WorkRestrictionView> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.work_restrictions.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const access = await requireClinicalAccessTx(tx, ctx, examId);
        const [row] = await tx
          .insert(workRestrictions)
          .values({
            orgId: ctx.tenantId,
            healthExamId: access.exam.id,
            kind: input.kind,
            restriction: input.kind === "withdrawal" ? null : input.restriction,
            authoredByMedicoId: access.medicoId,
            recordedBy: ctx.userId,
          })
          .returning({ id: workRestrictions.id });
        await recordAccessTx(tx, ctx, access, "restriction_recorded");
        const rows = await listRestrictionsTx(tx, ctx.tenantId, examId);
        return rows.find((r) => r.id === row.id)!;
      }),
  );
}

/** Trilha de acesso ao prontuário do exame (sem conteúdo clínico). O servidor limita ao owner. */
export async function listClinicalAccessEvents(
  ctx: TenantContext,
  examId: string,
): Promise<ClinicalAccessEventView[]> {
  return actorTx(ctx, async (tx) => {
    await examTx(tx, ctx.tenantId, examId);
    const rows = await tx
      .select({
        id: accessEvents.id,
        action: accessEvents.action,
        basis: accessEvents.basis,
        medicoName: medicos.name,
        occurredAt: accessEvents.occurredAt,
      })
      .from(accessEvents)
      .leftJoin(
        medicos,
        and(eq(medicos.id, accessEvents.medicoId), eq(medicos.orgId, accessEvents.orgId)),
      )
      .where(
        and(
          eq(accessEvents.orgId, ctx.tenantId),
          eq(accessEvents.healthExamId, examId),
          // NOB-143: a trilha do owner não distingue condições crônicas (a RLS também esconde).
          inArray(accessEvents.action, OWNER_VISIBLE_CLINICAL_ACCESS_ACTIONS),
        ),
      )
      .orderBy(desc(accessEvents.occurredAt), desc(accessEvents.id))
      .limit(200);
    return rows.map((r) => ({
      ...r,
      action: r.action as ClinicalAccessEventView["action"],
      occurredAt: r.occurredAt.toISOString(),
    }));
  });
}
