import "server-only";

import { createHash } from "node:crypto";

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import {
  CUSTODY_EVENT_LABELS,
  CUSTODY_STATUS_LABELS,
  OWNER_EVENTS,
  SUCCESSOR_EVENTS,
  allowedCustodyEvents,
  deriveCustodyStatus,
  inventoryCounts,
  inventoryDigestSource,
  type CustodyEventValues,
  type CustodyTransferView,
  type OpenCustodyTransferValues,
} from "@/shared/domains/medicine/custody-transfer";
import { EntityInUseError } from "@/shared/errors/entity-in-use-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { companies } from "../schema/companies";
import { employees } from "../schema/employees";
import { healthExams } from "../schema/health-exams";
import {
  medicalRecordCustodyTransferEvents as events,
  medicalRecordCustodyTransferItems as items,
  medicalRecordCustodyTransfers as transfers,
  type MedicalRecordCustodyTransfer,
} from "../schema/medical-record-custody";
import { medicos, pcmsoCoordinatorAssignments as assignments } from "../schema/medicos";
import type { TenantTransaction } from "../with-org";
import { auditedTenantWrite } from "./audited-write";
import { actorClinicalMedicoIdsTx } from "./clinical-actor";
import { actorTx } from "./clinical-records";
import { assertCompanyModuleTx } from "./company-modules";

/**
 * Termo de transferência de prontuários (NOB-110, F6b, lacuna 3; NR-7 7.6.1.2). O termo nasce na
 * transação da troca ou do encerramento do coordenador (`openCustodyTransferTx`, chamado por
 * `pcmso-coordinators.ts`): se falhar, a troca falha (R9). Nada é copiado nem movido.
 */

const WRITE_EVENT = "medicine.custody_transfers.write_rejected";

function assertOwner(ctx: TenantContext) {
  if (ctx.role !== "owner")
    throw new ForbiddenError(
      "Somente o responsável pelo escritório abre o termo ou declara a guarda pela organização.",
    );
}

/** Abre o termo na transação de quem chama (troca, encerramento ou termo manual). */
export async function openCustodyTransferTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  input: {
    companyId: string;
    fromAssignmentId: string;
    toAssignmentId: string | null;
    transferOn: string;
    physicalArchiveNote?: string | null;
    custodianNote?: string | null;
  },
): Promise<MedicalRecordCustodyTransfer> {
  const orgId = ctx.tenantId;
  // Inventário só com o que o owner vê sem abrir conteúdo clínico: exames da empresa por
  // trabalhador (o prontuário de cada exame fica onde está).
  const rows = await tx
    .select({ employeeId: healthExams.employeeId, examCount: sql<number>`count(*)::int` })
    .from(healthExams)
    .where(and(eq(healthExams.orgId, orgId), eq(healthExams.companyId, input.companyId)))
    .groupBy(healthExams.employeeId);
  const [transfer] = await tx
    .insert(transfers)
    .values({
      orgId,
      companyId: input.companyId,
      fromAssignmentId: input.fromAssignmentId,
      toAssignmentId: input.toAssignmentId,
      transferOn: input.transferOn,
      inventoryCounts: inventoryCounts(rows),
      inventorySha256: createHash("sha256")
        .update(inventoryDigestSource(rows))
        .digest("hex"),
      physicalArchiveNote: input.physicalArchiveNote ?? null,
      custodianNote: input.custodianNote ?? null,
      openedBy: ctx.userId,
    })
    .returning();
  if (rows.length)
    await tx.insert(items).values(
      rows.map((r) => ({
        orgId,
        companyId: input.companyId,
        transferId: transfer.id,
        employeeId: r.employeeId,
        examCount: r.examCount,
      })),
    );
  return transfer;
}

async function viewsTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  rows: MedicalRecordCustodyTransfer[],
  withItems: boolean,
): Promise<CustodyTransferView[]> {
  if (!rows.length) return [];
  const orgId = ctx.tenantId;
  const assignmentIds = [
    ...new Set(
      rows.flatMap((r) => [r.fromAssignmentId, r.toAssignmentId]).filter(Boolean),
    ),
  ] as string[];
  const doctors = await tx
    .select({ id: assignments.id, medicoId: assignments.medicoId, name: medicos.name })
    .from(assignments)
    .innerJoin(
      medicos,
      and(eq(medicos.id, assignments.medicoId), eq(medicos.orgId, assignments.orgId)),
    )
    .where(and(eq(assignments.orgId, orgId), inArray(assignments.id, assignmentIds)));
  const doctorOf = new Map(doctors.map((d) => [d.id, d]));
  const evs = await tx
    .select()
    .from(events)
    .where(
      and(
        eq(events.orgId, orgId),
        inArray(
          events.transferId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(asc(events.recordedAt), asc(events.id));
  const clinical = await actorClinicalMedicoIdsTx(tx, orgId);
  const out: CustodyTransferView[] = [];
  for (const row of rows) {
    const from = doctorOf.get(row.fromAssignmentId);
    const to = row.toAssignmentId ? doctorOf.get(row.toAssignmentId) : undefined;
    const own = evs.filter((e) => e.transferId === row.id);
    const hasSuccessor = row.toAssignmentId !== null;
    const status = deriveCustodyStatus(hasSuccessor, own);
    const isSuccessor = !!to && clinical.includes(to.medicoId);
    const isDoctor = isSuccessor || (!!from && clinical.includes(from.medicoId));
    const canSeeList = ctx.role === "owner" || isDoctor;
    let list: CustodyTransferView["items"] = null;
    if (withItems && canSeeList)
      list = await tx
        .select({
          employeeId: items.employeeId,
          employeeName: employees.fullName,
          examCount: items.examCount,
        })
        .from(items)
        .innerJoin(
          employees,
          and(eq(employees.id, items.employeeId), eq(employees.orgId, items.orgId)),
        )
        .where(and(eq(items.orgId, orgId), eq(items.transferId, row.id)))
        .orderBy(asc(employees.fullName));
    out.push({
      id: row.id,
      companyId: row.companyId,
      fromMedicoName: from?.name ?? "—",
      toMedicoName: to?.name ?? null,
      transferOn: row.transferOn,
      counts: row.inventoryCounts,
      inventorySha256: row.inventorySha256,
      physicalArchiveNote: row.physicalArchiveNote,
      custodianNote: row.custodianNote,
      openedAt: row.openedAt.toISOString(),
      status,
      statusLabel: CUSTODY_STATUS_LABELS[status],
      events: own.map((e) => ({
        kind: e.kind,
        label: CUSTODY_EVENT_LABELS[e.kind],
        note: e.note,
        recordedAt: e.recordedAt.toISOString(),
      })),
      items: list,
      availableEvents: allowedCustodyEvents(status, hasSuccessor).filter((kind) =>
        SUCCESSOR_EVENTS.includes(kind)
          ? isSuccessor
          : OWNER_EVENTS.includes(kind) && ctx.role === "owner",
      ),
    });
  }
  return out;
}

async function assertCompanyTx(tx: TenantTransaction, orgId: string, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
  await assertCompanyModuleTx(tx, orgId, companyId, "medicine");
}

export async function listCompanyCustodyTransfers(
  ctx: TenantContext,
  companyId: string,
): Promise<CustodyTransferView[]> {
  return actorTx(ctx, async (tx) => {
    await assertCompanyTx(tx, ctx.tenantId, companyId);
    const rows = await tx
      .select()
      .from(transfers)
      .where(and(eq(transfers.orgId, ctx.tenantId), eq(transfers.companyId, companyId)))
      .orderBy(desc(transfers.transferOn), desc(transfers.openedAt));
    return viewsTx(tx, ctx, rows, false);
  });
}

async function findTx(tx: TenantTransaction, orgId: string, id: string) {
  const [row] = await tx
    .select()
    .from(transfers)
    .where(and(eq(transfers.orgId, orgId), eq(transfers.id, id)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

export async function getCustodyTransfer(
  ctx: TenantContext,
  id: string,
): Promise<CustodyTransferView> {
  return actorTx(ctx, async (tx) => {
    const [view] = await viewsTx(tx, ctx, [await findTx(tx, ctx.tenantId, id)], true);
    return view;
  });
}

/** Aceite, ressalva ou "não recebido" (sucessor); guarda pela organização ou cancelamento (owner). */
export async function recordCustodyTransferEvent(
  ctx: TenantContext,
  id: string,
  values: CustodyEventValues,
): Promise<CustodyTransferView> {
  return auditedTenantWrite(ctx.tenantId, WRITE_EVENT, () =>
    actorTx(ctx, async (tx) => {
      const orgId = ctx.tenantId;
      const row = await findTx(tx, orgId, id);
      const [before] = await viewsTx(tx, ctx, [row], false);
      const possible = allowedCustodyEvents(before.status, row.toAssignmentId !== null);
      if (!possible.includes(values.kind))
        throw new ValidationError(
          `Evento não permitido na situação "${before.statusLabel}".`,
        );
      if (!before.availableEvents.includes(values.kind))
        throw new ForbiddenError(
          SUCCESSOR_EVENTS.includes(values.kind)
            ? "Só o médico sucessor, pela conta vinculada, registra o recebimento dos prontuários."
            : "Somente o responsável pelo escritório declara a guarda ou cancela o termo.",
        );
      let medicoId: string | null = null;
      if (SUCCESSOR_EVENTS.includes(values.kind)) {
        const [to] = await tx
          .select({ medicoId: assignments.medicoId })
          .from(assignments)
          .where(
            and(eq(assignments.orgId, orgId), eq(assignments.id, row.toAssignmentId!)),
          )
          .limit(1);
        medicoId = to.medicoId;
      }
      await tx.insert(events).values({
        orgId,
        companyId: row.companyId,
        transferId: row.id,
        kind: values.kind,
        note: values.note ?? null,
        medicoId,
        actorUserId: ctx.userId,
      });
      const [view] = await viewsTx(tx, ctx, [row], true);
      return view;
    }),
  );
}

/**
 * Termo manual para designação encerrada antes da F6b (R9: "termo antigo é aberto à mão"). Só o
 * owner; designação encerrada desta empresa e ainda sem termo. O sucessor é a designação que
 * começa no dia seguinte, se houver.
 */
export async function openManualCustodyTransfer(
  ctx: TenantContext,
  companyId: string,
  values: OpenCustodyTransferValues,
): Promise<CustodyTransferView> {
  assertOwner(ctx);
  return auditedTenantWrite(ctx.tenantId, WRITE_EVENT, () =>
    actorTx(ctx, async (tx) => {
      const orgId = ctx.tenantId;
      await assertCompanyTx(tx, orgId, companyId);
      const [from] = await tx
        .select()
        .from(assignments)
        .where(
          and(
            eq(assignments.orgId, orgId),
            eq(assignments.companyId, companyId),
            eq(assignments.id, values.fromAssignmentId),
          ),
        )
        .limit(1);
      if (!from) throw new NotFoundError();
      if (!from.endsOn)
        throw new ValidationError(
          "A designação ainda está em vigor: o termo nasce na troca ou no encerramento.",
        );
      const [existing] = await tx
        .select({ id: transfers.id })
        .from(transfers)
        .where(and(eq(transfers.orgId, orgId), eq(transfers.fromAssignmentId, from.id)))
        .limit(1);
      if (existing)
        throw new EntityInUseError("Esta designação já tem termo de transferência.");
      const [next] = await tx
        .select({ id: assignments.id, startsOn: assignments.startsOn })
        .from(assignments)
        .where(
          and(
            eq(assignments.orgId, orgId),
            eq(assignments.companyId, companyId),
            eq(assignments.startsOn, sql`${from.endsOn}::date + 1`),
          ),
        )
        .limit(1);
      const transfer = await openCustodyTransferTx(tx, ctx, {
        companyId,
        fromAssignmentId: from.id,
        toAssignmentId: next?.id ?? null,
        transferOn: next?.startsOn ?? from.endsOn,
        physicalArchiveNote: values.physicalArchiveNote ?? null,
        custodianNote: values.custodianNote ?? null,
      });
      const [view] = await viewsTx(tx, ctx, [transfer], true);
      return view;
    }),
  );
}

/** Designações encerradas da empresa ainda sem termo (para o termo manual). */
export async function listAssignmentsWithoutTransfer(
  ctx: TenantContext,
  companyId: string,
): Promise<{ id: string; medicoName: string; startsOn: string; endsOn: string }[]> {
  return actorTx(ctx, async (tx) => {
    await assertCompanyTx(tx, ctx.tenantId, companyId);
    const rows = await tx
      .select({
        id: assignments.id,
        medicoName: medicos.name,
        startsOn: assignments.startsOn,
        endsOn: assignments.endsOn,
        transferId: transfers.id,
      })
      .from(assignments)
      .innerJoin(
        medicos,
        and(eq(medicos.id, assignments.medicoId), eq(medicos.orgId, assignments.orgId)),
      )
      .leftJoin(
        transfers,
        and(
          eq(transfers.orgId, assignments.orgId),
          eq(transfers.fromAssignmentId, assignments.id),
        ),
      )
      .where(
        and(eq(assignments.orgId, ctx.tenantId), eq(assignments.companyId, companyId)),
      )
      .orderBy(desc(assignments.startsOn));
    return rows
      .filter((r) => r.endsOn !== null && r.transferId === null)
      .map((r) => ({
        id: r.id,
        medicoName: r.medicoName,
        startsOn: r.startsOn,
        endsOn: r.endsOn!,
      }));
  });
}

/** Termos aguardando aceite, guarda ou com prontuários não recebidos (`/pending-items`). */
export async function orgPendingCustodyTransfersTx(
  tx: TenantTransaction,
  orgId: string,
): Promise<{ id: string; companyId: string; companyName: string; label: string }[]> {
  const rows = await tx
    .select({
      id: transfers.id,
      companyId: transfers.companyId,
      companyName: companies.razaoSocial,
      toAssignmentId: transfers.toAssignmentId,
      transferOn: transfers.transferOn,
    })
    .from(transfers)
    .innerJoin(
      companies,
      and(eq(companies.id, transfers.companyId), eq(companies.orgId, transfers.orgId)),
    )
    .where(eq(transfers.orgId, orgId))
    .orderBy(asc(transfers.transferOn));
  if (!rows.length) return [];
  const evs = await tx
    .select({ transferId: events.transferId, kind: events.kind })
    .from(events)
    .where(
      and(
        eq(events.orgId, orgId),
        inArray(
          events.transferId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(asc(events.recordedAt), asc(events.id));
  return rows.flatMap((r) => {
    const status = deriveCustodyStatus(
      r.toAssignmentId !== null,
      evs.filter((e) => e.transferId === r.id),
    );
    if (!["pending_acceptance", "pending_custody", "not_received"].includes(status))
      return [];
    return [
      {
        id: r.id,
        companyId: r.companyId,
        companyName: r.companyName,
        label: `${CUSTODY_STATUS_LABELS[status]} · termo de ${r.transferOn.split("-").reverse().join("/")}`,
      },
    ];
  });
}
