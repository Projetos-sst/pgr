import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  assertPgrExemptionOwner,
  companyRiskGradeForPgrExemption,
  insertPgrExemptionDeclaration,
  insertPgrExemptionRevocation,
  listCompanyGesExposures,
  listLastPgrExemptionEvent,
  listPgrExemptionEvents,
} from "@/shared/db/repositories/pgr-exemption";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import {
  pgrExemptionDeclarationProblems,
  pgrExemptionDeclareSchema,
  pgrExemptionRevokeSchema,
  pgrExemptionState,
  type PgrExemptionEvent,
  type PgrExemptionState,
} from "@/shared/domains/pgr/pgr-exemption";
import { ValidationError } from "@/shared/errors/validation-error";

import { REMOVED_MEMBER_LABEL, memberNamesById } from "../platform/member-names";

const companyUuid = requiredUuid("Empresa inválida.");

export type PgrExemptionView = PgrExemptionState & {
  history: PgrExemptionEvent[];
  riskGrade: number | null;
};

export async function getPgrExemption(
  ctx: TenantContext,
  companyId: string,
): Promise<PgrExemptionView> {
  const id = companyUuid.parse(companyId);
  const history = await listPgrExemptionEvents(ctx.tenantId, id);
  const [riskGrade, exposures] = await Promise.all([
    companyRiskGradeForPgrExemption(ctx.tenantId, id),
    listCompanyGesExposures(ctx.tenantId, id),
  ]);
  const state = pgrExemptionState({ events: history, riskGrade, exposures });
  return { ...state, history: [...history].reverse(), riskGrade };
}

export type PgrExemptionScreen = Omit<PgrExemptionView, "history"> & {
  history: (PgrExemptionEvent & { declaredByName: string })[];
};

export async function getPgrExemptionScreen(
  ctx: TenantContext,
  companyId: string,
): Promise<PgrExemptionScreen> {
  const view = await getPgrExemption(ctx, companyId);
  const names =
    view.history.length > 0
      ? await memberNamesById(ctx.tenantId)
      : new Map<string, string>();
  const history = view.history.map((e) => ({
    ...e,
    declaredByName: names.get(e.declaredBy) ?? REMOVED_MEMBER_LABEL,
  }));
  return { ...view, history };
}

export async function declarePgrExemption(
  ctx: TenantContext,
  companyId: string,
  raw: unknown,
): Promise<PgrExemptionEvent> {
  assertPgrExemptionOwner(ctx);
  const id = companyUuid.parse(companyId);
  const values = pgrExemptionDeclareSchema.parse(raw);
  const [riskGrade, exposures] = await Promise.all([
    companyRiskGradeForPgrExemption(ctx.tenantId, id),
    listCompanyGesExposures(ctx.tenantId, id),
  ]);
  const problems = pgrExemptionDeclarationProblems({
    values,
    riskGrade,
    exposures,
    today: todayInSaoPaulo(),
  });
  if (problems.length || riskGrade === null)
    throw new ValidationError(
      `A dispensa do PGR não pode ser declarada: ${problems.join(" ")}`.trim(),
      { conditions: problems.join(" ") },
    );
  return insertPgrExemptionDeclaration(ctx, id, {
    ...values,
    riskGradeSnapshot: riskGrade,
  });
}

export async function revokePgrExemption(
  ctx: TenantContext,
  companyId: string,
  raw: unknown,
): Promise<PgrExemptionEvent> {
  assertPgrExemptionOwner(ctx);
  const id = companyUuid.parse(companyId);
  const values = pgrExemptionRevokeSchema.parse(raw);
  const history = await listPgrExemptionEvents(ctx.tenantId, id);
  if (history.at(-1)?.kind !== "declared")
    throw new ValidationError("Não há declaração de dispensa em vigor para revogar.");
  return insertPgrExemptionRevocation(ctx, id, { reason: values.reason });
}

export async function listPgrExemptionHistory(
  ctx: TenantContext,
  companyId: string,
): Promise<PgrExemptionEvent[]> {
  const history = await listPgrExemptionEvents(
    ctx.tenantId,
    companyUuid.parse(companyId),
  );
  return history.reverse();
}

export async function pgrExemptInForce(
  orgId: string,
  companyId: string,
): Promise<boolean> {
  const last = await listLastPgrExemptionEvent(orgId, companyId);
  if (last?.kind !== "declared") return false;
  const [history, riskGrade, exposures] = await Promise.all([
    listPgrExemptionEvents(orgId, companyId),
    companyRiskGradeForPgrExemption(orgId, companyId),
    listCompanyGesExposures(orgId, companyId),
  ]);
  return pgrExemptionState({ events: history, riskGrade, exposures }).declared;
}
