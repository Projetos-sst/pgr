import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as dashboardRepo from "@/shared/db/repositories/dashboard";
import * as trailRepo from "@/shared/db/repositories/success-trail";
import type {
  CompanyTrailFactsResult,
  CompanyTrailFactsRow,
  TrailCompanyListParams,
} from "@/shared/db/repositories/success-trail";
import { ACCESS_AREAS, allowedAreas } from "@/shared/domains/platform/access-scopes";
import {
  companyDocumentStates,
  trackStatesOf,
  type CompanyDocumentStates,
} from "@/shared/domains/platform/company-hub";
import {
  deriveOnboardingProgress,
  officeTrailViewer,
  type OnboardingProgress,
} from "@/shared/domains/platform/onboarding";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import {
  ACCESS_FACT_GROUP,
  type TrailViewer,
} from "@/shared/domains/platform/success-trail";
import {
  briefTrack,
  companyTrailFacts,
  deriveCompanyTracks,
  PGR_REF,
  withApprovalVersion as verifiedApproval,
  type TrailTrackBrief,
  type TrailTrackView,
} from "@/shared/domains/platform/trail-tracks";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { getPcmsoExemption } from "@/shared/server/medicine/pcmso-exemption-core";
import { currentPgrApprovalState } from "@/shared/server/pgr/document-approval-core";
import { pgrExemptInForce } from "@/shared/server/pgr/pgr-exemption-core";
import { logTenantEvent, safeErrorMessage } from "@/shared/tenant/audit-log";
import type { Paginated } from "@/shared/pagination";
import { isTeamManagementAvailable } from "@/shared/tenant/plan";
import { toDomainRole } from "@/shared/tenant/roles";

/**
 * Progresso da Trilha (recorte Escritório) para a sessão — núcleo comum da Server Action
 * e da REST `GET /api/v1/onboarding`, para que as duas nunca divirjam. O tenant e o papel
 * vêm da sessão; o administrador nunca é restrito por escopo, então só o colaborador lê
 * as próprias áreas. Se essa leitura falhar, as etapas com área ficam `error` (nunca
 * "fora do acesso" nem "pendente").
 */
export async function getOnboardingProgress(
  ctx: TenantContext,
): Promise<OnboardingProgress> {
  const role = toDomainRole(ctx.role);
  const isOwner = role === "owner";
  const { scopeAreas, ...facts } = await dashboardRepo.getOnboardingFacts(
    ctx.tenantId,
    isOwner ? undefined : ctx.userId,
  );
  const areas = isOwner
    ? [...ACCESS_AREAS]
    : allowedAreas(
        role,
        (scopeAreas ?? []).map((area) => ({ area })),
      );
  // O plano vem da sessão (não é fato de banco): a equipe só se aplica no Pro.
  const counts = {
    ...facts.counts,
    teamAvailable: isTeamManagementAvailable(ctx.plan) ? 1 : 0,
  };
  return deriveOnboardingProgress({ ...facts, counts }, officeTrailViewer(role, areas));
}

/** Badge do header da Trilha: aparece enquanto o escritório não tem documento disponível. */
export type OfficeTrailBadge = { show: boolean };

/**
 * Badge do header (revisão da P4, P2-5). O layout protegido roda em toda navegação: lê só se
 * há documento disponível (uma consulta, um savepoint), nunca o progresso inteiro — a equipe e
 * o resto do recorte Escritório ficam para a página. Falha de leitura mantém o badge (nunca
 * "concluído"). Núcleo da Server Action `getOfficeTrailBadgeAction` (gate de staff: `client`
 * não recebe badge).
 */
export async function getOfficeTrailBadge(ctx: TenantContext): Promise<OfficeTrailBadge> {
  const read = await dashboardRepo.readOfficeDocumentAvailable(ctx.tenantId);
  return { show: !(read.ok && read.value) };
}

// ---------------------------------------------------------------------------------------
// F8 · P4 — recortes Empresa e Serviço
// ---------------------------------------------------------------------------------------

/** Empresa da lista de `/getting-started`, com o resumo de cada serviço (sem as etapas). */
export type TrailCompanySummary = {
  companyId: string;
  name: string;
  tracks: TrailTrackBrief[];
};

/** Trilha completa de uma empresa: serviço PGR (P1–P16) e Medicina (F8 · M1). */
export type CompanyTrail = {
  companyId: string;
  name: string;
  /**
   * PGR de referência (o publicado mais recente, ou o mais recente), para a conferência de
   * preenchimento da etapa de assinatura. `null` sem PGR ou com o serviço fora da trilha ativa.
   */
  pgrId: string | null;
  tracks: TrailTrackView[];
  /**
   * F8 · P5 (hub da empresa): estado do PGR e do PCMSO — só existência e estado (§7.2), e só
   * dos serviços ativos para quem pede (`null` nos outros).
   */
  documents: CompanyDocumentStates;
};

type FactsResult = CompanyTrailFactsResult<object>;

/** Áreas de quem pede nesta empresa (escopo do colaborador; sem linha de escopo, sem restrição). */
function viewerAreas(ctx: TenantContext, row: CompanyTrailFactsRow, result: FactsResult) {
  const own = result.scopes?.get(row.id) ?? [];
  return allowedAreas(
    toDomainRole(ctx.role),
    result.scopeCount === 0 ? [] : own.map((area) => ({ area })),
  );
}

function companyTrailOf(
  ctx: TenantContext,
  row: CompanyTrailFactsRow,
  result: FactsResult,
  optional: boolean,
): { tracks: TrailTrackView[]; pgrId: string | null; documents: CompanyDocumentStates } {
  const role = toDomainRole(ctx.role);
  const areas = viewerAreas(ctx, row, result);
  const isReviewer = row.reviewerUserId === ctx.userId && row.pgrCreatedBy !== ctx.userId;
  const isAuthor = row.pgrCreatedBy !== null && row.pgrCreatedBy === ctx.userId;
  const viewer: TrailViewer = {
    ...officeTrailViewer(role, areas),
    reviewerOf: isReviewer ? [row.id] : [],
    authorOf: isAuthor ? [row.id] : [],
    // F8 · M1: a conta vinculada do coordenador em vigor age nas etapas do coordenador.
    coordinatorOf: row.coordinatorUserId === ctx.userId ? [row.id] : [],
  };
  const facts = companyTrailFacts(row.id, row.reads);
  const withAccess = result.accessFailed
    ? { ...facts, failed: [...facts.failed, ACCESS_FACT_GROUP] }
    : facts;
  const tracks = deriveCompanyTracks(withAccess, viewer, row.id, { optional });
  const pgrActive = tracks.find((track) => track.key === "pgr")?.state === "active";
  return {
    tracks,
    pgrId: pgrActive ? (facts.refs?.[PGR_REF] ?? null) : null,
    documents: companyDocumentStates(verifiedApproval(withAccess), trackStatesOf(tracks)),
  };
}

const memberOf = (ctx: TenantContext) =>
  toDomainRole(ctx.role) === "owner" ? undefined : ctx.userId;

/**
 * Empresas visíveis (RLS: tenant da sessão e escopo do colaborador), paginadas, com o resumo
 * de cada serviço. Núcleo comum da Server Action e da REST `GET /api/v1/onboarding/companies`.
 */
export async function listTrailCompanies(
  ctx: TenantContext,
  params: TrailCompanyListParams = {},
): Promise<Paginated<TrailCompanySummary>> {
  const result = await trailRepo.listTrailCompanyFacts(
    ctx.tenantId,
    params,
    memberOf(ctx),
  );
  // Sequencial (sem segunda conexão): a conferência só roda para empresa com declaração.
  const rows: TrailCompanySummary[] = [];
  for (const raw of result.rows) {
    const row = await withPgrExemption(ctx, raw);
    rows.push({
      companyId: row.id,
      name: row.name,
      tracks: companyTrailOf(ctx, row, result, false).tracks.map(briefTrack),
    });
  }
  return { total: result.total, rows };
}

const companyIdSchema = requiredUuid("Empresa inválida.");

/**
 * Trilha completa de uma empresa. O `companyId` é só um filtro: empresa inexistente, de outro
 * tenant ou fora do escopo do colaborador → `NOT_FOUND` (a RLS a esconde). Núcleo comum da
 * Server Action e da REST `GET /api/v1/onboarding/companies/{id}`.
 */
export async function getCompanyTrail(
  ctx: TenantContext,
  companyId: string,
): Promise<CompanyTrail> {
  const id = companyIdSchema.safeParse(companyId);
  if (!id.success) throw new NotFoundError();
  const result = await trailRepo.getCompanyTrailFacts(
    ctx.tenantId,
    id.data,
    memberOf(ctx),
  );
  if (!result) throw new NotFoundError();
  // Sem a área Saúde (ou com o escopo não confirmado), a trilha da Medicina nem aparece: a
  // conferência da dispensa não é lida.
  const health =
    !result.accessFailed && viewerAreas(ctx, result.row, result).includes("health");
  const row = await withPgrExemption(
    ctx,
    await withPcmsoExemption(ctx, await withApprovalVersion(ctx, result.row), health),
  );
  return { companyId: row.id, name: row.name, ...companyTrailOf(ctx, row, result, true) };
}

/**
 * Revisão da P4 (P1): no detalhe, um parecer favorável ainda não assinado é conferido contra a
 * versão ATUAL do PGR por `currentPgrApprovalState` — o mesmo critério do gate da assinatura
 * (`assertPgrApprovalCurrent`), reusado e não reimplementado. Roda depois da leitura dos fatos
 * (sequencial, sem segunda conexão) e só quando o parecer é favorável e o PGR não foi assinado
 * nem publicado. Falha → o grupo `approval_version` fica em erro ("não verificada"), nunca
 * "concluída".
 */
async function withApprovalVersion(
  ctx: TenantContext,
  row: CompanyTrailFactsRow,
): Promise<CompanyTrailFactsRow> {
  const facts = companyTrailFacts(row.id, row.reads);
  const counts = facts.counts;
  const pgrId = facts.refs?.[PGR_REF];
  const pending =
    (counts.approvalDecidedApproved ?? 0) > 0 &&
    (counts.refSigned ?? 0) === 0 &&
    (counts.refPublished ?? 0) === 0;
  if (!pending || !pgrId) return row;
  try {
    const state = await currentPgrApprovalState(ctx.tenantId, pgrId);
    const byCompany = new Map([
      [
        row.id,
        {
          approvalApproved: state?.status === "approved" ? 1 : 0,
          approvalStale: state?.status === "stale" ? 1 : 0,
        },
      ],
    ]);
    return {
      ...row,
      reads: [...row.reads, { group: "approval_version", ok: true, byCompany }],
    };
  } catch (error) {
    logTenantEvent("error", {
      operation: "platform.onboarding.company_facts",
      outcome: "rejected",
      reason: "fact_group_approval_version",
      error: safeErrorMessage(error),
    });
    return { ...row, reads: [...row.reads, { group: "approval_version", ok: false }] };
  }
}

/**
 * F8 · M1: situação da dispensa do PCMSO (NR-01 1.8.6) no detalhe da empresa. Só uma declaração
 * dentro do prazo pode dispensar; nesse caso a situação é conferida por `getPcmsoExemption` — a
 * mesma regra da tela da dispensa, com as condições vivas (GR e inventário). Sem declaração no
 * prazo, nenhuma consulta a mais. Falha da leitura (ou do grupo `medicine`) → `exemption` em erro:
 * as etapas do PCMSO ficam "não verificadas", nunca dispensadas nem pendentes.
 */
async function withPcmsoExemption(
  ctx: TenantContext,
  row: CompanyTrailFactsRow,
  health: boolean,
): Promise<CompanyTrailFactsRow> {
  const medicine = row.reads.find((read) => read.group === "medicine");
  if (!medicine) return row;
  const exemption = (exempt: boolean | null) => ({
    ...row,
    reads: [
      ...row.reads,
      exempt === null
        ? ({ group: "exemption", ok: false } as const)
        : ({
            group: "exemption",
            ok: true,
            byCompany: new Map([[row.id, { pcmsoExempt: exempt ? 1 : 0 }]]),
          } as const),
    ],
  });
  // Fora da área Saúde a trilha é `restricted` (a regra vem antes do erro): `null` só garante que
  // nada vira "dispensado" sem conferência.
  if (!medicine.ok || !health) return exemption(null);
  if ((medicine.byCompany.get(row.id)?.medExemptionDeclared ?? 0) === 0)
    return exemption(false);
  try {
    return exemption((await getPcmsoExemption(ctx, row.id)).exempt);
  } catch (error) {
    logTenantEvent("error", {
      operation: "platform.onboarding.company_facts",
      outcome: "rejected",
      reason: "fact_group_exemption",
      error: safeErrorMessage(error),
    });
    return exemption(null);
  }
}

/**
 * P2-G (auditoria final): situação da dispensa do PGR (NR-01 1.8.4) na trilha da empresa. Só uma
 * declaração como último evento pode dispensar; nesse caso a situação é conferida por
 * `pgrExemptInForce` — a mesma regra da tela da dispensa, com as condições vivas (grau de risco e
 * inventário). Sem declaração, nenhuma consulta a mais. Falha da leitura (ou da conferência) →
 * `pgr_exemption` em erro: as etapas do documento PGR ficam "não verificadas", nunca dispensadas
 * nem pendentes. A dispensa só informa: nada aqui bloqueia quem quiser emitir o PGR.
 */
async function withPgrExemption(
  ctx: TenantContext,
  row: CompanyTrailFactsRow,
): Promise<CompanyTrailFactsRow> {
  const read = row.reads.find((r) => r.group === "pgr_exemption");
  if (!read || !read.ok) return row;
  const exempt = (value: boolean | null): CompanyTrailFactsRow => ({
    ...row,
    reads: [
      ...row.reads,
      value === null
        ? ({ group: "pgr_exemption", ok: false } as const)
        : ({
            group: "pgr_exemption",
            ok: true,
            byCompany: new Map([[row.id, { pgrExempt: value ? 1 : 0 }]]),
          } as const),
    ],
  });
  if ((read.byCompany.get(row.id)?.pgrExemptionDeclared ?? 0) === 0) return exempt(false);
  try {
    return exempt(await pgrExemptInForce(ctx.tenantId, row.id));
  } catch (error) {
    logTenantEvent("error", {
      operation: "platform.onboarding.company_facts",
      outcome: "rejected",
      reason: "fact_group_pgr_exemption",
      error: safeErrorMessage(error),
    });
    return exempt(null);
  }
}
