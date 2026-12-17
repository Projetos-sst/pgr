import "server-only";

import { createHash } from "node:crypto";

import { and, asc, desc, eq, inArray, sql, type SQL, type SQLWrapper } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import {
  CUSTODY_EVENT_LABELS,
  CUSTODY_STATUS_LABELS,
  OWNER_EVENTS,
  SUCCESSOR_EVENTS,
  allowedCustodyEvents,
  canLinkSuccessor,
  deriveCustodyStatus,
  hasCustodySuccessor,
  inventoryCounts,
  inventoryDigestSource,
  type CustodyEventValues,
  type CustodyTransferView,
  type OpenCustodyTransferValues,
  type StoredCustodyEventKind,
} from "@/shared/domains/medicine/custody-transfer";
import { EntityInUseError } from "@/shared/errors/entity-in-use-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { companies } from "../schema/companies";
import { employees } from "../schema/employees";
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

const nextIsoDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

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
  // Inventário pela empresa do EXAME (função do banco, só contagens e ids): inclui quem mudou para
  // empresa sem Medicina, que a RLS de leitura dos exames esconderia. Nada clínico é lido.
  const raw = (await tx.execute(
    sql`select employee_id, exam_count from public.custody_transfer_inventory(${orgId}, ${input.companyId})`,
  )) as unknown as { employee_id: string; exam_count: number }[];
  const rows = raw.map((r) => ({
    employeeId: r.employee_id,
    examCount: Number(r.exam_count),
  }));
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

/** Designação sucessora do termo: a ligada na abertura ou a do último `successor_designated`. */
async function successorMedicoTx(
  tx: TenantTransaction,
  orgId: string,
  row: MedicalRecordCustodyTransfer,
): Promise<string | undefined> {
  let id = row.toAssignmentId;
  if (!id) {
    const [linked] = await tx
      .select({ id: events.successorAssignmentId })
      .from(events)
      .where(
        and(
          eq(events.orgId, orgId),
          eq(events.transferId, row.id),
          eq(events.kind, "successor_designated"),
        ),
      )
      .orderBy(desc(events.recordedAt))
      .limit(1);
    id = linked?.id ?? null;
  }
  if (!id) return undefined;
  const [a] = await tx
    .select({ medicoId: assignments.medicoId })
    .from(assignments)
    .where(and(eq(assignments.orgId, orgId), eq(assignments.id, id)))
    .limit(1);
  return a?.medicoId;
}

/** Primeira designação da empresa que começa depois do fim da anterior (o sucessor). */
async function nextAssignmentTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  afterEndsOn: string,
) {
  const [next] = await tx
    .select({ id: assignments.id, startsOn: assignments.startsOn })
    .from(assignments)
    .where(
      and(
        eq(assignments.orgId, orgId),
        eq(assignments.companyId, companyId),
        sql`${assignments.startsOn} > ${afterEndsOn}::date`,
      ),
    )
    .orderBy(asc(assignments.startsOn))
    .limit(1);
  return next;
}

async function linkSuccessorTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  term: MedicalRecordCustodyTransfer,
  successorAssignmentId: string,
  mode: "automatic" | "manual",
): Promise<boolean> {
  const own = await tx
    .select({ kind: events.kind })
    .from(events)
    .where(and(eq(events.orgId, ctx.tenantId), eq(events.transferId, term.id)))
    .orderBy(asc(events.recordedAt), asc(events.id));
  if (!canLinkSuccessor(hasCustodySuccessor(term.toAssignmentId, own), own, mode))
    return false;
  await tx.insert(events).values({
    orgId: ctx.tenantId,
    companyId: term.companyId,
    transferId: term.id,
    kind: "successor_designated",
    successorAssignmentId,
    actorUserId: ctx.userId,
  });
  return true;
}

/**
 * Designação nova SEM troca (a anterior já estava encerrada, inclusive com fim futuro): se o termo
 * da designação anterior nasceu sem sucessor e não tem evento, o sucessor é ligado na mesma
 * transação (`successor_designated`). Termo com a guarda já registrada fica como está (o owner
 * liga pelo termo manual); designação anterior sem termo (antes da F6b) também.
 */
export async function linkSuccessorOnDesignationTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  created: { id: string; companyId: string; startsOn: string },
): Promise<void> {
  const orgId = ctx.tenantId;
  const [previous] = await tx
    .select({ id: assignments.id })
    .from(assignments)
    .where(
      and(
        eq(assignments.orgId, orgId),
        eq(assignments.companyId, created.companyId),
        sql`${assignments.endsOn} < ${created.startsOn}::date`,
      ),
    )
    .orderBy(desc(assignments.endsOn))
    .limit(1);
  if (!previous) return;
  const [term] = await tx
    .select()
    .from(transfers)
    .where(and(eq(transfers.orgId, orgId), eq(transfers.fromAssignmentId, previous.id)))
    .limit(1);
  if (term) await linkSuccessorTx(tx, ctx, term, created.id, "automatic");
}

async function viewsTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  rows: MedicalRecordCustodyTransfer[],
  withItems: boolean,
): Promise<CustodyTransferView[]> {
  if (!rows.length) return [];
  const orgId = ctx.tenantId;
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
  const successorOf = (row: MedicalRecordCustodyTransfer) =>
    row.toAssignmentId ??
    evs.findLast((e) => e.transferId === row.id && e.kind === "successor_designated")
      ?.successorAssignmentId ??
    null;
  const assignmentIds = [
    ...new Set(rows.flatMap((r) => [r.fromAssignmentId, successorOf(r)]).filter(Boolean)),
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
  const clinical = await actorClinicalMedicoIdsTx(tx, orgId);
  const out: CustodyTransferView[] = [];
  for (const row of rows) {
    const from = doctorOf.get(row.fromAssignmentId);
    const successorId = successorOf(row);
    const to = successorId ? doctorOf.get(successorId) : undefined;
    const own = evs.filter((e) => e.transferId === row.id);
    const hasSuccessor = hasCustodySuccessor(row.toAssignmentId, own);
    const status = deriveCustodyStatus(hasSuccessor, own);
    const isSuccessor = !!to && clinical.includes(to.medicoId);
    const isDoctor = isSuccessor || (!!from && clinical.includes(from.medicoId));
    const canSeeList = ctx.role === "owner" || isDoctor;
    let list: CustodyTransferView["items"] = null;
    if (withItems && canSeeList)
      list = await tx
        .select({
          employeeId: items.employeeId,
          employeeName: sql<string>`coalesce(${employees.fullName}, '—')`,
          examCount: items.examCount,
        })
        .from(items)
        .leftJoin(
          employees,
          and(eq(employees.id, items.employeeId), eq(employees.orgId, items.orgId)),
        )
        .where(and(eq(items.orgId, orgId), eq(items.transferId, row.id)))
        .orderBy(asc(employees.fullName), asc(items.employeeId));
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
      const possible = allowedCustodyEvents(before.status, before.toMedicoName !== null);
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
      if (SUCCESSOR_EVENTS.includes(values.kind))
        medicoId = (await successorMedicoTx(tx, orgId, row)) ?? null;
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
      const next = await nextAssignmentTx(tx, orgId, companyId, from.endsOn);
      if (existing) {
        // Termo sem sucessor (encerramento antes da nova designação, ou guarda já registrada):
        // o termo manual liga o sucessor, só inclusão. Termo com sucessor ou cancelado → 409.
        const term = await findTx(tx, orgId, existing.id);
        if (!next || !(await linkSuccessorTx(tx, ctx, term, next.id, "manual")))
          throw new EntityInUseError("Esta designação já tem termo de transferência.");
        const [view] = await viewsTx(tx, ctx, [term], true);
        return view;
      }
      const adjacent =
        next && next.startsOn === nextIsoDay(from.endsOn) ? next : undefined;
      const transfer = await openCustodyTransferTx(tx, ctx, {
        companyId,
        fromAssignmentId: from.id,
        toAssignmentId: adjacent?.id ?? null,
        transferOn: adjacent?.startsOn ?? from.endsOn,
        physicalArchiveNote: values.physicalArchiveNote ?? null,
        custodianNote: values.custodianNote ?? null,
      });
      // Sucessor que começa depois de um intervalo sem coordenador: ligado por evento.
      if (next && !adjacent) await linkSuccessorTx(tx, ctx, transfer, next.id, "manual");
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

/**
 * Último evento do termo (a mesma ordem de `deriveCustodyStatus`: `recorded_at`, depois `id`).
 * `null` = nenhum evento.
 */
function custodyLastEventKind(orgId: string, transferId: SQLWrapper): SQL<string | null> {
  return sql<string | null>`(
    select ev.kind from public.medical_record_custody_transfer_events ev
    where ev.org_id = ${orgId} and ev.transfer_id = ${transferId}
    order by ev.recorded_at desc, ev.id desc
    limit 1
  )`;
}

/**
 * Termo pendente (`deriveCustodyStatus` ∈ aguardando aceite, aguardando guarda, não recebido) =
 * nenhum evento, ou o ÚLTIMO é a designação do sucessor ou o "não recebido". Aceito, aceito com
 * ressalvas, guarda pela organização e cancelado são terminais. Um predicado só, usado pela lista
 * abaixo e pelo `exists` do sino (`pending-items.ts`).
 */
export function custodyTransferIsPending(orgId: string, transferId: SQLWrapper): SQL {
  return sql`coalesce(${custodyLastEventKind(orgId, transferId)}, 'none')
    in ('none', 'successor_designated', 'not_received')`;
}

/** Termos aguardando aceite, guarda ou com prontuários não recebidos (`/pending-items`). */
export async function orgPendingCustodyTransfersTx(
  tx: TenantTransaction,
  orgId: string,
): Promise<{ id: string; companyId: string; companyName: string; label: string }[]> {
  // Uma consulta: os terminais saem no WHERE; a situação vem do último evento.
  const rows = await tx
    .select({
      id: transfers.id,
      companyId: transfers.companyId,
      companyName: companies.razaoSocial,
      toAssignmentId: transfers.toAssignmentId,
      transferOn: transfers.transferOn,
      lastKind: custodyLastEventKind(orgId, transfers.id),
    })
    .from(transfers)
    .innerJoin(
      companies,
      and(eq(companies.id, transfers.companyId), eq(companies.orgId, transfers.orgId)),
    )
    .where(and(eq(transfers.orgId, orgId), custodyTransferIsPending(orgId, transfers.id)))
    .orderBy(asc(transfers.transferOn));
  return rows.map((r) => {
    // Só o último evento importa num termo pendente: ele decide a situação, e o sucessor vem do
    // termo ou da designação (que, num pendente, só pode ser o último evento).
    const last = r.lastKind ? [{ kind: r.lastKind as StoredCustodyEventKind }] : [];
    const status = deriveCustodyStatus(hasCustodySuccessor(r.toAssignmentId, last), last);
    return {
      id: r.id,
      companyId: r.companyId,
      companyName: r.companyName,
      label: `${CUSTODY_STATUS_LABELS[status]} · termo de ${r.transferOn.split("-").reverse().join("/")}`,
    };
  });
}
