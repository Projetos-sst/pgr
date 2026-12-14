import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import { getExamPlan, listExamPlans } from "@/shared/db/repositories/medical-exam-plans";
import { loadNominalScheduleSources } from "@/shared/db/repositories/nominal-schedule";
import * as repo from "@/shared/db/repositories/pcmso-action-schedule";
import {
  loadPendingSources,
  loadScheduleFacts,
  loadSuggestionSources,
} from "@/shared/db/repositories/pcmso-action-schedule-facts";
import type {
  PcmsoActionCycle,
  PcmsoScheduleAction,
  PcmsoScheduleEvent,
  PcmsoScheduleExamTarget,
} from "@/shared/db/schema/pcmso-action-schedule";
import {
  actionCycleBaselineSchema,
  actionCycleCloseSchema,
  actionCycleCreateSchema,
  actionCycleUpdateSchema,
  buildActionScheduleView,
  buildPending,
  currentSlotMonth,
  cyclePeriod,
  dateLabel,
  matchExamTargets,
  monthStartDate,
  scheduleActionCreateSchema,
  scheduleActionUpdateSchema,
  scheduleEventInputSchema,
  scheduleEventVoidSchema,
  scheduleViewQuerySchema,
  type ActionInput,
  type ActionScheduleView,
  type CycleInput,
  type EventInput,
  type PendingItem,
  type TargetInput,
} from "@/shared/domains/medicine/action-schedule";
import {
  baselineFactsBefore,
  examTargetsFromNominal,
} from "@/shared/domains/medicine/action-schedule-realization";
import {
  aggregatePending,
  analyticalScheduleAnnex,
} from "@/shared/domains/medicine/action-schedule-documents";
import {
  actionKey,
  suggestDefaultActions,
} from "@/shared/domains/medicine/action-schedule-suggestions";
import { buildNominalSchedule } from "@/shared/domains/medicine/nominal-schedule";
import type { PcmsoActionCycleSource } from "@/shared/domains/medicine/pcmso-composition";
import { medicalSourceFingerprint } from "@/shared/domains/medicine/source-fingerprint";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { ValidationError } from "@/shared/errors/validation-error";

import { schedulePlanItems } from "./nominal-schedule-core";

/**
 * Núcleo do cronograma anual de ações do PCMSO (NOB-110, F5a), compartilhado pelas Server Actions
 * e pelo REST. Valida com Zod, chama o repositório (empresa, Medicina, escopo inteiro e ator) e
 * calcula a visão com as funções puras do domínio. Só datas, tipos e códigos: nenhum resultado,
 * aptidão ou diagnóstico entra no cronograma.
 */

const uuid = (label: string) => (id: string) =>
  requiredUuid(`${label} inválido.`).parse(id);
const companyId = uuid("Empresa");
const cycleId = uuid("Ciclo");
const actionId = uuid("Ação");
const eventId = uuid("Registro");

const iso = (v: Date | string | null) =>
  v === null ? null : typeof v === "string" ? v : v.toISOString();

function cycleInput(c: PcmsoActionCycle): CycleInput {
  return {
    id: c.id,
    startMonth: c.startMonth,
    endMonth: c.endMonth,
    status: c.status,
    baselinedAt: iso(c.baselinedAt),
    closedAt: iso(c.closedAt),
    baselineSha256: c.baselineSha256,
  };
}

function actionInput(a: PcmsoScheduleAction): ActionInput {
  return {
    id: a.id,
    itemNumber: a.itemNumber,
    category: a.category as ActionInput["category"],
    sourceKind: a.sourceKind as ActionInput["sourceKind"],
    examType: a.examType as ActionInput["examType"],
    examScope: a.examScope as ActionInput["examScope"],
    healthCampaignId: a.healthCampaignId,
    what: a.what,
    who: a.who,
    how: a.how,
    where: a.where,
    why: a.why,
    responsibleUserId: a.responsibleUserId,
    plannedMonths: a.plannedMonths,
    addedAfterBaseline: a.addedAfterBaseline,
    notes: a.notes,
  };
}

function eventInput(e: PcmsoScheduleEvent): EventInput {
  return {
    id: e.id,
    actionId: e.actionId,
    kind: e.kind,
    slotMonth: e.slotMonth,
    fromMonth: e.fromMonth,
    toMonth: e.toMonth,
    performedOn: e.performedOn,
    evidenceReference: e.evidenceReference,
    reason: e.reason,
    voidsId: e.voidsId,
    recordedBy: e.recordedBy,
    recordedAt: iso(e.recordedAt)!,
  };
}

function targetInput(t: PcmsoScheduleExamTarget): TargetInput {
  return {
    id: t.id,
    actionId: t.actionId,
    employeeId: t.employeeId,
    examType: t.examType,
    procedureCode: t.procedureCode,
    otherDescription: t.otherDescription,
    occurrence: t.occurrence,
    dueMonth: t.dueMonth,
    basis: t.basis,
    basisDate: t.basisDate,
    carriedOver: t.carriedOver,
  };
}

// ── Ciclos ──────────────────────────────────────────────────────────────────

export async function listActionCycles(ctx: TenantContext, company: string) {
  const id = companyId(company);
  const cycles = await repo.listCycles(ctx, id);
  return { companyId: id, today: todayInSaoPaulo(), cycles };
}

export async function getActionCycle(ctx: TenantContext, id: string) {
  return repo.getCycle(ctx, cycleId(id));
}

export async function createActionCycle(
  ctx: TenantContext,
  company: string,
  input: unknown,
) {
  const values = actionCycleCreateSchema.parse(input);
  return repo.createCycle(ctx, companyId(company), {
    startMonth: monthStartDate(values.startMonth),
    note: values.note ?? null,
  });
}

export async function updateActionCycle(ctx: TenantContext, id: string, input: unknown) {
  const values = actionCycleUpdateSchema.parse(input);
  return repo.updateCycle(ctx, cycleId(id), {
    ...(values.startMonth ? { startMonth: monthStartDate(values.startMonth) } : {}),
    ...(values.note !== undefined ? { note: values.note } : {}),
  });
}

export async function deleteActionCycle(ctx: TenantContext, id: string) {
  await repo.deleteCycle(ctx, cycleId(id));
}

export async function actionCycleDependents(ctx: TenantContext, id: string) {
  return repo.cycleDependents(ctx, cycleId(id));
}

/** Ações padrão (§5.5): cria só as que faltam; nunca inventa mês. */
export async function suggestDefaultActionsForCycle(ctx: TenantContext, id: string) {
  const cid = cycleId(id);
  const { cycle } = await repo.getCycle(ctx, cid);
  const [sources, nominal] = await Promise.all([
    loadSuggestionSources(ctx, cycle.companyId),
    nominalForCycle(ctx, cycle, { factsBefore: undefined, today: todayInSaoPaulo() }),
  ]);
  const nominalAdmissional = { clinical: false, complementary: false };
  if (nominal)
    for (const row of nominal.schedule.rows) {
      if (row.kind !== "planned" || row.examTypes[0] !== "admissional") continue;
      const index = Number(row.key.split(":")[1]);
      const item = nominal.planItems.filter((i) => i.decision === "kept")[index];
      if (!item) continue;
      if (item.procedureCode === "0295") nominalAdmissional.clinical = true;
      else nominalAdmissional.complementary = true;
    }
  const created = await repo.insertSuggestedActions(ctx, cid, (existing, locked) => {
    const keys = new Set(existing.map(actionKey));
    return suggestDefaultActions({
      startMonth: locked.startMonth,
      existing,
      lastSignedPcmsoOn: sources.lastSignedPcmsoOn,
      lastFinalizedReportPeriodEnd: sources.lastFinalizedReportPeriodEnd,
      campaigns: sources.campaigns,
      nominalAdmissional,
    })
      .filter((s) => !keys.has(actionKey(s)))
      .map((s) => ({
        ...s,
        responsibleUserId: null,
        plannedMonths: s.plannedMonths.map(monthStartDate),
      }));
  });
  return { created };
}

async function nominalForCycle(
  ctx: TenantContext,
  cycle: PcmsoActionCycle,
  options: { factsBefore: string | undefined; today: string },
) {
  const [plans, sources] = await Promise.all([
    listExamPlans(ctx, cycle.companyId),
    loadNominalScheduleSources(ctx, cycle.companyId, {
      factsBefore: options.factsBefore,
    }),
  ]);
  const approved = plans.find((plan) => plan.status === "approved") ?? null;
  if (!approved) return null;
  const plan = await getExamPlan(ctx, approved.id);
  const planItems = schedulePlanItems(plan.items);
  const schedule = buildNominalSchedule({
    companyId: cycle.companyId,
    today: options.today,
    cycle: cyclePeriod(cycle.startMonth),
    employees: sources.employees,
    lastExamsByEmployee: sources.examsByEmployee,
    lastProceduresByEmployee: sources.proceduresByEmployee,
    planItems,
  });
  return { plan, planItems, sources, schedule };
}

export const BASELINE_WITHOUT_PLAN_MESSAGE =
  "Há ações de metas nominais de exame, mas a empresa não tem plano de exames aprovado. Aprove o plano de exames ou exclua essas ações antes de aprovar a programação.";

/**
 * Aprova a programação (§4.2, §4.3): fatos anteriores a min(dia seguinte, mês inicial), `today` =
 * mês inicial (vencido antes do início = atrasado herdado), metas congeladas, retrato e hash.
 */
export async function baselineActionCycle(
  ctx: TenantContext,
  id: string,
  input: unknown,
) {
  actionCycleBaselineSchema.parse(input);
  const cid = cycleId(id);
  const today = todayInSaoPaulo();
  // Leitura e cálculo fora da transação de escrita (uma conexão no pool do runtime); a escrita
  // confere sob a trava que o ciclo e as ações são os mesmos.
  const read = await repo.getCycle(ctx, cid);
  if (read.cycle.status !== "draft")
    throw new ValidationError("A programação deste ciclo já foi aprovada.");
  const start = monthStartDate(read.cycle.startMonth);
  const factsBefore = baselineFactsBefore(today, start);
  const nominalActions = read.actions.filter((a) => a.sourceKind === "nominal_exams");
  const nominal = nominalActions.length
    ? await nominalForCycle(ctx, read.cycle, { factsBefore, today: start })
    : null;
  if (nominalActions.length && !nominal)
    throw new ValidationError(BASELINE_WITHOUT_PLAN_MESSAGE);
  const built = nominal
    ? examTargetsFromNominal({
        schedule: nominal.schedule,
        planItems: nominal.planItems,
        employees: nominal.sources.employees,
        examsByEmployee: nominal.sources.examsByEmployee,
        proceduresByEmployee: nominal.sources.proceduresByEmployee,
        companyId: read.cycle.companyId,
        startMonth: read.cycle.startMonth,
        actions: nominalActions.map((a) => ({
          id: a.id,
          examType: a.examType as "admissional" | "periodic" | null,
          examScope: a.examScope as "clinical" | "complementary" | null,
        })),
      })
    : { targets: [], summary: null };
  const stamp = (actions: readonly PcmsoScheduleAction[]) =>
    actions
      .map((a) => `${a.id}:${new Date(a.updatedAt).toISOString()}`)
      .sort()
      .join("|");
  // O plano de exames aprovado (id e versão) entra no carimbo quando há metas nominais.
  const planStamp = (
    actions: readonly PcmsoScheduleAction[],
    plan: { id: string; version: number } | null,
  ) =>
    actions.some((a) => a.sourceKind === "nominal_exams")
      ? plan
        ? `${plan.id}:${plan.version}`
        : "sem-plano"
      : "-";
  const readPlan = nominal
    ? { id: nominal.plan.id, version: nominal.plan.version }
    : null;
  const readStamp = `${read.cycle.startMonth}#${stamp(read.actions)}#${planStamp(read.actions, readPlan)}`;
  return repo.baselineCycle(ctx, cid, (cycle, actions, approvedPlan) => {
    if (
      `${cycle.startMonth}#${stamp(actions)}#${planStamp(actions, approvedPlan)}` !==
      readStamp
    )
      throw new ValidationError(repo.BASELINE_CHANGED_MESSAGE);
    const basis = { factsBefore, activeOn: today };
    const programming = {
      startMonth: cycle.startMonth,
      actions: actions.map((a) => ({
        item: a.itemNumber,
        category: a.category,
        sourceKind: a.sourceKind,
        examType: a.examType,
        examScope: a.examScope,
        healthCampaignId: a.healthCampaignId,
        what: a.what,
        who: a.who,
        how: a.how,
        where: a.where,
        why: a.why,
        plannedMonths: [...a.plannedMonths].sort(),
      })),
      targets: built.targets.map((t) => ({
        actionId: t.actionId,
        employeeId: t.employeeId,
        examType: t.examType,
        procedureCode: t.procedureCode,
        otherDescription: t.otherDescription,
        occurrence: t.occurrence,
        dueMonth: t.dueMonth,
      })),
    };
    return {
      targets: built.targets.map((t) => ({
        actionId: t.actionId,
        employeeId: t.employeeId,
        examType: t.examType,
        procedureCode: t.procedureCode,
        otherDescription: t.otherDescription,
        occurrence: t.occurrence,
        dueMonth: t.dueMonth,
        basis: t.basis,
        basisDate: t.basisDate,
        carriedOver: t.carriedOver,
      })),
      // O retrato guarda a programação e o resumo (contagens), sem nomes de trabalhadores.
      snapshot: {
        basis,
        plan: nominal ? { id: nominal.plan.id, version: nominal.plan.version } : null,
        actions: programming.actions,
        examSummary: built.summary,
      },
      sha256: medicalSourceFingerprint(programming),
    };
  });
}

export async function closeActionCycle(ctx: TenantContext, id: string, input: unknown) {
  const values = actionCycleCloseSchema.parse(input ?? {});
  return repo.closeCycle(ctx, cycleId(id), values.note ?? null);
}

// ── Visão, pendências e histórico ───────────────────────────────────────────

/** Base declarada (§4.3) gravada no retrato da aprovação; `null` em rascunho. */
function baselineBasis(
  events: readonly PcmsoScheduleEvent[],
): { factsBefore: string; activeOn: string } | null {
  const baselined = events.find((e) => e.kind === "baselined");
  return (
    (baselined?.snapshot as { basis?: { factsBefore: string; activeOn: string } })
      ?.basis ?? null
  );
}

async function computeView(ctx: TenantContext, id: string, asOf: string | undefined) {
  const data = await repo.loadCycleData(ctx, cycleId(id));
  const period = cyclePeriod(data.cycle.startMonth);
  const targets = data.targets.map(targetInput);
  const from = targets.reduce(
    (min, t) => (t.basisDate < min ? t.basisDate : min),
    period.start,
  );
  const facts = await loadScheduleFacts(ctx, data.cycle.companyId, {
    from,
    to: period.end,
  });
  const basis = baselineBasis(data.events);
  const ref = asOf ?? todayInSaoPaulo();
  const view = buildActionScheduleView({
    cycle: cycleInput(data.cycle),
    actions: data.actions.map(actionInput),
    events: data.events.map(eventInput),
    targets,
    facts,
    asOf: ref,
    basis,
  });
  return { data, view, targets, facts, period, ref };
}

export async function getActionScheduleView(
  ctx: TenantContext,
  id: string,
  query: unknown = {},
): Promise<ActionScheduleView & { companyId: string }> {
  const { asOf } = scheduleViewQuerySchema.parse(query);
  const { data, view } = await computeView(ctx, id, asOf);
  return { ...view, companyId: data.cycle.companyId };
}

export async function listActionSchedulePending(
  ctx: TenantContext,
  id: string,
  query: unknown = {},
): Promise<{ asOf: string; kind: string | null; items: PendingItem[] }> {
  const { asOf, kind } = scheduleViewQuerySchema.parse(query);
  const { data, view, targets, facts, period, ref } = await computeView(ctx, id, asOf);
  const sources =
    data.cycle.status === "draft"
      ? { people: {}, onDemand: [] }
      : await loadPendingSources(ctx, data.cycle.companyId, period, ref);
  const items = buildPending({
    view,
    targets,
    match: matchExamTargets(targets, facts, ref),
    employees: facts.employees,
    people: sources.people,
    onDemand: sources.onDemand,
    kind,
  });
  return { asOf: ref, kind: kind ?? null, items };
}

export async function actionCycleHistory(ctx: TenantContext, id: string) {
  return repo.listCycleEvents(ctx, cycleId(id));
}

// ── Ações ───────────────────────────────────────────────────────────────────

export async function listScheduleActions(ctx: TenantContext, id: string) {
  return repo.listActions(ctx, cycleId(id));
}

export async function getScheduleAction(ctx: TenantContext, id: string) {
  return repo.getAction(ctx, actionId(id));
}

export async function createScheduleAction(
  ctx: TenantContext,
  id: string,
  input: unknown,
) {
  const v = scheduleActionCreateSchema.parse(input);
  return repo.createAction(ctx, cycleId(id), {
    category: v.category,
    sourceKind: v.sourceKind,
    examType: v.examType ?? null,
    examScope: v.examScope ?? null,
    healthCampaignId: v.healthCampaignId ?? null,
    what: v.what,
    who: v.who,
    how: v.how,
    where: v.where,
    why: v.why,
    responsibleUserId: v.responsibleUserId ?? null,
    plannedMonths: v.plannedMonths.map(monthStartDate).sort(),
    notes: v.notes ?? null,
  });
}

export async function updateScheduleAction(
  ctx: TenantContext,
  id: string,
  input: unknown,
) {
  const v = scheduleActionUpdateSchema.parse(input);
  return repo.updateAction(ctx, actionId(id), {
    what: v.what,
    who: v.who,
    how: v.how,
    where: v.where,
    why: v.why,
    // Ausente mantém o responsável; só `null` explícito (ou texto vazio) limpa.
    responsibleUserId: v.responsibleUserId,
    plannedMonths: v.plannedMonths?.map(monthStartDate),
    notes: v.notes ?? null,
  });
}

export async function deleteScheduleAction(ctx: TenantContext, id: string) {
  await repo.deleteAction(ctx, actionId(id));
}

export async function listScheduleActionEvents(ctx: TenantContext, id: string) {
  return repo.listActionEvents(ctx, actionId(id));
}

/**
 * Registro na ação (reprogramação, realização manual, justificativa, cancelamento, nota). A
 * reprogramação parte do mês atual do slot, calculado sob a trava da ação (o gatilho confere de
 * novo); o mês original nunca é reescrito.
 */
export async function recordScheduleEvent(
  ctx: TenantContext,
  id: string,
  input: unknown,
) {
  const v = scheduleEventInputSchema.parse(input);
  return repo.recordEvent(ctx, actionId(id), ({ action, events }) => {
    const slotMonth = v.slotMonth ? monthStartDate(v.slotMonth) : null;
    const empty = {
      slotMonth,
      fromMonth: null,
      toMonth: null,
      performedOn: null,
      evidenceReference: null,
      reason: null,
    };
    if (slotMonth && !action.plannedMonths.includes(slotMonth))
      throw new ValidationError(
        `O mês ${dateLabel(slotMonth).slice(3)} não é um mês programado (original) desta ação.`,
        { slotMonth: "Escolha um dos meses programados originalmente." },
      );
    switch (v.kind) {
      case "rescheduled": {
        const current = currentSlotMonth(
          actionInput(action),
          events.map(eventInput),
          slotMonth!,
        );
        return {
          ...empty,
          kind: "rescheduled",
          fromMonth: current ? monthStartDate(current) : null,
          toMonth: monthStartDate(v.toMonth),
          reason: v.reason,
        };
      }
      case "performed":
        return {
          ...empty,
          kind: "performed",
          performedOn: v.performedOn,
          evidenceReference: v.evidenceReference,
        };
      case "justified":
        return { ...empty, kind: "justified", reason: v.reason };
      case "cancelled":
        return { ...empty, kind: "cancelled", reason: v.reason };
      case "note":
        return { ...empty, kind: "note", reason: v.reason };
    }
  });
}

export async function voidScheduleEvent(ctx: TenantContext, id: string, input: unknown) {
  const v = scheduleEventVoidSchema.parse(input);
  return repo.voidEvent(ctx, eventId(id), v.reason);
}

/** Ciclo cadastrado para o cronograma nominal com `?cycleId=` (mesma empresa). */
export async function cyclePeriodForCompany(
  ctx: TenantContext,
  company: string,
  id: string,
): Promise<{ start: string; end: string }> {
  const { cycle } = await repo.getCycle(ctx, cycleId(id));
  if (cycle.companyId !== companyId(company))
    throw new ValidationError("O ciclo informado é de outra empresa.", {
      cycleId: "Ciclo de outra empresa.",
    });
  return cyclePeriod(cycle.startMonth);
}

// ── Documentos (F5b): PDF de acompanhamento, PCMSO v8 e anexo do relatório v6 ──

/**
 * Visão e pendências AGREGADAS para o PDF de acompanhamento (§7.4; D11): o mesmo cálculo da tela
 * e do REST (`computeView` + `buildPending`), com `people` vazio (nenhum nome entra) e o agregado
 * por tipo. Rascunho: sem pendências sob demanda (como em `/pending`).
 */
export async function getActionScheduleDocument(
  ctx: TenantContext,
  id: string,
  query: unknown = {},
) {
  const { asOf } = scheduleViewQuerySchema.parse(query);
  const { data, view, targets, facts, period, ref } = await computeView(ctx, id, asOf);
  const onDemand =
    data.cycle.status === "draft"
      ? []
      : (await loadPendingSources(ctx, data.cycle.companyId, period, ref)).onDemand;
  const items = buildPending({
    view,
    targets,
    match: matchExamTargets(targets, facts, ref),
    employees: facts.employees,
    people: {},
    onDemand,
  });
  return {
    companyId: data.cycle.companyId,
    view,
    pending: aggregatePending(items),
  };
}

/**
 * Fonte do cronograma anual do PCMSO v8 (§8.1): o ciclo cadastrado da empresa que começa no mês da
 * data-base. Aprovado/encerrado: metas congeladas. Rascunho: metas PROVISÓRIAS, as mesmas que a
 * aprovação congelaria na data da prévia (mesma regra de `baselineActionCycle`); sem plano de
 * exames aprovado, sem metas. Sem ciclo → `null` (o PCMSO usa a programação derivada, com aviso).
 */
export async function pcmsoActionCycleSource(
  ctx: TenantContext,
  company: string,
  cycleStart: string,
  today: string,
): Promise<PcmsoActionCycleSource | null> {
  const data = await repo.findCycleDataByStartMonth(
    ctx,
    companyId(company),
    monthStartDate(cycleStart),
  );
  if (!data) return null;
  const actions = data.actions.map(actionInput);
  let targets = data.targets.map(targetInput);
  let basis = baselineBasis(data.events);
  if (data.cycle.status === "draft") {
    const nominalActions = data.actions.filter((a) => a.sourceKind === "nominal_exams");
    const start = monthStartDate(data.cycle.startMonth);
    const factsBefore = baselineFactsBefore(today, start);
    const nominal = nominalActions.length
      ? await nominalForCycle(ctx, data.cycle, { factsBefore, today: start })
      : null;
    if (nominal) {
      const built = examTargetsFromNominal({
        schedule: nominal.schedule,
        planItems: nominal.planItems,
        employees: nominal.sources.employees,
        examsByEmployee: nominal.sources.examsByEmployee,
        proceduresByEmployee: nominal.sources.proceduresByEmployee,
        companyId: data.cycle.companyId,
        startMonth: data.cycle.startMonth,
        actions: nominalActions.map((a) => ({
          id: a.id,
          examType: a.examType as "admissional" | "periodic" | null,
          examScope: a.examScope as "clinical" | "complementary" | null,
        })),
      });
      // Ids sintéticos: as metas provisórias não existem no banco e não vão para o conteúdo.
      targets = built.targets.map((t, i) => ({ ...t, id: `provisional-${i}` }));
      basis = { factsBefore, activeOn: today };
    }
  }
  return {
    cycle: cycleInput(data.cycle),
    actions,
    events: data.events.map(eventInput),
    targets,
    basis,
    asOf: today,
  };
}

/**
 * Anexo programado × realizado do relatório analítico v6 (§8.2): ciclos da empresa que cruzam o
 * período; cada ciclo aprovado (ou encerrado) entra pela mesma visão da tela, com os fatos até a
 * data de referência (fim do período, sem passar da geração), recortado ao período; rascunhos só
 * em nota. Só agregado (lista branca de `annexCycleBlock`).
 */
export async function analyticalScheduleAnnexFor(
  ctx: TenantContext,
  company: string,
  period: { periodStart: string; periodEnd: string },
  generatedOn: string,
) {
  const cycles = await repo.listCycles(ctx, companyId(company));
  const from = monthStartDate(period.periodStart);
  const to = monthStartDate(period.periodEnd);
  const crossing = cycles.filter(
    (c) => monthStartDate(c.startMonth) <= to && monthStartDate(c.endMonth) >= from,
  );
  const referenceDate = period.periodEnd < generatedOn ? period.periodEnd : generatedOn;
  const views: ActionScheduleView[] = [];
  for (const c of crossing.filter((x) => x.status !== "draft"))
    views.push((await computeView(ctx, c.id, referenceDate)).view);
  return analyticalScheduleAnnex({
    period,
    referenceDate,
    views,
    draftCycles: crossing.filter((x) => x.status === "draft").map((x) => x.startMonth),
  });
}
