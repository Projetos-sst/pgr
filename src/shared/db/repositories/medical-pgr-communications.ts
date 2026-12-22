import "server-only";

import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import {
  allowedCommunicationEvents,
  COMMUNICATION_BASIS_LABELS,
  COMMUNICATION_EVENT_LABELS,
  COMMUNICATION_STATUS_LABELS,
  deriveCommunicationStatus,
  OPEN_COMMUNICATION_STATUSES,
  smallGroupWarning,
  type CommunicationEventKind,
  type CommunicationScopeKind,
  type PgrCommunicationEventValues,
  type PgrCommunicationValues,
  type PgrCommunicationView,
} from "@/shared/domains/medicine/pgr-communication";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { actorModuleScope } from "../schema/access-scope-policy";
import { actionPlans } from "../schema/action-plans";
import { companies } from "../schema/companies";
import { employees } from "../schema/employees";
import { ges } from "../schema/ges";
import { jobRoles } from "../schema/job-roles";
import {
  medicalPgrCommunicationEvents as events,
  medicalPgrCommunications as communications,
  type MedicalPgrCommunication,
} from "../schema/medical-pgr-communications";
import { medicos } from "../schema/medicos";
import { companyModuleScope } from "../schema/module-policy";
import { workUnits } from "../schema/work-units";
import { withOrg, type TenantTransaction } from "../with-org";
import { auditedTenantWrite } from "./audited-write";
import { actorTx } from "./clinical-records";
import { assertActorIsCompanyCoordinator } from "./medico-user-links";
import { effectiveGesMapTx, isEffectiveGes } from "./ges-lineage";

/**
 * Comunicação da Medicina ao PGR (NOB-110, F6b, lacuna 9; NR-7 7.5.5, 7.5.19.4, 7.5.19.5 d).
 * Ato do coordenador do PCMSO em vigor sobre um grupo; eventos da organização. Sem trabalhador,
 * sem CID, sem resultado. A RLS (Medicina OU PGR da empresa, escopo da conta, autor) é o backstop;
 * aqui ficam as mensagens e a situação derivada.
 */

const WRITE_EVENT = "medicine.pgr_communications.write_rejected";

/** Quem é o ator diante da empresa: equipe do PGR, da Medicina, coordenador em vigor. */
export type CommunicationActorRoles = {
  pgrTeam: boolean;
  medicineTeam: boolean;
};

async function companyTx(tx: TenantTransaction, orgId: string, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
}

/**
 * Mesmos predicados das policies (módulo da empresa e área da conta), avaliados no banco com o
 * ator da sessão. Só decide o que a tela oferece e a mensagem; a policy repete a regra.
 */
async function actorRolesTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  companyId: string,
): Promise<CommunicationActorRoles & { medicine: boolean; pgr: boolean }> {
  const org = sql`${ctx.tenantId}`;
  const company = sql`${companyId}::uuid`;
  const [row] = (await tx.execute(sql`select
      ${companyModuleScope(org, company, "medicine")} as medicine,
      ${companyModuleScope(org, company, "pgr")} as pgr,
      ${actorModuleScope(company, sql`'pgr'`)} as pgr_area`)) as unknown as {
    medicine: boolean;
    pgr: boolean;
    pgr_area: boolean;
  }[];
  const staff = ctx.role === "owner" || ctx.role === "collaborator";
  return {
    medicine: !!row?.medicine,
    pgr: !!row?.pgr,
    pgrTeam: staff && !!row?.pgr && !!row?.pgr_area,
    medicineTeam: staff && !!row?.medicine,
  };
}

/** Contagem de ativos do grupo (para o aviso de grupo pequeno, D9.3). Só o número. */
async function activeCountTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  kind: CommunicationScopeKind,
  scopeId: string | null,
): Promise<number> {
  if (!scopeId) return 0;
  const base = and(
    eq(employees.orgId, orgId),
    eq(employees.companyId, companyId),
    eq(employees.status, "active"),
  );
  if (kind === "ges") {
    const effective = await effectiveGesMapTx(tx, orgId, companyId);
    const lineage = [...effective].filter(([, current]) => current === scopeId);
    const [r] = await tx
      .select({ n: count() })
      .from(employees)
      .where(
        and(base, inArray(employees.gesId, [scopeId, ...lineage.map(([id]) => id)])),
      );
    return r?.n ?? 0;
  }
  if (kind === "job_role") {
    const [r] = await tx
      .select({ n: count() })
      .from(employees)
      .where(and(base, eq(employees.jobRoleId, scopeId)));
    return r?.n ?? 0;
  }
  const [r] = await tx
    .select({ n: count() })
    .from(employees)
    .innerJoin(ges, and(eq(ges.id, employees.gesId), eq(ges.orgId, orgId)))
    .where(and(base, eq(ges.workUnitId, scopeId)));
  return r?.n ?? 0;
}

function scopeIdOf(row: MedicalPgrCommunication): string | null {
  return row.scopeKind === "ges"
    ? row.gesId
    : row.scopeKind === "job_role"
      ? row.jobRoleId
      : row.workUnitId;
}

async function viewsTx(
  tx: TenantTransaction,
  orgId: string,
  rows: MedicalPgrCommunication[],
): Promise<PgrCommunicationView[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const evs = await tx
    .select()
    .from(events)
    .where(and(eq(events.orgId, orgId), inArray(events.communicationId, ids)))
    .orderBy(asc(events.recordedAt));
  const authorIds = [...new Set(rows.map((r) => r.authoredByMedicoId))];
  const authors = await tx
    .select({ id: medicos.id, name: medicos.name })
    .from(medicos)
    .where(and(eq(medicos.orgId, orgId), inArray(medicos.id, authorIds)));
  const authorName = new Map(authors.map((a) => [a.id, a.name]));
  const out: PgrCommunicationView[] = [];
  for (const row of rows) {
    const own = evs.filter((e) => e.communicationId === row.id);
    const status = deriveCommunicationStatus(own);
    const scopeId = scopeIdOf(row);
    out.push({
      id: row.id,
      companyId: row.companyId,
      basis: row.basis,
      basisLabel: COMMUNICATION_BASIS_LABELS[row.basis],
      scopeKind: row.scopeKind,
      scopeId,
      scopeLabel: row.scopeLabel,
      subject: row.subject,
      description: row.description,
      destination: row.destination,
      authorName: authorName.get(row.authoredByMedicoId) ?? null,
      createdAt: row.createdAt.toISOString(),
      status,
      statusLabel: COMMUNICATION_STATUS_LABELS[status],
      smallGroupWarning: smallGroupWarning(
        await activeCountTx(tx, orgId, row.companyId, row.scopeKind, scopeId),
      ),
      events: own.map((e) => ({
        id: e.id,
        kind: e.kind,
        label: COMMUNICATION_EVENT_LABELS[e.kind],
        note: e.note,
        actionPlanId: e.actionPlanId,
        deliveredOn: e.deliveredOn,
        recordedAt: e.recordedAt.toISOString(),
      })),
    });
  }
  return out;
}

/** Eventos que a conta da sessão pode registrar agora (a tela só mostra estes). */
export function availableEventsFor(
  view: Pick<PgrCommunicationView, "status" | "destination">,
  roles: CommunicationActorRoles,
  isAuthor: boolean,
): CommunicationEventKind[] {
  return allowedCommunicationEvents(view.status, view.destination).filter((kind) => {
    if (kind === "cancelled") return isAuthor;
    // Ciência, resposta e encerramento são da equipe do PGR, nunca do próprio autor.
    if (view.destination === "internal_pgr") return roles.pgrTeam && !isAuthor;
    return roles.medicineTeam;
  });
}

export type CommunicationWithActions = PgrCommunicationView & {
  availableEvents: CommunicationEventKind[];
};

export type CompanyCommunications = {
  items: CommunicationWithActions[];
  /** A conta é o coordenador em vigor (só ele cria, D9.1). */
  canCreate: boolean;
  medicine: boolean;
  pgr: boolean;
};

async function isCoordinatorTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  companyId: string,
) {
  try {
    await assertActorIsCompanyCoordinator(tx, ctx, companyId);
    return true;
  } catch (error) {
    if (error instanceof ForbiddenError) return false;
    throw error;
  }
}

export async function listCompanyCommunications(
  ctx: TenantContext,
  companyId: string,
): Promise<CompanyCommunications> {
  return actorTx(ctx, async (tx) => {
    const orgId = ctx.tenantId;
    await companyTx(tx, orgId, companyId);
    const roles = await actorRolesTx(tx, ctx, companyId);
    if (!roles.medicine && !roles.pgr)
      throw new ForbiddenError("Serviço não habilitado para esta empresa.");
    const rows = await tx
      .select()
      .from(communications)
      .where(
        and(eq(communications.orgId, orgId), eq(communications.companyId, companyId)),
      )
      .orderBy(desc(communications.createdAt));
    const views = await viewsTx(tx, orgId, rows);
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      items: views.map((v) => ({
        ...v,
        availableEvents: availableEventsFor(
          v,
          roles,
          byId.get(v.id)!.createdBy === ctx.userId,
        ),
      })),
      canCreate: roles.medicine && (await isCoordinatorTx(tx, ctx, companyId)),
      medicine: roles.medicine,
      pgr: roles.pgr,
    };
  });
}

async function findTx(tx: TenantTransaction, orgId: string, id: string) {
  const [row] = await tx
    .select()
    .from(communications)
    .where(and(eq(communications.orgId, orgId), eq(communications.id, id)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

export async function getCommunication(
  ctx: TenantContext,
  id: string,
): Promise<CommunicationWithActions> {
  return actorTx(ctx, async (tx) => {
    const row = await findTx(tx, ctx.tenantId, id);
    const roles = await actorRolesTx(tx, ctx, row.companyId);
    const [view] = await viewsTx(tx, ctx.tenantId, [row]);
    return {
      ...view,
      availableEvents: availableEventsFor(view, roles, row.createdBy === ctx.userId),
    };
  });
}

/** Grupos da empresa com a contagem de ativos (formulário; aviso de grupo pequeno). */
export type CommunicationScopeOption = {
  kind: CommunicationScopeKind;
  id: string;
  label: string;
  activeCount: number;
};

export async function listCommunicationScopeOptions(
  ctx: TenantContext,
  companyId: string,
): Promise<CommunicationScopeOption[]> {
  return actorTx(ctx, async (tx) => {
    const orgId = ctx.tenantId;
    await companyTx(tx, orgId, companyId);
    const effective = await effectiveGesMapTx(tx, orgId, companyId);
    const [allGesRows, roleRows, unitRows] = [
      await tx
        .select({ id: ges.id, label: ges.name })
        .from(ges)
        .where(and(eq(ges.orgId, orgId), eq(ges.companyId, companyId)))
        .orderBy(asc(ges.name)),
      await tx
        .select({ id: jobRoles.id, label: jobRoles.title })
        .from(jobRoles)
        .where(and(eq(jobRoles.orgId, orgId), eq(jobRoles.companyId, companyId)))
        .orderBy(asc(jobRoles.title)),
      await tx
        .select({ id: workUnits.id, label: workUnits.name })
        .from(workUnits)
        .where(and(eq(workUnits.orgId, orgId), eq(workUnits.companyId, companyId)))
        .orderBy(asc(workUnits.name)),
    ];
    const gesRows = allGesRows.filter((row) => isEffectiveGes(effective, row.id));
    const out: CommunicationScopeOption[] = [];
    for (const [kind, rows] of [
      ["ges", gesRows],
      ["job_role", roleRows],
      ["work_unit", unitRows],
    ] as const)
      for (const r of rows)
        out.push({
          kind,
          id: r.id,
          label: r.label,
          activeCount: await activeCountTx(tx, orgId, companyId, kind, r.id),
        });
    return out;
  });
}

export async function createCommunication(
  ctx: TenantContext,
  companyId: string,
  values: PgrCommunicationValues,
): Promise<CommunicationWithActions> {
  return auditedTenantWrite(ctx.tenantId, WRITE_EVENT, () =>
    actorTx(ctx, async (tx) => {
      const orgId = ctx.tenantId;
      await companyTx(tx, orgId, companyId);
      const roles = await actorRolesTx(tx, ctx, companyId);
      if (!roles.medicine)
        throw new ForbiddenError("Serviço de Medicina não habilitado para esta empresa.");
      // D9.1: só o coordenador do PCMSO em vigor, com identidade verificada.
      const { medicoId } = await assertActorIsCompanyCoordinator(tx, ctx, companyId);
      if (values.destination === "internal_pgr" && !roles.pgr)
        throw new ValidationError(
          "A empresa não tem o serviço de PGR no sistema: escolha PGR externo e registre o envio.",
          { destination: "PGR externo" },
        );
      const [row] = await tx
        .insert(communications)
        .values({
          orgId,
          companyId,
          basis: values.basis,
          scopeKind: values.scopeKind,
          gesId: values.scopeKind === "ges" ? values.scopeId : null,
          jobRoleId: values.scopeKind === "job_role" ? values.scopeId : null,
          workUnitId: values.scopeKind === "work_unit" ? values.scopeId : null,
          // Foto do nome do grupo: o gatilho grava a do banco (e confere a empresa).
          scopeLabel: "-",
          subject: values.subject,
          description: values.description,
          destination: values.destination,
          authoredByMedicoId: medicoId,
          createdBy: ctx.userId,
        })
        .returning();
      const [view] = await viewsTx(tx, orgId, [row]);
      return {
        ...view,
        availableEvents: availableEventsFor(view, roles, true),
      };
    }),
  );
}

export async function recordCommunicationEvent(
  ctx: TenantContext,
  id: string,
  values: PgrCommunicationEventValues,
  today: string,
): Promise<CommunicationWithActions> {
  return auditedTenantWrite(ctx.tenantId, WRITE_EVENT, () =>
    actorTx(ctx, async (tx) => {
      const orgId = ctx.tenantId;
      const row = await findTx(tx, orgId, id);
      const roles = await actorRolesTx(tx, ctx, row.companyId);
      const [before] = await viewsTx(tx, orgId, [row]);
      const isAuthor = row.createdBy === ctx.userId;
      const allowed = allowedCommunicationEvents(before.status, before.destination);
      if (!allowed.includes(values.kind))
        throw new ValidationError(
          `"${COMMUNICATION_EVENT_LABELS[values.kind]}" não cabe na situação "${before.statusLabel}".`,
        );
      if (!availableEventsFor(before, roles, isAuthor).includes(values.kind))
        throw new ForbiddenError(
          values.kind === "cancelled"
            ? "Só o autor cancela a comunicação."
            : before.destination === "internal_pgr"
              ? "Só a equipe do PGR da empresa (outra conta que não a do autor) registra ciência, resposta e encerramento."
              : "Só a equipe da Medicina da empresa registra o envio ao PGR externo e o encerramento.",
        );
      if (values.deliveredOn && values.deliveredOn > today)
        throw new ValidationError("A data do envio não pode ser futura.", {
          deliveredOn: "Data futura.",
        });
      if (values.actionPlanId) {
        const [plan] = await tx
          .select({ id: actionPlans.id })
          .from(actionPlans)
          .where(
            and(
              eq(actionPlans.orgId, orgId),
              eq(actionPlans.id, values.actionPlanId),
              eq(actionPlans.originType, "medical_communication"),
              eq(actionPlans.originId, row.id),
            ),
          )
          .limit(1);
        if (!plan) throw new ReferenceNotFoundError("actionPlanId");
      }
      await tx.insert(events).values({
        orgId,
        companyId: row.companyId,
        communicationId: row.id,
        kind: values.kind,
        note: values.note ?? null,
        actionPlanId: values.actionPlanId ?? null,
        deliveredOn: values.deliveredOn ?? null,
        actorUserId: ctx.userId,
      });
      const [view] = await viewsTx(tx, orgId, [row]);
      return { ...view, availableEvents: availableEventsFor(view, roles, isAuthor) };
    }),
  );
}

/**
 * Comunicação em aberto = sem evento de encerramento ou cancelamento (as únicas situações
 * terminais de `deriveCommunicationStatus`). Um predicado só, usado pela lista abaixo e pelo
 * `exists` do sino (`pending-items.ts`): os dois contam o mesmo conjunto.
 */
export function communicationIsOpen(orgId: string, communicationId: SQLWrapper): SQL {
  return sql`not exists (
    select 1 from public.medical_pgr_communication_events ev
    where ev.org_id = ${orgId} and ev.communication_id = ${communicationId}
      and ev.kind in ('closed', 'cancelled')
  )`;
}

/**
 * Comunicações em aberto do escritório (`/pending-items`), só o que a RLS do ator mostra.
 * Empresa, assunto e situação; nada clínico. As terminais saem na própria consulta.
 */
export async function orgOpenCommunicationsTx(
  tx: TenantTransaction,
  orgId: string,
): Promise<
  {
    id: string;
    companyId: string;
    companyName: string;
    subject: string;
    statusLabel: string;
    createdAt: string;
  }[]
> {
  const rows = await tx
    .select({ row: communications, companyName: companies.razaoSocial })
    .from(communications)
    .innerJoin(
      companies,
      and(eq(companies.id, communications.companyId), eq(companies.orgId, orgId)),
    )
    .where(
      and(eq(communications.orgId, orgId), communicationIsOpen(orgId, communications.id)),
    )
    .orderBy(asc(communications.createdAt));
  if (!rows.length) return [];
  // Só a situação (rótulo) das abertas: já filtradas, nenhuma é descartada aqui.
  const evs = await tx
    .select({ communicationId: events.communicationId, kind: events.kind })
    .from(events)
    .where(
      and(
        eq(events.orgId, orgId),
        inArray(
          events.communicationId,
          rows.map((r) => r.row.id),
        ),
      ),
    );
  return rows.map((r) => {
    const status = deriveCommunicationStatus(
      evs.filter((e) => e.communicationId === r.row.id),
    );
    return {
      id: r.row.id,
      companyId: r.row.companyId,
      companyName: r.companyName ?? "Empresa",
      subject: r.row.subject,
      statusLabel: COMMUNICATION_STATUS_LABELS[status],
      createdAt: r.row.createdAt.toISOString(),
    };
  });
}

/** Origem de plano de ação (D9.5): existe no tenant e é visível ao ator. */
export async function communicationOriginTx(
  tx: TenantTransaction,
  orgId: string,
  ids: string[],
): Promise<
  {
    id: string;
    companyId: string;
    subject: string;
    scopeLabel: string;
    companyName: string | null;
  }[]
> {
  if (!ids.length) return [];
  return tx
    .select({
      id: communications.id,
      companyId: communications.companyId,
      subject: communications.subject,
      scopeLabel: communications.scopeLabel,
      companyName: companies.razaoSocial,
    })
    .from(communications)
    .leftJoin(companies, eq(companies.id, communications.companyId))
    .where(and(eq(communications.orgId, orgId), inArray(communications.id, ids)));
}

/**
 * Quantas comunicações da Medicina ao PGR DO SISTEMA (`internal_pgr`) desta empresa seguem em aberto
 * (§13, resíduo 10): alimenta só um aviso na conferência do PGR. Devolve um número — nem assunto,
 * nem descrição, nem escopo saem daqui. Sob a RLS do ator (módulo e escopo por empresa).
 */
export async function countOpenInternalCommunications(
  orgId: string,
  companyId: string,
): Promise<number> {
  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select({ id: communications.id })
      .from(communications)
      .where(
        and(
          eq(communications.orgId, orgId),
          eq(communications.companyId, companyId),
          eq(communications.destination, "internal_pgr"),
        ),
      );
    if (!rows.length) return 0;
    const evs = await tx
      .select({ communicationId: events.communicationId, kind: events.kind })
      .from(events)
      .where(
        and(
          eq(events.orgId, orgId),
          inArray(
            events.communicationId,
            rows.map((r) => r.id),
          ),
        ),
      );
    return rows.filter((r) =>
      OPEN_COMMUNICATION_STATUSES.includes(
        deriveCommunicationStatus(evs.filter((e) => e.communicationId === r.id)),
      ),
    ).length;
  });
}
