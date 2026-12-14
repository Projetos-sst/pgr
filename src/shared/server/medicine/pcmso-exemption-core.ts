import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { getCompanyModules } from "@/shared/db/repositories/company-modules";
import {
  assertPcmsoExemptionOwner,
  companyRiskGradeForExemption,
  insertPcmsoExemptionDeclaration,
  insertPcmsoExemptionRevocation,
  listPcmsoExemptionEvents,
} from "@/shared/db/repositories/pcmso-exemption";
import { loadPcmsoStructureSources } from "@/shared/db/repositories/pcmso-structure";
import { listRiskAbsenceDeclarations } from "@/shared/db/repositories/risk-absence-declarations";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  pcmsoGesAnnexes,
  pcmsoRiskInventory,
} from "@/shared/domains/medicine/pcmso-definitive";
import {
  exemptionDeclarationProblems,
  exemptionValidUntil,
  pcmsoExemptionDeclareSchema,
  pcmsoExemptionRevokeSchema,
  pcmsoExemptionState,
  type ExemptionGesExposure,
  type PcmsoExemptionEvent,
  type PcmsoExemptionState,
} from "@/shared/domains/medicine/pcmso-exemption";
import { canUseMedicalRisk } from "@/shared/domains/medicine/risk-sources";
import { moduleIsEnabled } from "@/shared/domains/platform/company-modules";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { ValidationError } from "@/shared/errors/validation-error";

import { loadProposalSources } from "./exam-proposal-core";

const companyUuid = requiredUuid("Empresa inválida.");

/**
 * Situação do inventário por GES para a condição de exposição (NR-01 1.8.6), com a mesma regra
 * dos anexos do PCMSO: só risco validado de fonte conferível ou inexistência declarada contam.
 * Sem o serviço de Medicina habilitado o inventário médico não é lido: `null` (não confirmada).
 */
export async function loadExemptionExposures(
  ctx: TenantContext,
  companyId: string,
): Promise<ExemptionGesExposure[] | null> {
  const modules = await getCompanyModules(ctx.tenantId, companyId);
  if (!moduleIsEnabled(modules, "medicine")) return null;
  const [sources, structure, absenceDeclarations] = await Promise.all([
    loadProposalSources(ctx, companyId),
    loadPcmsoStructureSources(ctx, companyId),
    listRiskAbsenceDeclarations(ctx, companyId),
  ]);
  const usable = sources
    .filter((source) => !source.superseded)
    .flatMap((source) =>
      source.risks.filter((risk) => canUseMedicalRisk(risk.status, source.freshness)),
    );
  return pcmsoGesAnnexes({
    structure,
    risks: usable.map((risk) => ({
      exposureGroup: risk.content.exposureGroup,
      jobRole: risk.content.jobRole?.trim() ?? "",
      description: risk.content.description,
      agentType: risk.content.agentType,
      possibleInjuries: risk.content.possibleInjuries?.trim() || null,
    })),
    planItems: [],
    inventory: pcmsoRiskInventory(sources, absenceDeclarations),
  }).items.map((annex) => ({
    ges: annex.ges,
    riskStatus: annex.riskStatus,
    agentTypes: annex.riskCategories.map((c) => c.category),
  }));
}

export type PcmsoExemptionView = PcmsoExemptionState & {
  history: PcmsoExemptionEvent[];
  riskGrade: number | null;
};

/** Situação de hoje (America/Sao_Paulo), com as condições vivas e o histórico. */
export async function getPcmsoExemption(
  ctx: TenantContext,
  companyId: string,
): Promise<PcmsoExemptionView> {
  const id = companyUuid.parse(companyId);
  // Primeiro o histórico: confere empresa, tenant e serviço (Medicina ou PGR) antes de tudo.
  const history = await listPcmsoExemptionEvents(ctx, id);
  const [riskGrade, exposures] = await Promise.all([
    companyRiskGradeForExemption(ctx, id),
    loadExemptionExposures(ctx, id),
  ]);
  const state = pcmsoExemptionState({
    events: history,
    riskGrade,
    exposures,
    today: todayInSaoPaulo(),
  });
  return { ...state, history: [...history].reverse(), riskGrade };
}

/**
 * Declara a dispensa (owner). As 4 condições são conferidas com os dados vivos; qualquer uma não
 * confirmada recusa (422) com a lista. Nada é apagado: exames, ASOs, pendências e PCMSO seguem.
 */
export async function declarePcmsoExemption(
  ctx: TenantContext,
  companyId: string,
  raw: unknown,
): Promise<PcmsoExemptionEvent> {
  // Papel antes de tudo: quem não pode declarar recebe 403, não a lista das condições.
  assertPcmsoExemptionOwner(ctx);
  const id = companyUuid.parse(companyId);
  const values = pcmsoExemptionDeclareSchema.parse(raw);
  await listPcmsoExemptionEvents(ctx, id);
  const [riskGrade, exposures] = await Promise.all([
    companyRiskGradeForExemption(ctx, id),
    loadExemptionExposures(ctx, id),
  ]);
  const today = todayInSaoPaulo();
  const problems = exemptionDeclarationProblems({ values, riskGrade, exposures, today });
  if (problems.length || riskGrade === null || exposures === null)
    throw new ValidationError(
      `A dispensa do PCMSO não pode ser declarada: ${problems.join(" ")}`.trim(),
      { conditions: problems.join(" ") },
    );
  return insertPcmsoExemptionDeclaration(ctx, id, {
    ...values,
    riskGradeSnapshot: riskGrade,
    // Retrato do inventário no ato (GES, situação e tipos de agente; sem nome de pessoa).
    riskBasisSnapshot: { capturedOn: today, ges: exposures },
    validFrom: today,
    validUntil: exemptionValidUntil(today),
  });
}

/** Revoga a declaração em vigor (owner); a empresa volta a ser obrigada daqui em diante. */
export async function revokePcmsoExemption(
  ctx: TenantContext,
  companyId: string,
  raw: unknown,
): Promise<PcmsoExemptionEvent> {
  assertPcmsoExemptionOwner(ctx);
  const id = companyUuid.parse(companyId);
  const values = pcmsoExemptionRevokeSchema.parse(raw);
  const history = await listPcmsoExemptionEvents(ctx, id);
  if (history.at(-1)?.kind !== "declared")
    throw new ValidationError("Não há declaração de dispensa em vigor para revogar.");
  return insertPcmsoExemptionRevocation(ctx, id, {
    reason: values.reason,
    validFrom: todayInSaoPaulo(),
  });
}

/** Dispensa em vigor hoje (para o aviso da conferência do ASO, NR-7 7.7.3). */
export async function pcmsoExemptInForce(
  ctx: TenantContext,
  companyId: string,
): Promise<boolean> {
  const id = companyUuid.parse(companyId);
  const history = await listPcmsoExemptionEvents(ctx, id);
  const last = history.at(-1);
  const today = todayInSaoPaulo();
  // Sem declaração no prazo, nada mais a ler (o caso comum).
  if (last?.kind !== "declared" || !last.validUntil || today > last.validUntil)
    return false;
  const [riskGrade, exposures] = await Promise.all([
    companyRiskGradeForExemption(ctx, id),
    loadExemptionExposures(ctx, id),
  ]);
  return pcmsoExemptionState({ events: history, riskGrade, exposures, today }).exempt;
}
