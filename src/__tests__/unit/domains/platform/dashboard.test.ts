import {
  CONTROL_LEVELS,
  DASHBOARD_PENDING_PROVIDERS,
  RISK_AGENT_TYPES,
  dashboardPendingFrom,
  dashboardPendingKeys,
  dashboardPendingUnverified,
  fillRisksByAgentType,
  zeroFillCounts,
} from "@/shared/domains/platform/dashboard";
import { ACCESS_AREAS } from "@/shared/domains/platform/access-scopes";
import {
  planPendingProviders,
  type PendingCounts,
  type PendingProviderKey,
} from "@/shared/domains/platform/pending-providers";
import type { TrailViewer } from "@/shared/domains/platform/success-trail";

describe("zeroFillCounts", () => {
  it("preenche todas as chaves na ordem, zerando as ausentes", () => {
    const out = zeroFillCounts(["a", "b", "c"] as const, (k) => k.toUpperCase(), [
      { key: "b", count: 5 },
    ]);
    expect(out).toEqual([
      { key: "a", label: "A", count: 0 },
      { key: "b", label: "B", count: 5 },
      { key: "c", label: "C", count: 0 },
    ]);
  });

  it("ignora chaves desconhecidas vindas da query", () => {
    const out = zeroFillCounts(["a"] as const, (k) => k, [
      { key: "a", count: 2 },
      { key: "zzz", count: 99 },
    ]);
    expect(out).toEqual([{ key: "a", label: "a", count: 2 }]);
  });
});

describe("fillRisksByAgentType", () => {
  it("sempre retorna os 7 grupos de agente (paridade ePGR), com rótulos", () => {
    const out = fillRisksByAgentType([{ key: "physical", count: 3 }]);
    expect(out).toHaveLength(RISK_AGENT_TYPES.length);
    const physical = out.find((r) => r.key === "physical");
    expect(physical?.count).toBe(3);
    expect(physical?.label).toBeTruthy();
    expect(out.every((r) => typeof r.label === "string" && r.label.length > 0)).toBe(
      true,
    );
  });
});

describe("CONTROL_LEVELS", () => {
  it("expõe os 5 níveis da hierarquia de controle", () => {
    expect(CONTROL_LEVELS).toEqual([
      "elimination",
      "substitution",
      "collective_protection",
      "administrative",
      "ppe",
    ]);
  });
});

describe("§17 — pendências do dashboard = provedores das Pendências", () => {
  const viewer = (overrides: Partial<TrailViewer> = {}): TrailViewer => ({
    role: "owner",
    areas: ACCESS_AREAS,
    isOwner: true,
    linkedMedicoId: null,
    coordinatorOf: [],
    ...overrides,
  });
  const collaborator = (areas: TrailViewer["areas"]) =>
    viewer({ role: "collaborator", isOwner: false, areas });

  it("lê só os provedores do plano da sessão (sem Segurança → nenhum)", () => {
    expect(dashboardPendingKeys(planPendingProviders(viewer(), true))).toEqual([
      ...DASHBOARD_PENDING_PROVIDERS,
    ]);
    expect(
      dashboardPendingKeys(planPendingProviders(collaborator(["health"]), true)),
    ).toEqual([]);
    expect(
      dashboardPendingKeys(planPendingProviders(collaborator(["safety"]), true)),
    ).toEqual([...DASHBOARD_PENDING_PROVIDERS]);
  });

  it("áreas ilegíveis → nada lido e marcado como não verificado (nunca 'tudo em dia')", () => {
    const plan = planPendingProviders(collaborator(["safety"]), false);
    expect(dashboardPendingKeys(plan)).toEqual([]);
    expect(dashboardPendingUnverified(plan)).toBe(true);
    expect(dashboardPendingUnverified(planPendingProviders(viewer(), true))).toBe(false);
  });

  it("mapeia contagens: vencidos = overdue; a vencer = total − overdue; sem leitura → null", () => {
    const counts = new Map<PendingProviderKey, PendingCounts>([
      ["pgr_validity", { count: 3, overdue: 1 }],
      ["controls_overdue", { count: 2, overdue: 2 }],
      ["epi_low_stock", { count: 4, overdue: 0 }],
      ["trainings_validity", { count: 5, overdue: 2 }],
      ["epi_ca_validity", { count: 1, overdue: 0 }],
    ]);
    expect(dashboardPendingFrom(counts, 7)).toEqual({
      pgrsExpired: 1,
      controlsOverdue: 2,
      episLowStock: 4,
      episPendingReturn: 7,
      trainingsExpired: 2,
      trainingsDueSoon: 3,
      episCaExpired: 0,
      episCaDueSoon: 1,
    });
    expect(dashboardPendingFrom(new Map(), null)).toEqual({
      pgrsExpired: null,
      controlsOverdue: null,
      episLowStock: null,
      episPendingReturn: null,
      trainingsExpired: null,
      trainingsDueSoon: null,
      episCaExpired: null,
      episCaDueSoon: null,
    });
  });
});
