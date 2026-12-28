import {
  controlLevelLabel,
  controlLevelSchema,
  riskAgentTypeLabel,
  riskAgentTypeSchema,
} from "@/shared/domains/pgr/risks";

import type { PendingCounts, PendingPlan, PendingProviderKey } from "./pending-providers";

export const RISK_AGENT_TYPES = riskAgentTypeSchema.options;
export const CONTROL_LEVELS = controlLevelSchema.options;

export type CountByKey = { key: string; label: string; count: number };

export type DashboardKpis = {
  companies: number;
  employees: number;
  workUnits: number;
  ges: number;
  risks: number;
  pgrs: number;
};

/**
 * Organização sem nenhum cadastro da cadeia do PGR (todos os KPIs núcleo em 0): o
 * dashboard não tem o que mostrar e aponta para a Trilha de Sucesso (F8 · G-35).
 */
export function isDashboardEmpty(kpis: DashboardKpis): boolean {
  return Object.values(kpis).every((count) => count === 0);
}

/**
 * Pendências do dashboard (§17): cada número vem do MESMO provedor da tela Pendências
 * (`pending-providers.ts` + `repositories/pending-items.ts`), com o mesmo plano por papel e área.
 * `null` = não contado para esta sessão: provedor fora do acesso do colaborador (área) ou não
 * verificável (a leitura das áreas falhou; aí `DashboardSummary.pendingUnverified`). Nunca 0 falso.
 */
export type DashboardPending = {
  /** `pgr_validity.overdue`: PGR vigente (publicado por último) vencido. */
  pgrsExpired: number | null;
  /** `controls_overdue.count`. */
  controlsOverdue: number | null;
  /** `epi_low_stock.count`. */
  episLowStock: number | null;
  /** Sem provedor nas Pendências; contado só para quem vê a Segurança (mesmo gate do EPI). */
  episPendingReturn: number | null;
  /** `trainings_validity.overdue`. */
  trainingsExpired: number | null;
  /** `trainings_validity.count - overdue`. */
  trainingsDueSoon: number | null;
  /** `epi_ca_validity.overdue`. */
  episCaExpired: number | null;
  /** `epi_ca_validity.count - overdue`. */
  episCaDueSoon: number | null;
};

/** Provedores das Pendências que o dashboard mostra (todos SQL, lidos num comando só). */
export const DASHBOARD_PENDING_PROVIDERS = [
  "pgr_validity",
  "controls_overdue",
  "epi_low_stock",
  "trainings_validity",
  "epi_ca_validity",
] as const satisfies readonly PendingProviderKey[];

/** O que ler, a partir do plano das Pendências da sessão (quem não vê não dispara a leitura). */
export function dashboardPendingKeys(plan: PendingPlan): PendingProviderKey[] {
  const visible = new Set(plan.load.map((provider) => provider.key));
  return DASHBOARD_PENDING_PROVIDERS.filter((key) => visible.has(key));
}

/** Algum número do dashboard ficou sem verificação (áreas do colaborador ilegíveis)? */
export function dashboardPendingUnverified(plan: PendingPlan): boolean {
  const keys: readonly PendingProviderKey[] = DASHBOARD_PENDING_PROVIDERS;
  return plan.unverifiable.some((provider) => keys.includes(provider.key));
}

/**
 * Monta as pendências do dashboard a partir das contagens dos provedores (puro). Provedor sem
 * leitura → `null`. "A vencer" = total do provedor menos os vencidos (a mesma partição do rótulo
 * "N vencidos e M a vencer" das Pendências).
 */
export function dashboardPendingFrom(
  counts: ReadonlyMap<PendingProviderKey, PendingCounts>,
  episPendingReturn: number | null,
): DashboardPending {
  const overdue = (key: PendingProviderKey) => counts.get(key)?.overdue ?? null;
  const total = (key: PendingProviderKey) => counts.get(key)?.count ?? null;
  const dueSoon = (key: PendingProviderKey) => {
    const read = counts.get(key);
    return read ? read.count - read.overdue : null;
  };
  return {
    pgrsExpired: overdue("pgr_validity"),
    controlsOverdue: total("controls_overdue"),
    episLowStock: total("epi_low_stock"),
    episPendingReturn,
    trainingsExpired: overdue("trainings_validity"),
    trainingsDueSoon: dueSoon("trainings_validity"),
    episCaExpired: overdue("epi_ca_validity"),
    episCaDueSoon: dueSoon("epi_ca_validity"),
  };
}

export type ServiceOrdersSummary = {
  signed: number;
  pending: number;
  refused: number;
  total: number;
};

export type AccidentsSummary = {
  open: number;
  inAnalysis: number;
  resolved: number;
  archived: number;
  total: number;
};

export type EmployeesBreakdown = { active: number; inactive: number };

export type DashboardSummary = {
  kpis: DashboardKpis;
  employeesBreakdown: EmployeesBreakdown;
  risksByAgentType: CountByKey[];
  actionPlansByLevel: CountByKey[];
  pending: DashboardPending;
  /** Algum número de `pending` ficou `null` por não ser verificável (nunca "tudo em dia"). */
  pendingUnverified: boolean;
  serviceOrdersSummary?: ServiceOrdersSummary;
  accidentsSummary?: AccidentsSummary;
};

/**
 * Zero-fill: garante uma linha por chave conhecida (na ordem do enum), mesmo
 * quando a agregação não retornou aquele grupo. Puro — testável isoladamente.
 */
export function zeroFillCounts<T extends string>(
  keys: readonly T[],
  labelFn: (key: T) => string,
  rows: { key: string; count: number }[],
): CountByKey[] {
  const byKey = new Map(rows.map((r) => [r.key, r.count]));
  return keys.map((key) => ({ key, label: labelFn(key), count: byKey.get(key) ?? 0 }));
}

export function fillRisksByAgentType(
  rows: { key: string; count: number }[],
): CountByKey[] {
  return zeroFillCounts(RISK_AGENT_TYPES, riskAgentTypeLabel, rows);
}

export function fillActionPlansByLevel(
  rows: { key: string; count: number }[],
): CountByKey[] {
  return zeroFillCounts(CONTROL_LEVELS, controlLevelLabel, rows);
}

export type BarSegment = CountByKey & { percent: number };

/**
 * Percentual de cada barra relativo ao maior valor da série (para gráfico de
 * barras CSS). Série toda zerada → todos 0%. Puro/testável.
 */
export function withBarPercents(rows: CountByKey[]): BarSegment[] {
  const max = rows.reduce((m, r) => Math.max(m, r.count), 0);
  return rows.map((r) => ({
    ...r,
    percent: max === 0 ? 0 : Math.round((r.count / max) * 100),
  }));
}
