import "server-only";

import { and, asc, count, eq, inArray, max, sql } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { isEligibleCampaignResponsible } from "@/shared/domains/medicine/health-campaigns";
import { DuplicateError } from "@/shared/errors/duplicate-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
import { toDomainRole } from "@/shared/tenant/roles";

import { withOrg, type TenantTransaction } from "../with-org";
import { actorWholeCompanyScope } from "../schema/access-scope-policy";
import { companies } from "../schema/companies";
import { companyHealthCampaigns as campaigns } from "../schema/health-campaigns";
import { medicalExamPlans } from "../schema/medical-exam-plans";
import { orgMemberships } from "../schema/org-memberships";
import {
  pcmsoActionCycles as cycles,
  pcmsoScheduleActions as actions,
  pcmsoScheduleEvents as events,
  pcmsoScheduleExamTargets as targets,
  type PcmsoActionCycle,
  type PcmsoScheduleAction,
  type PcmsoScheduleEvent,
  type PcmsoScheduleExamTarget,
} from "../schema/pcmso-action-schedule";
import { assertCompanyModuleTx } from "./company-modules";
import { auditedTenantWrite } from "./audited-write";

/**
 * Cronograma anual de ações do PCMSO (NOB-110, F5a). Toda leitura e escrita confere a empresa do
 * tenant, a Medicina habilitada e o acesso à empresa inteira (D14: com escopo parcial o cronograma
 * sairia incompleto); a RLS repete o isolamento, o módulo e a autoria. O ator da sessão vai para o
 * banco. As regras que dependem do histórico ficam nos gatilhos da 0114: as mensagens deles (23514)
 * sobem como `VALIDATION` com o texto original.
 */
async function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

export const RESTRICTED_SCOPE_MESSAGE =
  "Seu acesso está restrito a parte da empresa: o cronograma anual sairia incompleto. Peça acesso à empresa inteira.";

async function assertCompanyTx(tx: TenantTransaction, orgId: string, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
  await assertCompanyModuleTx(tx, orgId, companyId, "medicine");
  const [{ whole }] = await tx
    .select({ whole: actorWholeCompanyScope(sql`${companyId}::uuid`) })
    .from(sql`(select 1) as one`);
  if (!whole) throw new ValidationError(RESTRICTED_SCOPE_MESSAGE);
}

async function cycleTx(
  tx: TenantTransaction,
  orgId: string,
  cycleId: string,
  { lock = false } = {},
): Promise<PcmsoActionCycle> {
  const [first] = await tx
    .select()
    .from(cycles)
    .where(and(eq(cycles.orgId, orgId), eq(cycles.id, cycleId)))
    .limit(1);
  if (!first) throw new NotFoundError();
  await assertCompanyTx(tx, orgId, first.companyId);
  if (!lock || first.status === "closed") return first;
  // FOR UPDATE passa pela policy de UPDATE (ciclo não encerrado): só trava o que pode mudar.
  const [locked] = await tx
    .select()
    .from(cycles)
    .where(and(eq(cycles.orgId, orgId), eq(cycles.id, cycleId)))
    .for("update");
  return locked ?? first;
}

async function actionTx(
  tx: TenantTransaction,
  orgId: string,
  actionId: string,
): Promise<{ action: PcmsoScheduleAction; cycle: PcmsoActionCycle }> {
  const [action] = await tx
    .select()
    .from(actions)
    .where(and(eq(actions.orgId, orgId), eq(actions.id, actionId)))
    .limit(1);
  if (!action) throw new NotFoundError();
  const cycle = await cycleTx(tx, orgId, action.cycleId, { lock: true });
  return { action, cycle };
}

/** Erro de gatilho da 0114 (23514 com constraint `pcmso_*`) → `VALIDATION` com a mensagem dele. */
function guardMessage(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    if (typeof current !== "object") return null;
    const pg = current as {
      code?: string;
      constraint_name?: string;
      message?: string;
      cause?: unknown;
    };
    if (pg.code === "23514" && pg.constraint_name?.startsWith("pcmso_") && pg.message)
      return pg.message;
    current = pg.cause;
  }
  return null;
}

function constraintOf(error: unknown, code: string): string | null {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    if (typeof current !== "object") return null;
    const pg = current as { code?: string; constraint_name?: string; cause?: unknown };
    if (pg.code === code) return pg.constraint_name ?? "";
    current = pg.cause;
  }
  return null;
}

async function mapErrors<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const guard = guardMessage(error);
    if (guard) throw new ValidationError(guard);
    const unique = constraintOf(error, "23505");
    if (unique === "uq_pcmso_action_cycles_start")
      throw new DuplicateError("Já existe um ciclo da empresa começando neste mês.", {
        field: "startMonth",
      });
    if (unique === "uq_pcmso_schedule_events_voids")
      throw new DuplicateError("Este registro já foi anulado.");
    if (unique === "uq_pcmso_schedule_actions_campaign")
      throw new DuplicateError("Esta campanha já está vinculada a outra ação do ciclo.", {
        field: "healthCampaignId",
      });
    if (unique === "uq_pcmso_schedule_events_cycle_once")
      throw new DuplicateError("Este ciclo já tem esse registro.");
    throw error;
  }
}

function write<T>(
  ctx: TenantContext,
  op: string,
  fn: (tx: TenantTransaction) => Promise<T>,
) {
  return auditedTenantWrite(
    ctx.tenantId,
    `medicine.pcmso_action_schedule.${op}_rejected`,
    () => mapErrors(() => actorTx(ctx, fn)),
  );
}

/** Conta do escritório indicada como responsável: mesma regra das campanhas (equipe com acesso). */
async function assertResponsibleTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  userId: string | null | undefined,
) {
  if (!userId) return;
  const [member] = await tx
    .select({
      role: orgMemberships.role,
      scopedCompanyId: orgMemberships.scopedCompanyId,
    })
    .from(orgMemberships)
    .where(and(eq(orgMemberships.orgId, orgId), eq(orgMemberships.userId, userId)))
    .limit(1);
  if (
    !member ||
    !isEligibleCampaignResponsible(
      { role: toDomainRole(member.role), scopedCompanyId: member.scopedCompanyId },
      companyId,
    )
  ) {
    const message =
      "Responsável precisa ser da equipe do escritório com acesso à empresa.";
    throw new ValidationError(message, { responsibleUserId: message });
  }
}

const snapshotOf = (row: PcmsoScheduleAction) => JSON.parse(JSON.stringify(row));

// ── Ciclos ──────────────────────────────────────────────────────────────────

export async function listCycles(
  ctx: TenantContext,
  companyId: string,
): Promise<PcmsoActionCycle[]> {
  return actorTx(ctx, async (tx) => {
    await assertCompanyTx(tx, ctx.tenantId, companyId);
    return tx
      .select()
      .from(cycles)
      .where(and(eq(cycles.orgId, ctx.tenantId), eq(cycles.companyId, companyId)))
      .orderBy(asc(cycles.startMonth));
  });
}

export async function getCycle(ctx: TenantContext, cycleId: string) {
  return actorTx(ctx, async (tx) => {
    const cycle = await cycleTx(tx, ctx.tenantId, cycleId);
    const rows = await tx
      .select()
      .from(actions)
      .where(and(eq(actions.orgId, ctx.tenantId), eq(actions.cycleId, cycleId)))
      .orderBy(asc(actions.itemNumber));
    return { cycle, actions: rows };
  });
}

/** Ciclo, ações, eventos e metas (só ids, códigos e datas) para o cálculo da visão. */
export async function loadCycleData(ctx: TenantContext, cycleId: string) {
  return actorTx(ctx, async (tx) => {
    const cycle = await cycleTx(tx, ctx.tenantId, cycleId);
    const scope = (table: typeof actions | typeof events | typeof targets) =>
      and(eq(table.orgId, ctx.tenantId), eq(table.cycleId, cycleId));
    const [actionRows, eventRows, targetRows] = await Promise.all([
      tx.select().from(actions).where(scope(actions)).orderBy(asc(actions.itemNumber)),
      tx
        .select()
        .from(events)
        .where(scope(events))
        .orderBy(asc(events.recordedAt), asc(events.id)),
      tx.select().from(targets).where(scope(targets)),
    ]);
    return { cycle, actions: actionRows, events: eventRows, targets: targetRows };
  });
}

/**
 * Ciclo da empresa que começa no mês informado (dia 1), para os documentos do PCMSO (F5b §8.1).
 * Confere empresa do tenant e Medicina (a RLS repete), como a geração e a conferência da prévia do
 * PCMSO; não exige escopo da empresa inteira (a prévia não exigia, e estas tabelas não são
 * filtradas por escopo, então o retrato sai inteiro). Sem ciclo nesse mês → `null`.
 */
async function cycleByStartMonthTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  startMonth: string,
): Promise<PcmsoActionCycle | null> {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
  await assertCompanyModuleTx(tx, orgId, companyId, "medicine");
  const [cycle] = await tx
    .select()
    .from(cycles)
    .where(
      and(
        eq(cycles.orgId, orgId),
        eq(cycles.companyId, companyId),
        eq(cycles.startMonth, startMonth),
      ),
    )
    .limit(1);
  return cycle ?? null;
}

/** Situação do ciclo que começa no mês (conferência do PCMSO); `null` sem ciclo. */
export async function findCycleByStartMonth(
  ctx: TenantContext,
  companyId: string,
  startMonth: string,
): Promise<PcmsoActionCycle | null> {
  return actorTx(ctx, (tx) =>
    cycleByStartMonthTx(tx, ctx.tenantId, companyId, startMonth),
  );
}

/** Ciclo que começa no mês com ações, eventos e metas (só ids, códigos e datas); `null` sem ciclo. */
export async function findCycleDataByStartMonth(
  ctx: TenantContext,
  companyId: string,
  startMonth: string,
) {
  return actorTx(ctx, async (tx) => {
    const orgId = ctx.tenantId;
    const cycle = await cycleByStartMonthTx(tx, orgId, companyId, startMonth);
    if (!cycle) return null;
    const scope = (table: typeof actions | typeof events | typeof targets) =>
      and(eq(table.orgId, orgId), eq(table.cycleId, cycle.id));
    const [actionRows, eventRows, targetRows] = await Promise.all([
      tx.select().from(actions).where(scope(actions)).orderBy(asc(actions.itemNumber)),
      tx
        .select()
        .from(events)
        .where(scope(events))
        .orderBy(asc(events.recordedAt), asc(events.id)),
      tx.select().from(targets).where(scope(targets)),
    ]);
    return { cycle, actions: actionRows, events: eventRows, targets: targetRows };
  });
}

export async function createCycle(
  ctx: TenantContext,
  companyId: string,
  values: { startMonth: string; note: string | null },
): Promise<PcmsoActionCycle> {
  return write(ctx, "create_cycle", async (tx) => {
    await assertCompanyTx(tx, ctx.tenantId, companyId);
    const [row] = await tx
      .insert(cycles)
      .values({
        orgId: ctx.tenantId,
        companyId,
        startMonth: values.startMonth,
        // O gatilho recalcula (= início + 11 meses); o CHECK confere.
        endMonth: values.startMonth,
        note: values.note,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
      })
      .returning();
    return row;
  });
}

export async function updateCycle(
  ctx: TenantContext,
  cycleId: string,
  values: { startMonth?: string; note?: string | null },
): Promise<PcmsoActionCycle> {
  return write(ctx, "update_cycle", async (tx) => {
    const cycle = await cycleTx(tx, ctx.tenantId, cycleId, { lock: true });
    if (cycle.status === "closed")
      throw new ValidationError("Ciclo encerrado não é alterado.");
    if (values.startMonth && values.startMonth !== cycle.startMonth) {
      if (cycle.status !== "draft")
        throw new ValidationError(
          "O mês inicial só muda com o ciclo em rascunho (antes da aprovação).",
          { startMonth: "O mês inicial só muda com o ciclo em rascunho." },
        );
      // Conta no SQL, a partir da coluna (um array JS interpolado vira lista de parâmetros).
      const end = sql`(${values.startMonth}::date + interval '11 months')::date`;
      const [outside] = await tx
        .select({ n: count() })
        .from(actions)
        .where(
          and(
            eq(actions.orgId, ctx.tenantId),
            eq(actions.cycleId, cycleId),
            sql`exists (select 1 from unnest(${actions.plannedMonths}) as m(month)
              where m.month < ${values.startMonth}::date or m.month > ${end})`,
          ),
        );
      if (outside.n > 0)
        throw new ValidationError(
          "Há ações com meses programados fora do novo período. Ajuste os meses das ações antes de mudar o mês inicial.",
          { startMonth: "Ações com meses fora do novo período." },
        );
    }
    const [row] = await tx
      .update(cycles)
      .set({
        ...(values.startMonth ? { startMonth: values.startMonth } : {}),
        ...(values.note !== undefined ? { note: values.note } : {}),
        updatedBy: ctx.userId,
      })
      .where(and(eq(cycles.orgId, ctx.tenantId), eq(cycles.id, cycleId)))
      .returning();
    return row;
  });
}

export const CYCLE_DELETE_ONLY_DRAFT_MESSAGE =
  "Só ciclo em rascunho (programação não aprovada) é excluído. Ciclo aprovado é encerrado, nunca apagado.";

/** Exclui ciclo em rascunho com as ações dele (rascunho não tem eventos nem metas). */
export async function deleteCycle(ctx: TenantContext, cycleId: string): Promise<void> {
  await write(ctx, "delete_cycle", async (tx) => {
    const cycle = await cycleTx(tx, ctx.tenantId, cycleId, { lock: true });
    if (cycle.status !== "draft")
      throw new ValidationError(CYCLE_DELETE_ONLY_DRAFT_MESSAGE);
    await tx
      .delete(actions)
      .where(and(eq(actions.orgId, ctx.tenantId), eq(actions.cycleId, cycleId)));
    const deleted = await tx
      .delete(cycles)
      .where(and(eq(cycles.orgId, ctx.tenantId), eq(cycles.id, cycleId)))
      .returning({ id: cycles.id });
    if (!deleted.length) throw new ValidationError(CYCLE_DELETE_ONLY_DRAFT_MESSAGE);
  });
}

export async function cycleDependents(ctx: TenantContext, cycleId: string) {
  return actorTx(ctx, async (tx) => {
    await cycleTx(tx, ctx.tenantId, cycleId);
    const countOf = async (table: typeof actions | typeof events | typeof targets) => {
      const [row] = await tx
        .select({ n: count() })
        .from(table)
        .where(and(eq(table.orgId, ctx.tenantId), eq(table.cycleId, cycleId)));
      return row.n;
    };
    return {
      actions: await countOf(actions),
      examTargets: await countOf(targets),
      events: await countOf(events),
    };
  });
}

// ── Ações ───────────────────────────────────────────────────────────────────

export type ScheduleActionWrite = {
  category: string;
  sourceKind: string;
  examType: string | null;
  examScope: string | null;
  healthCampaignId: string | null;
  what: string;
  who: string;
  how: string;
  where: string;
  why: string;
  responsibleUserId: string | null;
  /** Datas (dia 1). */
  plannedMonths: string[];
  notes: string | null;
};

async function insertActionTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  cycle: PcmsoActionCycle,
  values: ScheduleActionWrite,
): Promise<PcmsoScheduleAction> {
  if (cycle.status === "closed")
    throw new ValidationError("Ciclo encerrado não recebe ação nova.");
  if (values.healthCampaignId) {
    const [campaign] = await tx
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(
        and(
          eq(campaigns.orgId, ctx.tenantId),
          eq(campaigns.companyId, cycle.companyId),
          eq(campaigns.id, values.healthCampaignId),
        ),
      )
      .limit(1);
    if (!campaign)
      throw new ReferenceNotFoundError("Campanha de saúde não encontrada nesta empresa.");
  }
  await assertResponsibleTx(tx, ctx.tenantId, cycle.companyId, values.responsibleUserId);
  const [{ last }] = await tx
    .select({ last: max(actions.itemNumber) })
    .from(actions)
    .where(and(eq(actions.orgId, ctx.tenantId), eq(actions.cycleId, cycle.id)));
  const [row] = await tx
    .insert(actions)
    .values({
      ...values,
      orgId: ctx.tenantId,
      companyId: cycle.companyId,
      cycleId: cycle.id,
      itemNumber: (last ?? 0) + 1,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    })
    .returning();
  if (row.addedAfterBaseline)
    await tx.insert(events).values({
      orgId: ctx.tenantId,
      companyId: cycle.companyId,
      cycleId: cycle.id,
      actionId: row.id,
      kind: "action_added",
      snapshot: snapshotOf(row),
      recordedBy: ctx.userId,
    });
  return row;
}

export async function listActions(ctx: TenantContext, cycleId: string) {
  return (await getCycle(ctx, cycleId)).actions;
}

export async function getAction(ctx: TenantContext, actionId: string) {
  return actorTx(ctx, async (tx) => {
    const [action] = await tx
      .select()
      .from(actions)
      .where(and(eq(actions.orgId, ctx.tenantId), eq(actions.id, actionId)))
      .limit(1);
    if (!action) throw new NotFoundError();
    const cycle = await cycleTx(tx, ctx.tenantId, action.cycleId);
    const eventRows = await tx
      .select()
      .from(events)
      .where(and(eq(events.orgId, ctx.tenantId), eq(events.actionId, actionId)))
      .orderBy(asc(events.recordedAt), asc(events.id));
    return { action, cycle, events: eventRows };
  });
}

export async function createAction(
  ctx: TenantContext,
  cycleId: string,
  values: ScheduleActionWrite,
): Promise<PcmsoScheduleAction> {
  return write(ctx, "create_action", async (tx) => {
    const cycle = await cycleTx(tx, ctx.tenantId, cycleId, { lock: true });
    return insertActionTx(tx, ctx, cycle, values);
  });
}

/**
 * Ações sugeridas: cria só as que ainda não existem pela chave (categoria, fonte, exame,
 * campanha), sob a trava do ciclo (idempotente também sob concorrência).
 */
export async function insertSuggestedActions(
  ctx: TenantContext,
  cycleId: string,
  build: (
    existing: PcmsoScheduleAction[],
    cycle: PcmsoActionCycle,
  ) => ScheduleActionWrite[],
): Promise<PcmsoScheduleAction[]> {
  return write(ctx, "suggest", async (tx) => {
    const cycle = await cycleTx(tx, ctx.tenantId, cycleId, { lock: true });
    if (cycle.status === "closed")
      throw new ValidationError("Ciclo encerrado não recebe ação nova.");
    const existing = await tx
      .select()
      .from(actions)
      .where(and(eq(actions.orgId, ctx.tenantId), eq(actions.cycleId, cycleId)));
    const created: PcmsoScheduleAction[] = [];
    for (const values of build(existing, cycle))
      created.push(await insertActionTx(tx, ctx, cycle, values));
    return created;
  });
}

export async function updateAction(
  ctx: TenantContext,
  actionId: string,
  values: {
    what: string;
    who: string;
    how: string;
    where: string;
    why: string;
    /** `undefined` mantém o responsável atual; `null` limpa. */
    responsibleUserId?: string | null;
    plannedMonths?: string[];
    notes: string | null;
  },
): Promise<PcmsoScheduleAction> {
  return write(ctx, "update_action", async (tx) => {
    const { action, cycle } = await actionTx(tx, ctx.tenantId, actionId);
    if (cycle.status === "closed")
      throw new ValidationError("Ciclo encerrado não aceita alteração nas ações.");
    const sameMonths =
      !values.plannedMonths ||
      JSON.stringify([...values.plannedMonths].sort()) ===
        JSON.stringify([...action.plannedMonths].sort());
    if (!sameMonths && cycle.status !== "draft")
      throw new ValidationError(
        "A programação original não muda depois da aprovação: registre uma reprogramação do mês.",
        { plannedMonths: "Use a reprogramação." },
      );
    const responsibleChanged =
      values.responsibleUserId !== undefined &&
      values.responsibleUserId !== action.responsibleUserId;
    if (responsibleChanged)
      await assertResponsibleTx(
        tx,
        ctx.tenantId,
        cycle.companyId,
        values.responsibleUserId ?? null,
      );
    const [row] = await tx
      .update(actions)
      .set({
        what: values.what,
        who: values.who,
        how: values.how,
        where: values.where,
        why: values.why,
        ...(values.responsibleUserId !== undefined
          ? { responsibleUserId: values.responsibleUserId }
          : {}),
        notes: values.notes,
        ...(sameMonths ? {} : { plannedMonths: [...values.plannedMonths!].sort() }),
        updatedBy: ctx.userId,
      })
      .where(and(eq(actions.orgId, ctx.tenantId), eq(actions.id, actionId)))
      .returning();
    if (cycle.status !== "draft")
      await tx.insert(events).values({
        orgId: ctx.tenantId,
        companyId: cycle.companyId,
        cycleId: cycle.id,
        actionId,
        kind: "action_updated",
        snapshot: snapshotOf(row),
        recordedBy: ctx.userId,
      });
    return row;
  });
}

export const ACTION_DELETE_ONLY_DRAFT_MESSAGE =
  "Só ação de ciclo em rascunho é excluída. Depois da aprovação, cancele a ação (com motivo).";

export async function deleteAction(ctx: TenantContext, actionId: string): Promise<void> {
  await write(ctx, "delete_action", async (tx) => {
    const { cycle } = await actionTx(tx, ctx.tenantId, actionId);
    if (cycle.status !== "draft")
      throw new ValidationError(ACTION_DELETE_ONLY_DRAFT_MESSAGE);
    const deleted = await tx
      .delete(actions)
      .where(and(eq(actions.orgId, ctx.tenantId), eq(actions.id, actionId)))
      .returning({ id: actions.id });
    if (!deleted.length) throw new ValidationError(ACTION_DELETE_ONLY_DRAFT_MESSAGE);
  });
}

// ── Aprovação e encerramento ────────────────────────────────────────────────

export type NewTargetRow = Omit<
  PcmsoScheduleExamTarget,
  "id" | "orgId" | "companyId" | "cycleId" | "createdBy" | "createdAt"
>;

export const BASELINE_CHANGED_MESSAGE =
  "A programação mudou enquanto era aprovada (ação incluída, alterada, mês inicial ou plano de exames aprovado). Confira e aprove de novo.";

/**
 * Aprova a programação numa transação: metas (ciclo ainda em rascunho), evento `baselined` com o
 * retrato e o hash, e a mudança do ciclo. A trava do ciclo impede dupla aprovação.
 */
export async function baselineCycle(
  ctx: TenantContext,
  cycleId: string,
  /**
   * Cálculo feito FORA da transação (o pool do runtime tem uma conexão só): recebe o ciclo, as
   * ações e o plano de exames aprovado lidos sob a trava e confere que são os mesmos usados no
   * cálculo.
   */
  build: (
    cycle: PcmsoActionCycle,
    actions: PcmsoScheduleAction[],
    approvedPlan: { id: string; version: number } | null,
  ) => { targets: NewTargetRow[]; snapshot: unknown; sha256: string },
): Promise<PcmsoActionCycle> {
  return write(ctx, "baseline", async (tx) => {
    const cycle = await cycleTx(tx, ctx.tenantId, cycleId, { lock: true });
    if (cycle.status !== "draft")
      throw new ValidationError("A programação deste ciclo já foi aprovada.");
    const actionRows = await tx
      .select()
      .from(actions)
      .where(and(eq(actions.orgId, ctx.tenantId), eq(actions.cycleId, cycleId)))
      .orderBy(asc(actions.itemNumber));
    if (!actionRows.length)
      throw new ValidationError(
        "Cadastre ou sugira as ações do ciclo antes de aprovar a programação.",
      );
    const [approvedPlan] = await tx
      .select({ id: medicalExamPlans.id, version: medicalExamPlans.version })
      .from(medicalExamPlans)
      .where(
        and(
          eq(medicalExamPlans.orgId, ctx.tenantId),
          eq(medicalExamPlans.companyId, cycle.companyId),
          eq(medicalExamPlans.status, "approved"),
        ),
      )
      .limit(1);
    const built = build(cycle, actionRows, approvedPlan ?? null);
    const base = {
      orgId: ctx.tenantId,
      companyId: cycle.companyId,
      cycleId,
      createdBy: ctx.userId,
    };
    for (let i = 0; i < built.targets.length; i += 500)
      await tx
        .insert(targets)
        .values(built.targets.slice(i, i + 500).map((t) => ({ ...t, ...base })));
    await tx.insert(events).values({
      orgId: ctx.tenantId,
      companyId: cycle.companyId,
      cycleId,
      kind: "baselined",
      snapshot: built.snapshot,
      recordedBy: ctx.userId,
    });
    const [row] = await tx
      .update(cycles)
      .set({
        status: "baselined",
        baselinedAt: new Date(),
        baselinedBy: ctx.userId,
        baselineSha256: built.sha256,
        updatedBy: ctx.userId,
      })
      .where(and(eq(cycles.orgId, ctx.tenantId), eq(cycles.id, cycleId)))
      .returning();
    return row;
  });
}

export async function closeCycle(
  ctx: TenantContext,
  cycleId: string,
  note: string | null,
): Promise<PcmsoActionCycle> {
  return write(ctx, "close", async (tx) => {
    const cycle = await cycleTx(tx, ctx.tenantId, cycleId, { lock: true });
    if (cycle.status !== "baselined")
      throw new ValidationError(
        cycle.status === "draft"
          ? "Aprove a programação antes de encerrar o ciclo."
          : "O ciclo já está encerrado.",
      );
    await tx.insert(events).values({
      orgId: ctx.tenantId,
      companyId: cycle.companyId,
      cycleId,
      kind: "closed",
      reason: note,
      recordedBy: ctx.userId,
    });
    const [row] = await tx
      .update(cycles)
      .set({
        status: "closed",
        closedAt: new Date(),
        closedBy: ctx.userId,
        updatedBy: ctx.userId,
      })
      .where(and(eq(cycles.orgId, ctx.tenantId), eq(cycles.id, cycleId)))
      .returning();
    return row;
  });
}

// ── Eventos ─────────────────────────────────────────────────────────────────

export async function listCycleEvents(
  ctx: TenantContext,
  cycleId: string,
): Promise<
  (PcmsoScheduleEvent & { actionItem: number | null; actionWhat: string | null })[]
> {
  return actorTx(ctx, async (tx) => {
    await cycleTx(tx, ctx.tenantId, cycleId);
    return tx
      .select({
        id: events.id,
        orgId: events.orgId,
        companyId: events.companyId,
        cycleId: events.cycleId,
        actionId: events.actionId,
        kind: events.kind,
        slotMonth: events.slotMonth,
        fromMonth: events.fromMonth,
        toMonth: events.toMonth,
        performedOn: events.performedOn,
        evidenceReference: events.evidenceReference,
        reason: events.reason,
        snapshot: events.snapshot,
        voidsId: events.voidsId,
        recordedBy: events.recordedBy,
        recordedAt: events.recordedAt,
        actionItem: actions.itemNumber,
        actionWhat: actions.what,
      })
      .from(events)
      .leftJoin(
        actions,
        and(eq(actions.id, events.actionId), eq(actions.orgId, events.orgId)),
      )
      .where(and(eq(events.orgId, ctx.tenantId), eq(events.cycleId, cycleId)))
      .orderBy(asc(events.recordedAt), asc(events.id));
  });
}

export type ScheduleEventWrite = {
  kind: "rescheduled" | "performed" | "justified" | "cancelled" | "note";
  slotMonth: string | null;
  fromMonth: string | null;
  toMonth: string | null;
  performedOn: string | null;
  evidenceReference: string | null;
  reason: string | null;
};

/**
 * Grava um registro da ação. `prepare` recebe a ação, o ciclo e os eventos (sob a trava do ciclo)
 * e devolve os campos finais (ex.: o mês de origem da reprogramação = mês atual do slot).
 */
export async function recordEvent(
  ctx: TenantContext,
  actionId: string,
  prepare: (input: {
    action: PcmsoScheduleAction;
    cycle: PcmsoActionCycle;
    events: PcmsoScheduleEvent[];
  }) => ScheduleEventWrite | Promise<ScheduleEventWrite>,
): Promise<PcmsoScheduleEvent> {
  return write(ctx, "record_event", async (tx) => {
    const { action, cycle } = await actionTx(tx, ctx.tenantId, actionId);
    const eventRows = await tx
      .select()
      .from(events)
      .where(and(eq(events.orgId, ctx.tenantId), eq(events.actionId, actionId)))
      .orderBy(asc(events.recordedAt), asc(events.id));
    const values = await prepare({ action, cycle, events: eventRows });
    const [row] = await tx
      .insert(events)
      .values({
        ...values,
        orgId: ctx.tenantId,
        companyId: cycle.companyId,
        cycleId: cycle.id,
        actionId,
        recordedBy: ctx.userId,
      })
      .returning();
    return row;
  });
}

export async function listActionEvents(ctx: TenantContext, actionId: string) {
  return (await getAction(ctx, actionId)).events;
}

export async function voidEvent(
  ctx: TenantContext,
  eventId: string,
  reason: string,
): Promise<PcmsoScheduleEvent> {
  return write(ctx, "void_event", async (tx) => {
    const [target] = await tx
      .select()
      .from(events)
      .where(and(eq(events.orgId, ctx.tenantId), eq(events.id, eventId)))
      .limit(1);
    if (!target) throw new NotFoundError();
    await cycleTx(tx, ctx.tenantId, target.cycleId, { lock: true });
    if (!target.actionId)
      throw new ValidationError(
        "A aprovação e o encerramento do ciclo não são anulados.",
      );
    const [row] = await tx
      .insert(events)
      .values({
        orgId: ctx.tenantId,
        companyId: target.companyId,
        cycleId: target.cycleId,
        actionId: target.actionId,
        kind: "voided",
        voidsId: target.id,
        reason,
        recordedBy: ctx.userId,
      })
      .returning();
    return row;
  });
}

// ── Dependências externas (IN_USE) ──────────────────────────────────────────

/** Campanhas ligadas a alguma ação do cronograma anual (a FK não deixa excluir). */
export async function campaignsInScheduleTx(
  tx: TenantTransaction,
  orgId: string,
  campaignIds: string[],
): Promise<string[]> {
  if (!campaignIds.length) return [];
  const rows = await tx
    .select({ id: actions.healthCampaignId })
    .from(actions)
    .where(and(eq(actions.orgId, orgId), inArray(actions.healthCampaignId, campaignIds)));
  return rows.map((r) => r.id).filter((id): id is string => !!id);
}
