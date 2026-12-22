import "server-only";

import { and, asc, desc, eq, max, sql } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import {
  ADDED_ITEM_JUSTIFICATION_MESSAGE,
  EXAM_PLAN_BASIS_MESSAGES,
  EXAM_PLAN_ITEM_DUPLICATE_MESSAGE,
  effectivePeriodicityMonths,
  ITEM_PERIODIC_MONTHS_MESSAGE,
  itemScheduleProblem,
  planApprovalGapMessage,
  planBasisStatus,
  type AddItemValues,
  type ApprovePlanValues,
  type DraftItem,
  type ItemDecisionValues,
} from "@/shared/domains/medicine/exam-plan";
import type { ExamType } from "@/shared/domains/pgr/health-exams";
import {
  CRITICAL_ACTIVITY_DUPLICATE_MESSAGE,
  criticalActivityKey,
  pendingPreviousCriticalActivitiesMessage,
  previousCriticalActivitiesStatus,
  type CriticalActivityValues,
  type CriticalActivityWithdrawalValues,
  type PreviousCriticalActivityState,
} from "@/shared/domains/medicine/specific-aptitudes";
import { DuplicateError } from "@/shared/errors/duplicate-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { withOrg, type TenantTransaction } from "../with-org";
import { clinics } from "../schema/clinics";
import { companies } from "../schema/companies";
import { ges } from "../schema/ges";
import {
  medicalExamPlanCriticalActivities as criticalActivities,
  medicalExamPlanEvents as events,
  medicalExamPlanItems as items,
  medicalExamPlans as plans,
  type MedicalExamPlan,
  type MedicalExamPlanCriticalActivity,
  type MedicalExamPlanEvent,
  type MedicalExamPlanItem,
} from "../schema/medical-exam-plans";
import { assertCompanyModuleTx } from "./company-modules";
import { auditedTenantWrite } from "./audited-write";
import { liveMedicalRiskBasisTx } from "./medical-risk-basis";
import { lockMedicalRiskBasisTx } from "./medical-risk-sources";
import { assertActorIsCompanyCoordinator } from "./medico-user-links";
import { effectiveGesId, effectiveGesMapTx } from "./ges-lineage";

export type ExamPlanItemDetail = MedicalExamPlanItem & { clinicName: string | null };

export type ExamPlanDetail = MedicalExamPlan & {
  items: ExamPlanItemDetail[];
  events: MedicalExamPlanEvent[];
  /** Atividades críticas declaradas pela coordenadora (NR-7 7.5.3); vazio em plano anterior à 0104. */
  criticalActivities: MedicalExamPlanCriticalActivity[];
  /**
   * Rascunho: atividades críticas da versão aprovada anterior e o destino de cada uma no rascunho
   * (`carried`, `withdrawn` com motivo ou `pending`, que bloqueia a aprovação). Vazio fora do rascunho.
   */
  previousCriticalActivities: (Pick<
    MedicalExamPlanCriticalActivity,
    "exposureGroup" | "jobRole" | "activityCode" | "gesId"
  > & { state: PreviousCriticalActivityState; reason: string | null })[];
};

/** Plano aprovado em vigor da empresa (o que a aprovação do rascunho vai substituir). */
async function approvedPlanIdTx(tx: TenantTransaction, orgId: string, companyId: string) {
  const [approved] = await tx
    .select({ id: plans.id, version: plans.version })
    .from(plans)
    .where(
      and(
        eq(plans.orgId, orgId),
        eq(plans.companyId, companyId),
        eq(plans.status, "approved"),
      ),
    )
    .orderBy(desc(plans.version))
    .limit(1);
  return approved ?? null;
}

async function planActivitiesTx(tx: TenantTransaction, orgId: string, planId: string) {
  return tx
    .select()
    .from(criticalActivities)
    .where(
      and(eq(criticalActivities.orgId, orgId), eq(criticalActivities.planId, planId)),
    )
    .orderBy(
      asc(criticalActivities.exposureGroup),
      asc(criticalActivities.jobRole),
      asc(criticalActivities.activityCode),
    );
}

type Withdrawal = {
  exposureGroup: string;
  jobRole: string;
  activityCode: string;
  reason: string;
};

/** Retiradas registradas no rascunho (eventos `critical_activity_withdrawn`). */
function withdrawalsOf(planEvents: readonly MedicalExamPlanEvent[]): Withdrawal[] {
  return planEvents
    .filter((e) => e.event === "critical_activity_withdrawn")
    .map((e) => e.details as Withdrawal);
}

/**
 * Destino, no rascunho, de cada atividade crítica da versão aprovada em vigor (NOB-110): a exigência
 * não pode sumir em silêncio na versão seguinte.
 */
async function previousActivitiesStateTx(
  tx: TenantTransaction,
  orgId: string,
  plan: MedicalExamPlan,
  draftActivities: readonly MedicalExamPlanCriticalActivity[],
  planEvents: readonly MedicalExamPlanEvent[],
) {
  if (plan.status !== "draft") return [];
  const approved = await approvedPlanIdTx(tx, orgId, plan.companyId);
  if (!approved) return [];
  const previous = await planActivitiesTx(tx, orgId, approved.id);
  return previousCriticalActivitiesStatus(
    previous.map((a) => ({
      exposureGroup: a.exposureGroup,
      jobRole: a.jobRole,
      activityCode: a.activityCode,
      gesId: a.gesId,
    })),
    draftActivities,
    withdrawalsOf(planEvents),
  );
}

async function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

async function assertCompany(tx: TenantTransaction, orgId: string, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
  await assertCompanyModuleTx(tx, orgId, companyId, "medicine");
}

async function planTx(tx: TenantTransaction, orgId: string, planId: string) {
  const [plan] = await tx
    .select()
    .from(plans)
    .where(and(eq(plans.orgId, orgId), eq(plans.id, planId)))
    .limit(1);
  if (!plan) throw new NotFoundError();
  await assertCompanyModuleTx(tx, orgId, plan.companyId, "medicine");
  return plan;
}

/**
 * Trava a linha do plano (NOB-110, auditoria Q-09) para as escritas da coordenadora: aprovação e
 * mudanças do rascunho (itens e atividades críticas) passam a ser serializadas, e a aprovação
 * confere as atividades e os itens que valem no momento do UPDATE do status. Chamada depois de
 * conferir a coordenadora (o FOR NO KEY UPDATE passa pela policy de UPDATE do plano, só dela);
 * relê o status sob a trava (aprovado/substituído no meio → recusa).
 */
async function lockDraftPlanTx(tx: TenantTransaction, orgId: string, planId: string) {
  const [locked] = await tx
    .select()
    .from(plans)
    .where(and(eq(plans.orgId, orgId), eq(plans.id, planId)))
    .limit(1)
    .for("no key update");
  if (!locked) throw new ForbiddenError();
  assertDraft(locked);
  return locked;
}

function assertDraft(plan: MedicalExamPlan) {
  if (plan.status !== "draft")
    throw new ValidationError(
      "Plano aprovado ou substituído não muda. Prepare uma nova versão a partir da proposta.",
    );
}

/**
 * Clínica indicada no item: tem de existir no escritório e estar ativa (a FK composta é o
 * backstop do tenant). `undefined` = não muda; `null` = a definir.
 */
async function assertClinicUsable(
  tx: TenantTransaction,
  orgId: string,
  clinicId: string | null | undefined,
) {
  if (!clinicId) return;
  const [clinic] = await tx
    .select({ status: clinics.status })
    .from(clinics)
    .where(and(eq(clinics.orgId, orgId), eq(clinics.id, clinicId)))
    .limit(1);
  if (!clinic)
    throw new ValidationError("Clínica não encontrada neste escritório.", {
      clinicId: "Clínica não encontrada neste escritório.",
    });
  if (clinic.status !== "active")
    throw new ValidationError("Clínica inativa: escolha uma clínica ativa.", {
      clinicId: "Clínica inativa: escolha uma clínica ativa.",
    });
}

/** Periódico entre os tipos exige o intervalo em meses (estado resultante do item). */
function assertPeriodicMonths(state: {
  decision: "kept" | "removed";
  examTypes: readonly ExamType[] | null;
  periodicityMonths: number | null;
}) {
  // Item retirado nunca exige meses (itemScheduleProblem ignora o que não é mantido).
  if (itemScheduleProblem(state) === "missing_months")
    throw new ValidationError(ITEM_PERIODIC_MONTHS_MESSAGE, {
      periodicityMonths: ITEM_PERIODIC_MONTHS_MESSAGE,
    });
}

/**
 * GES de origem do grupo de exposição do item acrescentado (PGR interno), para o cronograma casar
 * pelo id: primeiro o GES já gravado nos itens do mesmo grupo no plano (um só); senão o GES da
 * empresa com esse nome (um só). Grupo de PGR externo ou ambíguo → `null` (casa pelo nome).
 */
async function exposureGroupGesId(
  tx: TenantTransaction,
  orgId: string,
  plan: MedicalExamPlan,
  exposureGroup: string,
): Promise<string | null> {
  const name = exposureGroup.trim().toLowerCase();
  const fromPlan = await tx
    .selectDistinct({ gesId: items.gesId })
    .from(items)
    .where(
      and(
        eq(items.orgId, orgId),
        eq(items.planId, plan.id),
        sql`lower(btrim(${items.exposureGroup})) = ${name}`,
        sql`${items.gesId} is not null`,
      ),
    );
  if (fromPlan.length === 1) return fromPlan[0].gesId;
  if (fromPlan.length > 1) return null;
  const fromCompany = await tx
    .select({ id: ges.id })
    .from(ges)
    .where(
      and(
        eq(ges.orgId, orgId),
        eq(ges.companyId, plan.companyId),
        sql`lower(btrim(${ges.name})) = ${name}`,
      ),
    );
  const effective = await effectiveGesMapTx(tx, orgId, plan.companyId);
  const current = [
    ...new Set(fromCompany.map((row) => effectiveGesId(effective, row.id))),
  ];
  return current.length === 1 ? current[0] : null;
}

async function logEvent(
  tx: TenantTransaction,
  ctx: TenantContext,
  plan: MedicalExamPlan,
  event: string,
  details: Record<string, unknown> = {},
) {
  await tx.insert(events).values({
    orgId: ctx.tenantId,
    companyId: plan.companyId,
    planId: plan.id,
    actor: ctx.userId,
    event,
    details,
  });
}

/**
 * Itens do plano aprovado (versão mais recente aprovada) da empresa, dentro da transação de quem
 * chama; `null` sem plano aprovado. Para releituras com o exame travado (ASO externo, NOB-163).
 */
export async function approvedPlanItemsTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
): Promise<MedicalExamPlanItem[] | null> {
  const [approved] = await tx
    .select({ id: plans.id })
    .from(plans)
    .where(
      and(
        eq(plans.orgId, orgId),
        eq(plans.companyId, companyId),
        eq(plans.status, "approved"),
      ),
    )
    .orderBy(desc(plans.version))
    .limit(1);
  if (!approved) return null;
  return tx
    .select()
    .from(items)
    .where(and(eq(items.orgId, orgId), eq(items.planId, approved.id)));
}

/**
 * Atividades críticas do plano aprovado (versão mais recente aprovada) da empresa, na transação de
 * quem chama; `null` sem plano aprovado. Para releituras com o exame travado (ASO externo).
 */
export async function approvedPlanCriticalActivitiesTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
): Promise<MedicalExamPlanCriticalActivity[] | null> {
  const [approved] = await tx
    .select({ id: plans.id })
    .from(plans)
    .where(
      and(
        eq(plans.orgId, orgId),
        eq(plans.companyId, companyId),
        eq(plans.status, "approved"),
      ),
    )
    .orderBy(desc(plans.version))
    .limit(1);
  if (!approved) return null;
  return tx
    .select()
    .from(criticalActivities)
    .where(
      and(
        eq(criticalActivities.orgId, orgId),
        eq(criticalActivities.planId, approved.id),
      ),
    );
}

export async function listExamPlans(
  ctx: TenantContext,
  companyId: string,
): Promise<MedicalExamPlan[]> {
  return actorTx(ctx, async (tx) => {
    await assertCompany(tx, ctx.tenantId, companyId);
    return tx
      .select()
      .from(plans)
      .where(and(eq(plans.orgId, ctx.tenantId), eq(plans.companyId, companyId)))
      .orderBy(desc(plans.version));
  });
}

export async function getExamPlan(
  ctx: TenantContext,
  planId: string,
): Promise<ExamPlanDetail> {
  return actorTx(ctx, async (tx) => {
    const plan = await planTx(tx, ctx.tenantId, planId);
    const [planItems, planEvents, planActivities] = await Promise.all([
      tx
        .select({ item: items, clinicName: clinics.name })
        .from(items)
        .leftJoin(
          clinics,
          and(eq(clinics.orgId, items.orgId), eq(clinics.id, items.clinicId)),
        )
        .where(and(eq(items.orgId, ctx.tenantId), eq(items.planId, planId)))
        .orderBy(asc(items.exposureGroup), asc(items.jobRole), asc(items.procedureCode))
        .then((rows) =>
          rows.map(({ item, clinicName }) => ({
            ...item,
            clinicName: clinicName ?? null,
          })),
        ),
      tx
        .select()
        .from(events)
        .where(and(eq(events.orgId, ctx.tenantId), eq(events.planId, planId)))
        .orderBy(desc(events.createdAt), desc(events.id)),
      tx
        .select()
        .from(criticalActivities)
        .where(
          and(
            eq(criticalActivities.orgId, ctx.tenantId),
            eq(criticalActivities.planId, planId),
          ),
        )
        .orderBy(
          asc(criticalActivities.exposureGroup),
          asc(criticalActivities.jobRole),
          asc(criticalActivities.activityCode),
        ),
    ]);
    return {
      ...plan,
      items: planItems,
      events: planEvents,
      criticalActivities: planActivities,
      previousCriticalActivities: await previousActivitiesStateTx(
        tx,
        ctx.tenantId,
        plan,
        planActivities,
        planEvents,
      ),
    };
  });
}

/**
 * Rascunho preparado pela equipe a partir da proposta; um rascunho aberto por empresa. Sob a trava
 * da base de riscos, a proveniência do rascunho novo tem de ser a vigente (senão a base mudou
 * durante a preparação). Rascunho aberto ainda atual → `DUPLICATE` (índice único). Rascunho aberto
 * DESATUALIZADO (riscos validados mudaram, ou anterior ao controle do conjunto de riscos) não pode
 * mais ser aprovado: é arquivado como substituído, sem aprovação, com o evento `draft_discarded`, e
 * o novo toma o lugar — sem isso a empresa ficaria presa a um rascunho que nunca se aprova.
 */
export async function createExamPlanDraft(
  ctx: TenantContext,
  companyId: string,
  draft: {
    items: DraftItem[];
    basedOn: Record<string, unknown>;
    rulesVersion: string;
    catalogVersion: string;
  },
): Promise<MedicalExamPlan> {
  return auditedTenantWrite(ctx.tenantId, "medicine.exam_plans.draft_rejected", () =>
    actorTx(ctx, async (tx) => {
      await assertCompany(tx, ctx.tenantId, companyId);
      await lockMedicalRiskBasisTx(tx, ctx.tenantId, companyId);
      const live = await liveMedicalRiskBasisTx(tx, ctx.tenantId, companyId);
      if (planBasisStatus(draft.basedOn, live) !== "current")
        throw new ValidationError(
          "A base de riscos da empresa mudou enquanto o rascunho era preparado: prepare o rascunho de novo.",
        );
      const [{ last }] = await tx
        .select({ last: max(plans.version) })
        .from(plans)
        .where(and(eq(plans.orgId, ctx.tenantId), eq(plans.companyId, companyId)));
      const version = (last ?? 0) + 1;
      const [open] = await tx
        .select()
        .from(plans)
        .where(
          and(
            eq(plans.orgId, ctx.tenantId),
            eq(plans.companyId, companyId),
            eq(plans.status, "draft"),
          ),
        )
        .limit(1);
      const openBasis = open ? planBasisStatus(open.basedOn, live) : null;
      if (open && openBasis !== "current") {
        const [discarded] = await tx
          .update(plans)
          .set({ status: "superseded", updatedAt: new Date() })
          .where(
            and(
              eq(plans.orgId, ctx.tenantId),
              eq(plans.id, open.id),
              eq(plans.status, "draft"),
            ),
          )
          .returning({ id: plans.id });
        if (!discarded) throw new ForbiddenError();
        await logEvent(tx, ctx, open, "draft_discarded", {
          reason: openBasis === "legacy" ? "legacy_basis" : "risk_basis_changed",
          byVersion: version,
        });
      }
      const [plan] = await tx
        .insert(plans)
        .values({
          orgId: ctx.tenantId,
          companyId,
          version,
          basedOn: draft.basedOn,
          rulesVersion: draft.rulesVersion,
          catalogVersion: draft.catalogVersion,
          preparedBy: ctx.userId,
        })
        .returning();
      if (draft.items.length)
        await tx.insert(items).values(
          draft.items.map((item) => ({
            orgId: ctx.tenantId,
            companyId,
            planId: plan.id,
            exposureGroup: item.exposureGroup,
            jobRole: item.jobRole,
            procedureCode: item.procedureCode,
            otherDescription: item.otherDescription,
            origin: "suggested" as const,
            ruleId: item.ruleId,
            periodicity: item.periodicity,
            examTypes: item.examTypes,
            periodicityMonths: item.periodicityMonths,
            gesId: item.gesId,
            createdBy: ctx.userId,
            updatedBy: ctx.userId,
          })),
        );
      await logEvent(tx, ctx, plan, "draft_created", {
        items: draft.items.length,
        ...(open && openBasis !== "current"
          ? { replacesDraftVersion: open.version }
          : {}),
      });
      return plan;
    }),
  );
}

export async function decideExamPlanItem(
  ctx: TenantContext,
  planId: string,
  itemId: string,
  input: ItemDecisionValues,
): Promise<MedicalExamPlanItem> {
  return auditedTenantWrite(ctx.tenantId, "medicine.exam_plans.decision_rejected", () =>
    actorTx(ctx, async (tx) => {
      const plan = await planTx(tx, ctx.tenantId, planId);
      assertDraft(plan);
      await assertActorIsCompanyCoordinator(tx, ctx, plan.companyId);
      await lockDraftPlanTx(tx, ctx.tenantId, planId);
      const [current] = await tx
        .select()
        .from(items)
        .where(
          and(
            eq(items.orgId, ctx.tenantId),
            eq(items.planId, planId),
            eq(items.id, itemId),
          ),
        )
        .limit(1);
      if (!current) throw new NotFoundError();
      // Mesma regra do CHECK `ck_exam_plan_items_justification` (MED-15), conferida antes para a
      // tela dizer o motivo em vez de "Valor fora do permitido." (NOB-112).
      if (current.origin === "added" && !input.justification)
        throw new ValidationError(ADDED_ITEM_JUSTIFICATION_MESSAGE);
      // Campos do cronograma: ausente = mantém o gravado.
      const examTypes = input.examTypes ?? current.examTypes;
      const next = {
        examTypes,
        periodicityMonths: effectivePeriodicityMonths(
          examTypes,
          input.periodicityMonths === undefined
            ? current.periodicityMonths
            : input.periodicityMonths,
        ),
        clinicId: input.clinicId === undefined ? current.clinicId : input.clinicId,
      };
      assertPeriodicMonths({ decision: input.decision, ...next });
      if (next.clinicId !== current.clinicId)
        await assertClinicUsable(tx, ctx.tenantId, next.clinicId);
      const [updated] = await tx
        .update(items)
        .set({
          decision: input.decision,
          periodicity: input.periodicity,
          justification: input.justification ?? null,
          examTypes: next.examTypes,
          periodicityMonths: next.periodicityMonths,
          clinicId: next.clinicId,
          updatedBy: ctx.userId,
          updatedAt: new Date(),
        })
        .where(and(eq(items.orgId, ctx.tenantId), eq(items.id, itemId)))
        .returning();
      if (!updated) throw new ForbiddenError();
      await logEvent(tx, ctx, plan, "item_decided", {
        itemId,
        procedureCode: current.procedureCode,
        from: {
          decision: current.decision,
          periodicity: current.periodicity,
          examTypes: current.examTypes,
          periodicityMonths: current.periodicityMonths,
          clinicId: current.clinicId,
        },
        to: { decision: input.decision, periodicity: input.periodicity, ...next },
        justification: input.justification ?? null,
      });
      return updated;
    }),
  );
}

const DUPLICATE_PROCEDURE_INDEX = "uq_exam_plan_items_procedure";
const DUPLICATE_CRITICAL_ACTIVITY_INDEX = "uq_exam_plan_critical_activities";

function isUniqueViolation(error: unknown, constraint: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    if (typeof current !== "object") return false;
    const pg = current as { code?: unknown; constraint_name?: unknown; cause?: unknown };
    if (pg.code === "23505" && pg.constraint_name === constraint) return true;
    current = pg.cause;
  }
  return false;
}

const isDuplicateProcedureViolation = (error: unknown) =>
  isUniqueViolation(error, DUPLICATE_PROCEDURE_INDEX);

export async function addExamPlanItem(
  ctx: TenantContext,
  planId: string,
  input: AddItemValues,
): Promise<MedicalExamPlanItem> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.exam_plans.add_rejected",
    async () => {
      try {
        return await actorTx(ctx, async (tx) => {
          const plan = await planTx(tx, ctx.tenantId, planId);
          assertDraft(plan);
          await assertActorIsCompanyCoordinator(tx, ctx, plan.companyId);
          await lockDraftPlanTx(tx, ctx.tenantId, planId);
          // Acrescentado conta como mantido.
          assertPeriodicMonths({
            decision: "kept",
            examTypes: input.examTypes ?? null,
            periodicityMonths: input.periodicityMonths ?? null,
          });
          await assertClinicUsable(tx, ctx.tenantId, input.clinicId);
          const [created] = await tx
            .insert(items)
            .values({
              orgId: ctx.tenantId,
              companyId: plan.companyId,
              planId,
              exposureGroup: input.exposureGroup,
              jobRole: input.jobRole,
              procedureCode: input.code,
              otherDescription:
                input.code === "9999" ? (input.otherDescription ?? null) : null,
              origin: "added",
              periodicity: input.periodicity,
              justification: input.justification,
              examTypes: input.examTypes ?? [],
              periodicityMonths: effectivePeriodicityMonths(
                input.examTypes ?? [],
                input.periodicityMonths ?? null,
              ),
              clinicId: input.clinicId ?? null,
              gesId: await exposureGroupGesId(
                tx,
                ctx.tenantId,
                plan,
                input.exposureGroup,
              ),
              createdBy: ctx.userId,
              updatedBy: ctx.userId,
            })
            .returning();
          await logEvent(tx, ctx, plan, "item_added", {
            itemId: created.id,
            procedureCode: input.code,
            exposureGroup: input.exposureGroup,
            justification: input.justification,
          });
          return created;
        });
      } catch (error) {
        // NOB-112: mesmo exame, grupo e função já no plano (inclusive retirado). A regra
        // segue no índice único; aqui só se troca a mensagem genérica do 23505.
        if (isDuplicateProcedureViolation(error))
          throw new DuplicateError(EXAM_PLAN_ITEM_DUPLICATE_MESSAGE);
        throw error;
      }
    },
  );
}

/**
 * Aprovação pela coordenadora vinculada; o aprovado anterior vira "superseded" na mesma transação.
 * Sob a trava da base de riscos, o rascunho só é aprovado se foi preparado sobre a base vigente:
 * mesmas fontes e versões e mesmo conjunto de riscos validados. Rascunho desatualizado (ou legado,
 * sem o conjunto) é recusado ANTES de substituir o aprovado vigente, que fica intacto.
 */
export async function approveExamPlan(
  ctx: TenantContext,
  planId: string,
  input: ApprovePlanValues,
): Promise<MedicalExamPlan> {
  return auditedTenantWrite(ctx.tenantId, "medicine.exam_plans.approval_rejected", () =>
    actorTx(ctx, async (tx) => {
      const plan = await planTx(tx, ctx.tenantId, planId);
      assertDraft(plan);
      const { medicoId } = await assertActorIsCompanyCoordinator(tx, ctx, plan.companyId);
      await lockDraftPlanTx(tx, ctx.tenantId, planId);
      await lockMedicalRiskBasisTx(tx, ctx.tenantId, plan.companyId);
      const live = await liveMedicalRiskBasisTx(tx, ctx.tenantId, plan.companyId);
      const basis = planBasisStatus(plan.basedOn, live);
      if (basis !== "current") throw new ValidationError(EXAM_PLAN_BASIS_MESSAGES[basis]);
      // Questionário do médico (P2): cada exame mantido precisa dos tipos e, se periódico, dos meses.
      const planItems = await tx
        .select()
        .from(items)
        .where(and(eq(items.orgId, ctx.tenantId), eq(items.planId, planId)))
        .orderBy(asc(items.exposureGroup), asc(items.jobRole), asc(items.procedureCode));
      const gap = planApprovalGapMessage(planItems);
      if (gap) throw new ValidationError(gap);
      // NOB-110: atividade crítica da versão em vigor precisa seguir no rascunho ou ser retirada
      // pela coordenadora, com motivo; senão a exigência da aptidão sumiria em silêncio.
      const planEvents = await tx
        .select()
        .from(events)
        .where(and(eq(events.orgId, ctx.tenantId), eq(events.planId, planId)));
      const carried = await previousActivitiesStateTx(
        tx,
        ctx.tenantId,
        plan,
        await planActivitiesTx(tx, ctx.tenantId, planId),
        planEvents,
      );
      const pendingCarry = pendingPreviousCriticalActivitiesMessage(
        carried.filter((a) => a.state === "pending"),
      );
      if (pendingCarry) throw new ValidationError(pendingCarry);
      const superseded = await tx
        .update(plans)
        .set({ status: "superseded", updatedAt: new Date() })
        .where(
          and(
            eq(plans.orgId, ctx.tenantId),
            eq(plans.companyId, plan.companyId),
            eq(plans.status, "approved"),
          ),
        )
        .returning({ id: plans.id, version: plans.version });
      const [approved] = await tx
        .update(plans)
        .set({
          status: "approved",
          approvedByUser: ctx.userId,
          approvedByMedicoId: medicoId,
          approvedAt: new Date(),
          approvalNote: input.note || null,
          updatedAt: new Date(),
        })
        .where(and(eq(plans.orgId, ctx.tenantId), eq(plans.id, planId)))
        .returning();
      if (!approved) throw new ForbiddenError();
      for (const previous of superseded)
        await logEvent(tx, ctx, { ...plan, id: previous.id }, "superseded", {
          byPlanId: plan.id,
          byVersion: plan.version,
        });
      await logEvent(tx, ctx, approved, "approved", {
        medicoId,
        note: input.note || null,
        supersededVersions: superseded.map((p) => p.version),
      });
      return approved;
    }),
  );
}

// ── Atividades críticas do plano (NOB-110; NR-7 7.5.3 e 7.5.19.2) ────────────

/**
 * A coordenadora declara uma atividade crítica (catálogo fechado) para o grupo/função, só no
 * rascunho. Mesma autoridade dos exames acrescentados; a RLS repete a regra. Duplicada → DUPLICATE.
 */
export async function addExamPlanCriticalActivity(
  ctx: TenantContext,
  planId: string,
  input: CriticalActivityValues,
): Promise<MedicalExamPlanCriticalActivity> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.exam_plans.critical_activity_rejected",
    async () => {
      try {
        return await actorTx(ctx, async (tx) => {
          const plan = await planTx(tx, ctx.tenantId, planId);
          assertDraft(plan);
          await assertActorIsCompanyCoordinator(tx, ctx, plan.companyId);
          await lockDraftPlanTx(tx, ctx.tenantId, planId);
          const [created] = await tx
            .insert(criticalActivities)
            .values({
              orgId: ctx.tenantId,
              companyId: plan.companyId,
              planId,
              exposureGroup: input.exposureGroup,
              jobRole: input.jobRole,
              // GES do PGR interno, quando o grupo é inequívoco: o ASO casa pelo id.
              gesId: await exposureGroupGesId(
                tx,
                ctx.tenantId,
                plan,
                input.exposureGroup,
              ),
              activityCode: input.activityCode,
              createdBy: ctx.userId,
            })
            .returning();
          await logEvent(tx, ctx, plan, "critical_activity_added", {
            criticalActivityId: created.id,
            activityCode: input.activityCode,
            exposureGroup: input.exposureGroup,
            jobRole: input.jobRole,
          });
          return created;
        });
      } catch (error) {
        if (isUniqueViolation(error, DUPLICATE_CRITICAL_ACTIVITY_INDEX))
          throw new DuplicateError(CRITICAL_ACTIVITY_DUPLICATE_MESSAGE);
        throw error;
      }
    },
  );
}

/** A coordenadora retira a atividade crítica do rascunho (aprovado não muda). */
export async function removeExamPlanCriticalActivity(
  ctx: TenantContext,
  planId: string,
  activityId: string,
): Promise<MedicalExamPlanCriticalActivity> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.exam_plans.critical_activity_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const plan = await planTx(tx, ctx.tenantId, planId);
        const [current] = await tx
          .select()
          .from(criticalActivities)
          .where(
            and(
              eq(criticalActivities.orgId, ctx.tenantId),
              eq(criticalActivities.planId, planId),
              eq(criticalActivities.id, activityId),
            ),
          )
          .limit(1);
        if (!current) throw new NotFoundError();
        assertDraft(plan);
        await assertActorIsCompanyCoordinator(tx, ctx, plan.companyId);
        await lockDraftPlanTx(tx, ctx.tenantId, planId);
        const [removed] = await tx
          .delete(criticalActivities)
          .where(
            and(
              eq(criticalActivities.orgId, ctx.tenantId),
              eq(criticalActivities.id, activityId),
            ),
          )
          .returning();
        if (!removed) throw new ForbiddenError();
        await logEvent(tx, ctx, plan, "critical_activity_removed", {
          criticalActivityId: removed.id,
          activityCode: removed.activityCode,
          exposureGroup: removed.exposureGroup,
          jobRole: removed.jobRole,
        });
        return removed;
      }),
  );
}

/**
 * "Copiar atividades críticas da versão anterior" (NOB-110): a coordenadora traz para o rascunho as
 * atividades da versão aprovada em vigor que ainda não estão nele (com o GES de origem). Só em
 * rascunho, só a coordenadora (a RLS repete a regra).
 */
export async function copyPreviousCriticalActivities(
  ctx: TenantContext,
  planId: string,
): Promise<{ companyId: string; copied: MedicalExamPlanCriticalActivity[] }> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.exam_plans.critical_activity_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const plan = await planTx(tx, ctx.tenantId, planId);
        assertDraft(plan);
        await assertActorIsCompanyCoordinator(tx, ctx, plan.companyId);
        await lockDraftPlanTx(tx, ctx.tenantId, planId);
        const approved = await approvedPlanIdTx(tx, ctx.tenantId, plan.companyId);
        const previous = approved
          ? await planActivitiesTx(tx, ctx.tenantId, approved.id)
          : [];
        if (!previous.length)
          throw new ValidationError(
            "Não há atividade crítica na versão aprovada anterior para copiar.",
          );
        const present = new Set(
          (await planActivitiesTx(tx, ctx.tenantId, planId)).map(criticalActivityKey),
        );
        const missing = previous.filter((a) => !present.has(criticalActivityKey(a)));
        if (!missing.length) return { companyId: plan.companyId, copied: [] };
        const copied = await tx
          .insert(criticalActivities)
          .values(
            missing.map((a) => ({
              orgId: ctx.tenantId,
              companyId: plan.companyId,
              planId,
              exposureGroup: a.exposureGroup,
              jobRole: a.jobRole,
              gesId: a.gesId,
              activityCode: a.activityCode,
              createdBy: ctx.userId,
            })),
          )
          .returning();
        await logEvent(tx, ctx, plan, "critical_activities_copied", {
          fromPlanId: approved!.id,
          fromVersion: approved!.version,
          activities: copied.map((a) => ({
            criticalActivityId: a.id,
            activityCode: a.activityCode,
            exposureGroup: a.exposureGroup,
            jobRole: a.jobRole,
          })),
        });
        return { companyId: plan.companyId, copied };
      }),
  );
}

/**
 * A coordenadora retira, com motivo, uma atividade crítica da versão aprovada em vigor que não
 * segue no rascunho (NOB-110). Fica no histórico do plano (`critical_activity_withdrawn`) e libera
 * a aprovação dessa atividade. Atividade ainda no rascunho: retire-a do rascunho antes.
 */
export async function withdrawPreviousCriticalActivity(
  ctx: TenantContext,
  planId: string,
  input: CriticalActivityWithdrawalValues,
): Promise<Withdrawal & { companyId: string }> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.exam_plans.critical_activity_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const plan = await planTx(tx, ctx.tenantId, planId);
        assertDraft(plan);
        await assertActorIsCompanyCoordinator(tx, ctx, plan.companyId);
        await lockDraftPlanTx(tx, ctx.tenantId, planId);
        const planEvents = await tx
          .select()
          .from(events)
          .where(and(eq(events.orgId, ctx.tenantId), eq(events.planId, planId)));
        const state = await previousActivitiesStateTx(
          tx,
          ctx.tenantId,
          plan,
          await planActivitiesTx(tx, ctx.tenantId, planId),
          planEvents,
        );
        const target = state.find(
          (a) => criticalActivityKey(a) === criticalActivityKey(input),
        );
        if (!target)
          throw new ValidationError(
            "Esta atividade crítica não está na versão aprovada em vigor.",
          );
        if (target.state === "carried")
          throw new ValidationError(
            "Esta atividade crítica está no rascunho. Retire-a do rascunho antes de registrar a retirada da versão anterior.",
          );
        if (target.state === "withdrawn")
          throw new DuplicateError(
            "A retirada desta atividade crítica já foi registrada.",
          );
        const withdrawal: Withdrawal = {
          exposureGroup: target.exposureGroup,
          jobRole: target.jobRole,
          activityCode: target.activityCode,
          reason: input.reason,
        };
        await logEvent(tx, ctx, plan, "critical_activity_withdrawn", withdrawal);
        return { ...withdrawal, companyId: plan.companyId };
      }),
  );
}
