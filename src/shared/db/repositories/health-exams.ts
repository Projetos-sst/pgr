import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import {
  EMPLOYEE_CHANGE_MESSAGE,
  EXAM_TYPES,
  EXAM_TYPE_LABELS,
  type ExamType,
  type HealthExamListItem,
  type HealthExamValues,
} from "@/shared/domains/pgr/health-exams";
import type { LatestExam } from "@/shared/domains/medicine/employees";
import {
  admissionalTiming,
  type AdmissionalTiming,
} from "@/shared/domains/medicine/nr7-schedule-rules";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";

import { EntityInUseError } from "@/shared/errors/entity-in-use-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { withOrg, type TenantTransaction } from "../with-org";
import { asoExaminerConclusions } from "../schema/aso-documents";
import {
  healthExams,
  healthRecordLifecycleEvents,
  type HealthExamRecord,
  type HealthRecordLifecycleEvent,
} from "../schema/health-exams";
import { employees } from "../schema/employees";
import { medicos } from "../schema/medicos";
import { auditedTenantWrite } from "./audited-write";
import { hasAsoDocumentsTx, lockExamForLifecycleTx } from "./aso";
import { assertCompanyModuleTx } from "./company-modules";

export const EXAM_DOCTOR_NOT_PHYSICIAN_MESSAGE =
  "O médico responsável pelo exame precisa ser médico (CRM). Psicólogos e outros profissionais não podem ser o responsável pelo exame ocupacional.";

// A FK (employee/medico) é por PK global e o check de FK do Postgres ignora RLS —
// então validamos na aplicação que o funcionário e o médico pertencem AO TENANT.
// Referência inexistente/cross-tenant → FK_NOT_FOUND (espelho de action-plans).
async function assertRefsInTenant(
  tx: Parameters<Parameters<typeof withOrg>[1]>[0],
  orgId: string,
  input: HealthExamValues,
): Promise<{ companyId: string }> {
  const [emp] = await tx
    .select({ id: employees.id, companyId: employees.companyId })
    .from(employees)
    .where(and(eq(employees.orgId, orgId), eq(employees.id, input.employeeId)))
    .limit(1);
  if (!emp)
    throw new ReferenceNotFoundError("Funcionário não encontrado neste escritório.");
  await assertCompanyModuleTx(tx, orgId, emp.companyId, "medicine");

  if (input.doctorId) {
    const [doc] = await tx
      .select({ id: medicos.id, profession: medicos.profession })
      .from(medicos)
      .where(and(eq(medicos.orgId, orgId), eq(medicos.id, input.doctorId)))
      .limit(1);
    if (!doc) throw new ReferenceNotFoundError("Médico não encontrado neste escritório.");
    // O responsável pelo exame ocupacional é médico (CRM): psicólogo não entra aqui (MED-01).
    if (doc.profession !== "physician")
      throw new ValidationError(EXAM_DOCTOR_NOT_PHYSICIAN_MESSAGE);
  }
  return { companyId: emp.companyId };
}

/**
 * Colunas que a aplicação lê do exame. A coluna desativada `notes` (NOB-155) fica de fora: as
 * observações clínicas vivem no prontuário segregado.
 */
const examColumns = {
  id: healthExams.id,
  orgId: healthExams.orgId,
  employeeId: healthExams.employeeId,
  companyId: healthExams.companyId,
  companyOrigin: healthExams.companyOrigin,
  companyOriginConfirmedBy: healthExams.companyOriginConfirmedBy,
  companyOriginConfirmedAt: healthExams.companyOriginConfirmedAt,
  companyOriginNote: healthExams.companyOriginNote,
  doctorId: healthExams.doctorId,
  examType: healthExams.examType,
  performedAt: healthExams.performedAt,
  validUntil: healthExams.validUntil,
  aptitude: healthExams.aptitude,
  clinicalExamModality: healthExams.clinicalExamModality,
  certificatePath: healthExams.certificatePath,
  annulledAt: healthExams.annulledAt,
  annulledBy: healthExams.annulledBy,
  annulmentReason: healthExams.annulmentReason,
  createdAt: healthExams.createdAt,
  updatedAt: healthExams.updatedAt,
} satisfies Record<keyof HealthExamRecord, unknown>;

/**
 * Exame ativo (NOB-110, F2a): registro não anulado. Predicado único dos leitores de fluxo ativo
 * (cronograma, painel, relatórios, retorno de afastamento, fadiga, eSocial, ASO). O histórico do
 * médico (medicos) e o prontuário continuam vendo o exame anulado.
 */
export function activeHealthExam(): SQL {
  return isNull(healthExams.annulledAt);
}

export const EXAM_ANNULLED_EDIT_MESSAGE =
  "O registro deste exame foi anulado e não é editado. Só o administrador do escritório reativa o registro.";

export const REINSTATE_OWNER_ONLY_MESSAGE =
  "Somente o administrador do escritório reativa o registro anulado de um exame.";

export const EXAMINER_REQUIRED_MESSAGE =
  "O exame já tem prévia de ASO, ASO assinado ou confirmação do médico examinador: o médico responsável não pode ser removido. Para corrigir, escolha o médico certo.";

/** Exame com prévia ou ASO assinado arquivado, ou com confirmação do examinador registrada. */
async function hasExaminerRecordsTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
): Promise<boolean> {
  if (await hasAsoDocumentsTx(tx, orgId, { examId })) return true;
  const rows = await tx
    .select({ id: asoExaminerConclusions.id })
    .from(asoExaminerConclusions)
    .where(
      and(
        eq(asoExaminerConclusions.orgId, orgId),
        eq(asoExaminerConclusions.healthExamId, examId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export type ListHealthExamsParams = PageParams & {
  search?: string;
  examType?: ExamType;
  employeeId?: string;
  /**
   * Empresa ATUAL do funcionário (`employees.company_id`). A empresa onde o exame foi realizado
   * (`health_exams.company_id`, MED-07) é usada pelo ASO.
   */
  companyId?: string;
  /** Inclui os registros anulados (NOB-110, F2a). Padrão: só os ativos. */
  includeAnnulled?: boolean;
};

export async function listHealthExams(
  orgId: string,
  params: ListHealthExamsParams = {},
): Promise<Paginated<HealthExamListItem>> {
  const { limit, offset } = resolvePageParams(params);
  const search = params.search?.trim();
  const filters: SQL[] = [eq(healthExams.orgId, orgId)];
  if (search) {
    // "Buscar por funcionário ou exame": nome do funcionário OU rótulo do tipo de
    // exame (ex.: "periódico" → exames periodic). Sem PII adicional exposta.
    const term = `%${search}%`;
    const needle = search.toLowerCase();
    const matchedTypes = EXAM_TYPES.filter((t) =>
      EXAM_TYPE_LABELS[t].toLowerCase().includes(needle),
    );
    filters.push(
      matchedTypes.length > 0
        ? or(
            ilike(employees.fullName, term),
            inArray(healthExams.examType, [...matchedTypes]),
          )!
        : ilike(employees.fullName, term),
    );
  }
  if (params.examType) filters.push(eq(healthExams.examType, params.examType));
  // Filtros SOMADOS a org_id: ID de outro tenant → lista vazia, nunca vazamento.
  // O innerJoin(employees) da lista e da contagem serve ao filtro por empresa.
  if (params.employeeId) filters.push(eq(healthExams.employeeId, params.employeeId));
  if (params.companyId) filters.push(eq(employees.companyId, params.companyId));
  if (!params.includeAnnulled) filters.push(activeHealthExam());
  const where = and(...filters);

  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select({
        id: healthExams.id,
        employeeId: healthExams.employeeId,
        employeeName: employees.fullName,
        doctorId: healthExams.doctorId,
        doctorName: medicos.name,
        examType: healthExams.examType,
        performedAt: healthExams.performedAt,
        validUntil: healthExams.validUntil,
        aptitude: healthExams.aptitude,
        annulledAt: healthExams.annulledAt,
      })
      .from(healthExams)
      .innerJoin(employees, eq(employees.id, healthExams.employeeId))
      .leftJoin(medicos, eq(medicos.id, healthExams.doctorId))
      .where(where)
      .orderBy(desc(healthExams.performedAt))
      .limit(limit)
      .offset(offset);
    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(healthExams)
      .innerJoin(employees, eq(employees.id, healthExams.employeeId))
      .where(where);
    return { rows, total };
  });
}

/**
 * Exame mais recente de cada funcionário (`DISTINCT ON`, sem N+1), com desempate
 * determinístico por `created_at`. Só os campos de `LatestExam` — sem `notes` nem
 * `certificatePath`. A RLS RESTRICTIVE `health_exams_module_access` já esconde
 * exames de empresas sem Medicina.
 */
export async function listLatestHealthExamsByEmployee(
  orgId: string,
  employeeIds: readonly string[],
): Promise<Array<{ employeeId: string } & LatestExam>> {
  const ids = [...new Set(employeeIds)];
  if (ids.length === 0) return [];
  return withOrg(orgId, (tx) =>
    tx
      .selectDistinctOn([healthExams.employeeId], {
        employeeId: healthExams.employeeId,
        examType: healthExams.examType,
        performedAt: healthExams.performedAt,
        validUntil: healthExams.validUntil,
        aptitude: healthExams.aptitude,
      })
      .from(healthExams)
      .where(
        and(
          eq(healthExams.orgId, orgId),
          inArray(healthExams.employeeId, ids),
          activeHealthExam(),
        ),
      )
      .orderBy(
        healthExams.employeeId,
        desc(healthExams.performedAt),
        desc(healthExams.createdAt),
      ),
  );
}

/** Exame com o momento do admissional em relação à admissão (NOB-110, F6a; NR-7 7.5.8 I). */
export type HealthExamDetail = HealthExamRecord & {
  /** Só no exame admissional; `null` nos demais tipos. Aviso, nunca bloqueio. */
  admissionalTiming: AdmissionalTiming | null;
};

export async function getHealthExamById(
  orgId: string,
  id: string,
): Promise<HealthExamDetail | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({ ...examColumns, admissionDate: employees.admissionDate })
      .from(healthExams)
      .leftJoin(
        employees,
        and(
          eq(employees.id, healthExams.employeeId),
          eq(employees.orgId, healthExams.orgId),
        ),
      )
      .where(and(eq(healthExams.orgId, orgId), eq(healthExams.id, id)))
      .limit(1);
    if (!row) return null;
    const { admissionDate, ...exam } = row;
    return {
      ...exam,
      admissionalTiming:
        exam.examType === "admissional"
          ? admissionalTiming({ admissionDate, performedAt: exam.performedAt })
          : null,
    };
  });
}

export async function createHealthExam(
  orgId: string,
  input: HealthExamValues,
): Promise<HealthExamRecord> {
  return auditedTenantWrite(orgId, "pgr.health-exams.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      // Empresa do exame = vínculo atual do funcionário no servidor (MED-07), nunca do cliente.
      const { companyId } = await assertRefsInTenant(tx, orgId, input);
      const [row] = await tx
        .insert(healthExams)
        .values({
          orgId,
          companyId,
          companyOrigin: "registered",
          employeeId: input.employeeId,
          doctorId: input.doctorId ?? null,
          examType: input.examType,
          performedAt: input.performedAt,
          validUntil: input.validUntil ?? null,
          aptitude: input.aptitude,
          clinicalExamModality: input.clinicalExamModality,
          certificatePath: input.certificatePath ?? null,
        })
        .returning(examColumns);
      return row;
    }),
  );
}

export async function updateHealthExam(
  orgId: string,
  id: string,
  input: HealthExamValues,
): Promise<HealthExamRecord | null> {
  return auditedTenantWrite(orgId, "pgr.health-exams.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      // Identidade do exame: o funcionário não muda na edição. Lê o exame (org +
      // RLS: empresa sem Medicina → invisível → NOT_FOUND) antes de olhar o
      // funcionário pedido, para não revelar nada sobre ele.
      const [current] = await tx
        .select({
          employeeId: healthExams.employeeId,
          doctorId: healthExams.doctorId,
          annulledAt: healthExams.annulledAt,
        })
        .from(healthExams)
        .where(and(eq(healthExams.orgId, orgId), eq(healthExams.id, id)))
        .limit(1)
        .for("update");
      if (!current) return null;
      // Exame anulado não é editado (gatilho health_exams_annulment_freeze, 0108).
      if (current.annulledAt) throw new ValidationError(EXAM_ANNULLED_EDIT_MESSAGE);
      if (current.employeeId !== input.employeeId) {
        throw new ValidationError(EMPLOYEE_CHANGE_MESSAGE);
      }
      // Apagar o examinador de exame com prévia, ASO assinado ou confirmação do examinador
      // desfaz a autoria do que já foi documentado. Trocar por outro médico continua permitido.
      if (
        current.doctorId &&
        !input.doctorId &&
        (await hasExaminerRecordsTx(tx, orgId, id))
      )
        throw new ValidationError(EXAMINER_REQUIRED_MESSAGE);
      await assertRefsInTenant(tx, orgId, input);
      const [row] = await tx
        .update(healthExams)
        .set({
          doctorId: input.doctorId ?? null,
          examType: input.examType,
          performedAt: input.performedAt,
          validUntil: input.validUntil ?? null,
          aptitude: input.aptitude,
          clinicalExamModality: input.clinicalExamModality,
          certificatePath: input.certificatePath ?? null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(healthExams.orgId, orgId),
            eq(healthExams.id, id),
            eq(healthExams.employeeId, current.employeeId),
          ),
        )
        .returning(examColumns);
      return row ?? null;
    }),
  );
}

// ── Anulação auditada (NOB-110, F2a) ─────────────────────────────────────────
// O exame é prontuário (NR-7 7.6.1 e 7.6.1.1): não há DELETE para o app (REVOKE na 0108). A correção
// é um evento só de inclusão em `health_record_lifecycle_events`; o gatilho do banco confere o
// estado (D2.6) e aplica `annulled_*`. A transação trava o exame pelo mesmo protocolo do ASO (F1).

export type HealthExamLifecycleAction = "annulled" | "reinstated";

async function recordLifecycleEvent(
  ctx: TenantContext,
  examId: string,
  action: HealthExamLifecycleAction,
  reason: string,
): Promise<HealthRecordLifecycleEvent> {
  if (action === "reinstated" && ctx.role !== "owner")
    throw new ForbiddenError(REINSTATE_OWNER_ONLY_MESSAGE);
  return auditedTenantWrite(ctx.tenantId, "pgr.health-exams.write_rejected", async () => {
    try {
      return await withOrg(ctx.tenantId, async (tx) => {
        await tx.execute(
          sql`select set_config('app.current_actor', ${ctx.userId}, true)`,
        );
        const exam = await lockExamForLifecycleTx(tx, ctx.tenantId, examId);
        const [event] = await tx
          .insert(healthRecordLifecycleEvents)
          .values({
            orgId: ctx.tenantId,
            companyId: exam.companyId,
            entityType: "health_exam",
            entityId: exam.id,
            action,
            reason,
            actorUserId: ctx.userId,
          })
          .returning();
        return event;
      });
    } catch (error) {
      throw lifecycleRejected(error);
    }
  });
}

export function annulHealthExam(ctx: TenantContext, examId: string, reason: string) {
  return recordLifecycleEvent(ctx, examId, "annulled", reason);
}

export function reinstateHealthExam(ctx: TenantContext, examId: string, reason: string) {
  return recordLifecycleEvent(ctx, examId, "reinstated", reason);
}

/** Histórico de anulação/reativação do exame (mais antigo primeiro). Exame invisível → null. */
export async function listHealthExamLifecycleEvents(
  orgId: string,
  examId: string,
): Promise<HealthRecordLifecycleEvent[] | null> {
  return withOrg(orgId, async (tx) => {
    const [exam] = await tx
      .select({ id: healthExams.id })
      .from(healthExams)
      .where(and(eq(healthExams.orgId, orgId), eq(healthExams.id, examId)))
      .limit(1);
    if (!exam) return null;
    return tx
      .select()
      .from(healthRecordLifecycleEvents)
      .where(
        and(
          eq(healthRecordLifecycleEvents.orgId, orgId),
          eq(healthRecordLifecycleEvents.entityType, "health_exam"),
          eq(healthRecordLifecycleEvents.entityId, examId),
        ),
      )
      .orderBy(
        asc(healthRecordLifecycleEvents.occurredAt),
        asc(healthRecordLifecycleEvents.id),
      );
  });
}

/** Erros do gatilho e da RLS da anulação → erros de domínio (mensagem do banco, sem dado clínico). */
function lifecycleRejected(error: unknown): unknown {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    const e = current as { code?: string; constraint_name?: string; message?: string };
    if (e.code === "23514" && e.constraint_name === "health_exam_annul_blocked")
      return new EntityInUseError(e.message);
    if (e.code === "23514" && e.constraint_name === "health_exam_reinstate_blocked")
      return new ValidationError(e.message ?? "O registro do exame não está anulado.");
    // RLS da tabela de eventos: papel sem permissão para a ação (ex.: colaborador reativando).
    if (e.code === "42501") return new ForbiddenError();
    current = (current as { cause?: unknown }).cause;
  }
  return error;
}
