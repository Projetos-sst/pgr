import "server-only";

import { and, asc, count, desc, eq, isNull, sql, type SQL } from "drizzle-orm";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { procedureLabel } from "@/shared/domains/medicine/aso";
import {
  buildResultReceiptContent,
  resultReceiptContentHash,
} from "@/shared/domains/medicine/result-receipt-content";
import {
  receiptOccurredAtProblem,
  RESULT_ALREADY_DELIVERED_MESSAGE,
  RESULT_PENDING_DELIVERY_MESSAGE,
  STANDALONE_ANNULLED_MESSAGE,
  summarizeStandaloneProcedure,
  type ResultReceiptEvidenceKindValue,
  type ResultReceiptInput,
  type StandaloneProcedureState,
  type StandaloneProcedureSummary,
  type StandaloneProcedureUpdate,
  type StandaloneProcedureValues,
} from "@/shared/domains/medicine/standalone-procedures";
import { DuplicateError } from "@/shared/errors/duplicate-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";

import { withOrg, type TenantTransaction } from "../with-org";
import { clinics } from "../schema/clinics";
import { companies } from "../schema/companies";
import { employees } from "../schema/employees";
import {
  healthRecordLifecycleEvents,
  type HealthRecordLifecycleEvent,
} from "../schema/health-exams";
import {
  complementaryResultReceipts as receipts,
  standaloneComplementaryProcedures as procedures,
  type ComplementaryResultReceipt,
  type StandaloneComplementaryProcedure,
} from "../schema/standalone-procedures";
import { auditedTenantWrite } from "./audited-write";
import { assertCompanyModuleTx } from "./company-modules";

/**
 * Complementar sem exame clínico e recibo de entrega do resultado (NOB-110, F2d; NR-7 7.5.19.3).
 * Tudo em `withOrg` com o ator da sessão (as policies conferem a autoria). Nada daqui lê ou grava
 * resultado, interpretação ou aptidão (não existem nestas tabelas). Não toca o exame, o ASO, a
 * readiness, as impressões digitais nem o protocolo de trava do exame: a trava é a da linha do
 * avulso (`FOR UPDATE`).
 */

async function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

/** Pedido/entrega/correção vigente: o registro não foi corrigido por um `voided`. */
const notVoided = (alias: string) =>
  sql.raw(
    `not exists (select 1 from public.complementary_result_receipts v where v.org_id = ${alias}.org_id and v.voids_id = ${alias}.id)`,
  );

/**
 * Situação derivada em SQL, espelho de `summarizeStandaloneProcedure` (mesma precedência), para o
 * filtro da listagem. Teste de integração confere lista × detalhe.
 */
const STATE_SQL: SQL<StandaloneProcedureState> = sql<StandaloneProcedureState>`(case
  when "standalone_complementary_procedures"."annulled_at" is not null then 'annulled'
  when "standalone_complementary_procedures"."result_status" = 'pending' then 'pending_result'
  when exists (select 1 from public.complementary_result_receipts q
    where q.org_id = "standalone_complementary_procedures"."org_id"
      and q.procedure_id = "standalone_complementary_procedures"."id"
      and q.kind = 'physical_copy_requested' and ${notVoided("q")}
      and not exists (select 1 from public.complementary_result_receipts d
        where d.org_id = q.org_id and d.procedure_id = q.procedure_id and d.kind = 'delivered'
          and d.method = 'physical_copy' and d.occurred_at >= q.occurred_at and ${notVoided("d")}))
    then 'physical_copy_requested'
  when exists (select 1 from public.complementary_result_receipts d
    where d.org_id = "standalone_complementary_procedures"."org_id"
      and d.procedure_id = "standalone_complementary_procedures"."id"
      and d.kind = 'delivered' and d.evidence_kind = 'signed_receipt' and ${notVoided("d")})
    then 'delivered_proven'
  when exists (select 1 from public.complementary_result_receipts d
    where d.org_id = "standalone_complementary_procedures"."org_id"
      and d.procedure_id = "standalone_complementary_procedures"."id"
      and d.kind = 'delivered' and ${notVoided("d")})
    then 'delivered_registered'
  else 'awaiting_delivery' end)`;

export type StandaloneProcedureListParams = PageParams & {
  employeeId?: string;
  companyId?: string;
  status?: StandaloneProcedureState;
  includeAnnulled?: boolean;
};

export type StandaloneProcedureListItem = {
  id: string;
  companyId: string;
  companyName: string;
  employeeId: string;
  employeeName: string;
  procedureCode: string;
  otherDescription: string | null;
  procedureName: string;
  performedAt: string;
  resultStatus: "pending" | "available";
  resultAvailableOn: string | null;
  annulledAt: string | null;
  state: StandaloneProcedureState;
};

/** Avulsos do tenant (empresas com Medicina, pela RLS), do mais recente ao mais antigo. */
export async function listStandaloneProcedures(
  ctx: TenantContext,
  params: StandaloneProcedureListParams = {},
): Promise<Paginated<StandaloneProcedureListItem>> {
  const { limit, offset } = resolvePageParams(params);
  return actorTx(ctx, async (tx) => {
    const filters: SQL[] = [eq(procedures.orgId, ctx.tenantId)];
    if (params.employeeId) filters.push(eq(procedures.employeeId, params.employeeId));
    if (params.companyId) filters.push(eq(procedures.companyId, params.companyId));
    if (params.status) filters.push(sql`${STATE_SQL} = ${params.status}`);
    if (!params.includeAnnulled && params.status !== "annulled")
      filters.push(isNull(procedures.annulledAt));
    const where = and(...filters);
    const rows = await tx
      .select({
        id: procedures.id,
        companyId: procedures.companyId,
        companyName: companies.razaoSocial,
        employeeId: procedures.employeeId,
        employeeName: employees.fullName,
        procedureCode: procedures.procedureCode,
        otherDescription: procedures.otherDescription,
        performedAt: procedures.performedAt,
        resultStatus: procedures.resultStatus,
        resultAvailableOn: procedures.resultAvailableOn,
        annulledAt: procedures.annulledAt,
        state: STATE_SQL,
      })
      .from(procedures)
      .innerJoin(
        employees,
        and(
          eq(employees.id, procedures.employeeId),
          eq(employees.orgId, procedures.orgId),
        ),
      )
      .innerJoin(
        companies,
        and(
          eq(companies.id, procedures.companyId),
          eq(companies.orgId, procedures.orgId),
        ),
      )
      .where(where)
      .orderBy(
        desc(procedures.performedAt),
        desc(procedures.createdAt),
        asc(procedures.id),
      )
      .limit(limit)
      .offset(offset);
    const [{ total }] = await tx.select({ total: count() }).from(procedures).where(where);
    return {
      rows: rows.map((r) => ({
        ...r,
        companyName: r.companyName ?? "",
        procedureName: procedureLabel(r.procedureCode, r.otherDescription),
        annulledAt: r.annulledAt ? r.annulledAt.toISOString() : null,
      })),
      total,
    };
  });
}

/**
 * Linha do avulso do tenant. Invisível → NOT_FOUND. Com `lock` (escritas), o registro não anulado
 * é travado (`FOR UPDATE`); o anulado volta sem trava (só muda pelo evento de ciclo de vida, e
 * quem chama recusa a escrita). `FOR UPDATE` passa pela policy de alteração (`annulled_at is
 * null`): se o registro foi anulado entre as duas leituras, a escrita é recusada como anulada.
 */
async function findProcedureTx(
  tx: TenantTransaction,
  orgId: string,
  id: string,
  { lock = false } = {},
): Promise<StandaloneComplementaryProcedure> {
  const byId = and(eq(procedures.orgId, orgId), eq(procedures.id, id));
  const [row] = await tx.select().from(procedures).where(byId).limit(1);
  if (!row) throw new NotFoundError();
  await assertCompanyModuleTx(tx, orgId, row.companyId, "medicine");
  if (!lock || row.annulledAt) return row;
  const [locked] = await tx.select().from(procedures).where(byId).limit(1).for("update");
  if (!locked) throw new ValidationError(STANDALONE_ANNULLED_MESSAGE);
  return locked;
}

/** Registro do recibo sem o caminho do comprovante (que nunca sai do servidor) e sem o retrato. */
export type ResultReceiptItem = Omit<
  ComplementaryResultReceipt,
  "evidencePath" | "content" | "occurredAt" | "recordedAt"
> & {
  occurredAt: string;
  recordedAt: string;
  hasEvidence: boolean;
};

function toReceiptItem(row: ComplementaryResultReceipt): ResultReceiptItem {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { evidencePath, content, ...rest } = row;
  return {
    ...rest,
    occurredAt: row.occurredAt.toISOString(),
    recordedAt: row.recordedAt.toISOString(),
    hasEvidence: evidencePath !== null,
  };
}

async function receiptsOfTx(
  tx: TenantTransaction,
  orgId: string,
  procedureId: string,
): Promise<ComplementaryResultReceipt[]> {
  return tx
    .select()
    .from(receipts)
    .where(and(eq(receipts.orgId, orgId), eq(receipts.procedureId, procedureId)))
    .orderBy(asc(receipts.recordedAt), asc(receipts.id));
}

function summaryOf(
  procedure: Pick<StandaloneComplementaryProcedure, "resultStatus" | "annulledAt">,
  rows: readonly ComplementaryResultReceipt[],
): StandaloneProcedureSummary {
  return summarizeStandaloneProcedure(
    { resultStatus: procedure.resultStatus, annulled: procedure.annulledAt !== null },
    rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      method: r.method,
      occurredAt: r.occurredAt.toISOString(),
      evidenceKind: r.evidenceKind,
      voidsId: r.voidsId,
    })),
  );
}

export type StandaloneProcedureDetail = Omit<
  StandaloneComplementaryProcedure,
  "createdAt" | "updatedAt" | "annulledAt"
> & {
  createdAt: string;
  updatedAt: string;
  annulledAt: string | null;
  companyName: string;
  employeeName: string;
  clinicName: string | null;
  procedureName: string;
  summary: StandaloneProcedureSummary;
  receipts: ResultReceiptItem[];
};

export async function getStandaloneProcedure(
  ctx: TenantContext,
  id: string,
): Promise<StandaloneProcedureDetail> {
  return actorTx(ctx, async (tx) => {
    const row = await findProcedureTx(tx, ctx.tenantId, id);
    const [names] = await tx
      .select({ employeeName: employees.fullName, companyName: companies.razaoSocial })
      .from(employees)
      .innerJoin(
        companies,
        and(eq(companies.id, row.companyId), eq(companies.orgId, ctx.tenantId)),
      )
      .where(and(eq(employees.orgId, ctx.tenantId), eq(employees.id, row.employeeId)))
      .limit(1);
    const clinic = row.clinicId
      ? (
          await tx
            .select({ name: clinics.name })
            .from(clinics)
            .where(and(eq(clinics.orgId, ctx.tenantId), eq(clinics.id, row.clinicId)))
            .limit(1)
        )[0]
      : undefined;
    const rows = await receiptsOfTx(tx, ctx.tenantId, row.id);
    return {
      ...row,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      annulledAt: row.annulledAt ? row.annulledAt.toISOString() : null,
      companyName: names?.companyName ?? "",
      employeeName: names?.employeeName ?? "",
      clinicName: clinic?.name ?? null,
      procedureName: procedureLabel(row.procedureCode, row.otherDescription),
      summary: summaryOf(row, rows),
      receipts: rows.map(toReceiptItem),
    };
  });
}

async function assertClinicTx(tx: TenantTransaction, orgId: string, clinicId: string) {
  const [clinic] = await tx
    .select({ id: clinics.id })
    .from(clinics)
    .where(and(eq(clinics.orgId, orgId), eq(clinics.id, clinicId)))
    .limit(1);
  if (!clinic)
    throw new ReferenceNotFoundError("Clínica não encontrada neste escritório.");
}

export const STANDALONE_DUPLICATE_MESSAGE =
  "Este complementar já está registrado para o trabalhador nesta data.";

/** Erros do banco do avulso → erros de domínio (mensagem do banco, sem dado clínico). */
function procedureRejected(error: unknown): unknown {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    const e = current as { code?: string; constraint_name?: string; message?: string };
    if (e.code === "23505" && e.constraint_name === "uq_standalone_procedures_active")
      return new DuplicateError(STANDALONE_DUPLICATE_MESSAGE);
    if (
      e.code === "23514" &&
      typeof e.constraint_name === "string" &&
      e.constraint_name.startsWith("standalone_procedure")
    )
      return new ValidationError(e.message ?? "Alteração recusada.");
    if (e.code === "42501")
      return new ForbiddenError(
        "Registro recusado pelo banco: só a equipe do escritório registra e altera o complementar.",
      );
    current = (current as { cause?: unknown }).cause;
  }
  return error;
}

/**
 * Registra o complementar sem exame clínico. A empresa é a do trabalhador hoje (gravada pelo
 * servidor, nunca do cliente) e precisa ter Medicina. Não cria exame, ASO nem aptidão.
 */
export async function createStandaloneProcedure(
  ctx: TenantContext,
  values: StandaloneProcedureValues,
): Promise<StandaloneComplementaryProcedure> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.standalone_procedure.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const [employee] = await tx
          .select({ id: employees.id, companyId: employees.companyId })
          .from(employees)
          .where(
            and(eq(employees.orgId, ctx.tenantId), eq(employees.id, values.employeeId)),
          )
          .limit(1);
        if (!employee)
          throw new ReferenceNotFoundError(
            "Funcionário não encontrado neste escritório.",
          );
        await assertCompanyModuleTx(tx, ctx.tenantId, employee.companyId, "medicine");
        if (values.clinicId) await assertClinicTx(tx, ctx.tenantId, values.clinicId);
        try {
          const [row] = await tx
            .insert(procedures)
            .values({
              orgId: ctx.tenantId,
              companyId: employee.companyId,
              employeeId: employee.id,
              procedureCode: values.code,
              otherDescription: values.otherDescription ?? null,
              performedAt: values.performedAt,
              resultStatus: values.resultStatus,
              resultAvailableOn: values.resultAvailableOn ?? null,
              clinicId: values.clinicId ?? null,
              createdBy: ctx.userId,
              updatedBy: ctx.userId,
            })
            .returning();
          return row;
        } catch (error) {
          throw procedureRejected(error);
        }
      }),
  );
}

function hasEffectiveDelivery(rows: readonly ComplementaryResultReceipt[]): boolean {
  const voided = new Set(rows.filter((r) => r.kind === "voided").map((r) => r.voidsId));
  return rows.some((r) => r.kind === "delivered" && !voided.has(r.id));
}

/**
 * Altera a situação do resultado (com a data) e a clínica. `clinicId` ausente mantém a clínica;
 * `null` remove. Anulado não é editado; depois de uma entrega vigente, a situação e a data do
 * resultado não mudam (o banco confere de novo).
 */
export async function updateStandaloneProcedure(
  ctx: TenantContext,
  id: string,
  values: StandaloneProcedureUpdate,
): Promise<StandaloneComplementaryProcedure> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.standalone_procedure.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const current = await findProcedureTx(tx, ctx.tenantId, id, { lock: true });
        if (current.annulledAt) throw new ValidationError(STANDALONE_ANNULLED_MESSAGE);
        const availableOn = values.resultAvailableOn ?? null;
        if (availableOn && availableOn < current.performedAt)
          throw new ValidationError(
            "O resultado não pode ficar disponível antes da realização do exame.",
          );
        const resultChanged =
          values.resultStatus !== current.resultStatus ||
          availableOn !== current.resultAvailableOn;
        if (
          resultChanged &&
          hasEffectiveDelivery(await receiptsOfTx(tx, ctx.tenantId, current.id))
        )
          throw new ValidationError(RESULT_ALREADY_DELIVERED_MESSAGE);
        if (values.clinicId) await assertClinicTx(tx, ctx.tenantId, values.clinicId);
        try {
          const [row] = await tx
            .update(procedures)
            .set({
              resultStatus: values.resultStatus,
              resultAvailableOn: availableOn,
              ...(values.clinicId !== undefined ? { clinicId: values.clinicId } : {}),
              updatedBy: ctx.userId,
              updatedAt: new Date(),
            })
            .where(and(eq(procedures.orgId, ctx.tenantId), eq(procedures.id, current.id)))
            .returning();
          if (!row) throw new NotFoundError();
          return row;
        } catch (error) {
          throw procedureRejected(error);
        }
      }),
  );
}

/**
 * Anula o avulso (no lugar do DELETE), com motivo: evento só de inclusão em
 * `health_record_lifecycle_events` (0108); o gatilho aplica `annulled_*`. Os recibos ficam.
 */
export async function annulStandaloneProcedure(
  ctx: TenantContext,
  id: string,
  reason: string,
): Promise<HealthRecordLifecycleEvent> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.standalone_procedure.annul_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const current = await findProcedureTx(tx, ctx.tenantId, id, { lock: true });
        if (current.annulledAt)
          throw new ValidationError("O registro do complementar já está anulado.");
        try {
          const [event] = await tx
            .insert(healthRecordLifecycleEvents)
            .values({
              orgId: ctx.tenantId,
              companyId: current.companyId,
              entityType: "standalone_procedure",
              entityId: current.id,
              action: "annulled",
              reason,
              actorUserId: ctx.userId,
            })
            .returning();
          return event;
        } catch (error) {
          throw procedureRejected(error);
        }
      }),
  );
}

export type StandaloneProcedureDependents = {
  resultReceipts: number;
  deliveries: number;
  physicalCopyRequests: number;
  corrections: number;
};

/** Registros ligados ao avulso (os recibos ficam sempre: não há exclusão). */
export async function getStandaloneProcedureDependents(
  ctx: TenantContext,
  id: string,
): Promise<StandaloneProcedureDependents> {
  return actorTx(ctx, async (tx) => {
    const row = await findProcedureTx(tx, ctx.tenantId, id);
    const rows = await receiptsOfTx(tx, ctx.tenantId, row.id);
    return {
      resultReceipts: rows.length,
      deliveries: rows.filter((r) => r.kind === "delivered").length,
      physicalCopyRequests: rows.filter((r) => r.kind === "physical_copy_requested")
        .length,
      corrections: rows.filter((r) => r.kind === "voided").length,
    };
  });
}

/** Recibos do avulso (do mais antigo ao mais recente) e a situação derivada. */
export async function listResultReceipts(
  ctx: TenantContext,
  procedureId: string,
): Promise<{ summary: StandaloneProcedureSummary; receipts: ResultReceiptItem[] }> {
  return actorTx(ctx, async (tx) => {
    const row = await findProcedureTx(tx, ctx.tenantId, procedureId);
    const rows = await receiptsOfTx(tx, ctx.tenantId, row.id);
    return { summary: summaryOf(row, rows), receipts: rows.map(toReceiptItem) };
  });
}

/** Registro do recibo (para PDF e comprovante); o caminho sai do registro do tenant. */
export async function getResultReceipt(
  ctx: TenantContext,
  id: string,
): Promise<ComplementaryResultReceipt> {
  return actorTx(ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(receipts)
      .where(and(eq(receipts.orgId, ctx.tenantId), eq(receipts.id, id)))
      .limit(1);
    if (!row) throw new NotFoundError();
    await assertCompanyModuleTx(tx, ctx.tenantId, row.companyId, "medicine");
    return row;
  });
}

export type ResultReceiptEvidenceFile = {
  path: string;
  sha256: string;
  sizeBytes: number;
  contentType: "application/pdf" | "image/jpeg" | "image/png";
  kind: ResultReceiptEvidenceKindValue;
};

function receiptRejected(error: unknown): unknown {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    const e = current as { code?: string; constraint_name?: string; message?: string };
    if (e.code === "42501")
      return new ForbiddenError(
        "Registro recusado pelo banco: só a equipe do escritório registra o recibo, de complementar não anulado e, na entrega, com resultado disponível.",
      );
    if (e.code === "23505") return new ValidationError("Este registro já foi corrigido.");
    if (e.code === "23514" && e.constraint_name === "result_receipt_occurred_at")
      return new ValidationError(e.message ?? "Data do registro inválida.");
    current = (current as { cause?: unknown }).cause;
  }
  return error;
}

/**
 * Registra a entrega do resultado (com o retrato congelado do recibo) ou o pedido de via física,
 * com o avulso travado. Entrega só com resultado disponível (D1.3); nada em avulso anulado. O
 * retrato é montado do banco (trabalhador, empresa, procedimento), nunca do cliente.
 */
export async function insertResultReceipt(
  ctx: TenantContext,
  procedureId: string,
  id: string,
  input: ResultReceiptInput,
  evidence: ResultReceiptEvidenceFile | null,
  now: Date,
): Promise<ResultReceiptItem> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.result_receipt.register_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const procedure = await findProcedureTx(tx, ctx.tenantId, procedureId, {
          lock: true,
        });
        if (procedure.annulledAt) throw new ValidationError(STANDALONE_ANNULLED_MESSAGE);
        if (input.kind === "delivered" && procedure.resultStatus !== "available")
          throw new ValidationError(RESULT_PENDING_DELIVERY_MESSAGE);
        const problem = receiptOccurredAtProblem(
          input.kind,
          input.occurredAt,
          procedure,
          now,
        );
        if (problem) throw new ValidationError(problem);
        let content: ReturnType<typeof buildResultReceiptContent> | null = null;
        if (input.kind === "delivered") {
          const [facts] = await tx
            .select({
              fullName: employees.fullName,
              cpf: employees.cpf,
              razaoSocial: companies.razaoSocial,
              cnpj: companies.cnpj,
              registrationType: companies.registrationType,
              caepf: companies.caepf,
            })
            .from(employees)
            .innerJoin(
              companies,
              and(
                eq(companies.id, procedure.companyId),
                eq(companies.orgId, ctx.tenantId),
              ),
            )
            .where(
              and(
                eq(employees.orgId, ctx.tenantId),
                eq(employees.id, procedure.employeeId),
              ),
            )
            .limit(1);
          if (!facts) throw new NotFoundError();
          content = buildResultReceiptContent({
            worker: { fullName: facts.fullName, cpf: facts.cpf },
            company: {
              razaoSocial: facts.razaoSocial,
              cnpj: facts.cnpj,
              registrationType: facts.registrationType,
              caepf: facts.caepf,
            },
            procedure: {
              code: procedure.procedureCode,
              otherDescription: procedure.otherDescription,
              performedAt: procedure.performedAt,
            },
            delivery: {
              occurredAt: input.occurredAt,
              method: input.method!,
              channelDescription: input.channelDescription,
              deliveredByKind: input.deliveredByKind!,
              deliveredByName: input.deliveredByName!,
            },
          });
        }
        try {
          const [row] = await tx
            .insert(receipts)
            .values({
              id,
              orgId: ctx.tenantId,
              companyId: procedure.companyId,
              employeeId: procedure.employeeId,
              procedureId: procedure.id,
              kind: input.kind,
              occurredAt: input.occurredAt,
              method: input.kind === "delivered" ? input.method! : null,
              channelDescription:
                input.kind === "delivered" && input.method === "digital_copy"
                  ? input.channelDescription
                  : null,
              deliveredByKind: input.kind === "delivered" ? input.deliveredByKind! : null,
              deliveredByName: input.kind === "delivered" ? input.deliveredByName! : null,
              content,
              contentSha256: content ? resultReceiptContentHash(content) : null,
              evidenceKind: evidence?.kind ?? null,
              evidencePath: evidence?.path ?? null,
              evidenceSha256: evidence?.sha256 ?? null,
              evidenceSizeBytes: evidence?.sizeBytes ?? null,
              evidenceContentType: evidence?.contentType ?? null,
              recordedBy: ctx.userId,
            })
            .returning();
          return toReceiptItem(row);
        } catch (error) {
          throw receiptRejected(error);
        }
      }),
  );
}

/** Corrige um registro anterior do mesmo avulso, com motivo (só inclusão, uma vez por registro). */
export async function voidResultReceipt(
  ctx: TenantContext,
  procedureId: string,
  receiptId: string,
  reason: string,
  newId: string,
): Promise<ResultReceiptItem> {
  return auditedTenantWrite(ctx.tenantId, "medicine.result_receipt.void_rejected", () =>
    actorTx(ctx, async (tx) => {
      const procedure = await findProcedureTx(tx, ctx.tenantId, procedureId, {
        lock: true,
      });
      if (procedure.annulledAt) throw new ValidationError(STANDALONE_ANNULLED_MESSAGE);
      const [target] = await tx
        .select()
        .from(receipts)
        .where(
          and(
            eq(receipts.orgId, ctx.tenantId),
            eq(receipts.procedureId, procedure.id),
            eq(receipts.id, receiptId),
          ),
        )
        .limit(1);
      if (!target) throw new NotFoundError();
      if (target.kind === "voided")
        throw new ValidationError("Uma correção não é corrigida: registre de novo.");
      try {
        const [row] = await tx
          .insert(receipts)
          .values({
            id: newId,
            orgId: ctx.tenantId,
            companyId: procedure.companyId,
            employeeId: procedure.employeeId,
            procedureId: procedure.id,
            kind: "voided",
            occurredAt: new Date(),
            voidsId: target.id,
            voidReason: reason,
            recordedBy: ctx.userId,
          })
          .returning();
        return toReceiptItem(row);
      } catch (error) {
        throw receiptRejected(error);
      }
    }),
  );
}
