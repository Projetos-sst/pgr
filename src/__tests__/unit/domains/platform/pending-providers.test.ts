import { ACCESS_AREAS } from "@/shared/domains/platform/access-scopes";
import {
  buildPendingViews,
  PENDING_ERROR_REASON,
  PENDING_PROVIDER_KEYS,
  PENDING_PROVIDERS,
  planPendingProviders,
  resolvePendingTab,
  summarizePendingTab,
  toPendingView,
  type PendingProviderKey,
  type PendingRead,
} from "@/shared/domains/platform/pending-providers";
import type { TrailViewer } from "@/shared/domains/platform/success-trail";

const viewer = (overrides: Partial<TrailViewer> = {}): TrailViewer => ({
  role: "owner",
  areas: ACCESS_AREAS,
  isOwner: true,
  linkedMedicoId: null,
  coordinatorOf: [],
  ...overrides,
});
const OWNER = viewer();
const COLLAB = viewer({ role: "collaborator", isOwner: false });
const HEALTH_ONLY = viewer({ role: "collaborator", isOwner: false, areas: ["health"] });
const CLIENT = viewer({ role: "client", isOwner: false });

const provider = (key: PendingProviderKey) =>
  PENDING_PROVIDERS.find((p) => p.key === key)!;
const visibleKeys = (v: TrailViewer) =>
  PENDING_PROVIDERS.filter((p) => p.canSee(v)).map((p) => p.key);
const ok = (count: number, overdue = 0): PendingRead => ({
  ok: true,
  value: { count, overdue },
});

describe("Pendências — registro de provedores (F8 · P9)", () => {
  it("cada chave do tipo tem exatamente um provedor, e as chaves são únicas", () => {
    expect(PENDING_PROVIDERS.map((p) => p.key).sort()).toEqual(
      [...PENDING_PROVIDER_KEYS].sort(),
    );
  });

  describe("canSee por papel", () => {
    it("owner vê tudo, inclusive 'empresa sem serviço'", () => {
      expect(visibleKeys(OWNER)).toEqual(PENDING_PROVIDERS.map((p) => p.key));
    });

    it("colaborador sem escopo vê tudo menos o que só o owner faz", () => {
      expect(visibleKeys(COLLAB)).not.toContain("companies_without_service");
      expect(visibleKeys(COLLAB)).toContain("pgr_reviews_assigned");
      expect(visibleKeys(COLLAB)).toContain("pgr_validity");
    });

    it("colaborador só de Medicina não vê os prazos de Segurança (escopo por área)", () => {
      const keys = visibleKeys(HEALTH_ONLY);
      for (const p of PENDING_PROVIDERS.filter((x) => x.area === "safety"))
        expect(keys).not.toContain(p.key);
      // A revisão designada a ele é um ato dele, independentemente da área.
      expect(keys).toContain("pgr_reviews_assigned");
    });

    it("client não vê nenhum provedor (o gate da página e da REST também recusa)", () => {
      expect(visibleKeys(CLIENT)).toEqual([]);
    });

    it("o administrador do Clerk (owner sem isOwner) não ganha o que é só do owner por engano", () => {
      expect(visibleKeys(viewer({ isOwner: false }))).not.toContain(
        "companies_without_service",
      );
    });
  });

  describe("plano de leitura", () => {
    it("canSee é aplicado antes da consulta: o client não lê nada", () => {
      expect(planPendingProviders(CLIENT, true)).toEqual({ load: [], unverifiable: [] });
    });

    it("áreas do colaborador ilegíveis → provedores com área viram erro, não somem", () => {
      const plan = planPendingProviders(COLLAB, false);
      expect(plan.load.map((p) => p.key)).toEqual(["pgr_reviews_assigned"]);
      expect(plan.unverifiable.map((p) => p.key)).toContain("pgr_validity");
      expect(plan.unverifiable.map((p) => p.key)).not.toContain(
        "companies_without_service",
      );
      const views = buildPendingViews(plan, new Map([["pgr_reviews_assigned", ok(0)]]));
      const validity = views.find((v) => v.key === "pgr_validity")!;
      expect(validity).toMatchObject({ status: "error", count: null });
    });
  });

  describe("erro ≠ zero", () => {
    it("leitura com falha: status error, contagem nula e o texto que não promete 'em dia'", () => {
      const view = toPendingView(provider("controls_overdue"), { ok: false });
      expect(view).toMatchObject({
        status: "error",
        count: null,
        overdue: null,
        severity: null,
        href: null,
        label: PENDING_ERROR_REASON,
      });
    });

    it("zero só quando a leitura funcionou", () => {
      const view = toPendingView(provider("controls_overdue"), ok(0));
      expect(view).toMatchObject({ status: "ok", count: 0, severity: null });
      expect(view.label).toBe("Nenhuma medida em atraso");
    });

    it("um provedor com falha não zera os outros", () => {
      const plan = planPendingProviders(OWNER, true);
      const reads = new Map<PendingProviderKey, PendingRead>(
        plan.load.map((p) => [p.key, ok(2, 1)]),
      );
      reads.set("pgr_validity", { ok: false });
      const views = buildPendingViews(plan, reads);
      expect(views).toHaveLength(PENDING_PROVIDERS.length);
      expect(views.find((v) => v.key === "pgr_validity")?.status).toBe("error");
      expect(views.filter((v) => v.status === "ok")).toHaveLength(
        PENDING_PROVIDERS.length - 1,
      );
      expect(summarizePendingTab(views, "org")).toMatchObject({ failed: 1 });
    });

    it("leitura ausente no mapa conta como erro, não como zero", () => {
      const views = buildPendingViews(planPendingProviders(OWNER, true), new Map());
      expect(views.every((v) => v.status === "error")).toBe(true);
    });
  });

  describe("rótulos, gravidade e destino", () => {
    it("vencidos e a vencer no mesmo rótulo; gravidade alta só com vencido", () => {
      const both = toPendingView(provider("pgr_validity"), ok(3, 2));
      expect(both.label).toBe("2 PGRs vencidos e 1 a vencer");
      expect(both.severity).toBe("high");
      const dueOnly = toPendingView(provider("trainings_validity"), ok(1, 0));
      expect(dueOnly.label).toBe("1 treinamento a vencer");
      expect(dueOnly.severity).toBe("medium");
      expect(toPendingView(provider("pgr_validity"), ok(1, 1)).label).toBe(
        "1 PGR vencido",
      );
    });

    it("CA vencido leva ao filtro de vencidos do estoque", () => {
      expect(toPendingView(provider("epi_ca_validity"), ok(2, 1)).href).toBe(
        "/epi-stock?caStatus=expired",
      );
      expect(toPendingView(provider("epi_ca_validity"), ok(2, 0)).href).toBe(
        "/epi-stock",
      );
    });

    it("rótulos não trazem nome de pessoa nem de empresa: só contagem", () => {
      for (const p of PENDING_PROVIDERS) {
        const label = toPendingView(p, ok(4, 1)).label;
        expect(label).toMatch(/^\d|^Nenhum|^Todas/);
      }
    });
  });

  describe("abas", () => {
    const views = (mine: PendingRead) =>
      buildPendingViews(
        planPendingProviders(OWNER, true),
        new Map<PendingProviderKey, PendingRead>([
          ["pgr_reviews_assigned", mine],
          ["companies_without_service", ok(0)],
          ["pgr_validity", ok(2, 2)],
        ]),
      );

    it("a aba da URL vale quando é válida", () => {
      expect(resolvePendingTab("org", views(ok(1)))).toBe("org");
      expect(resolvePendingTab("mine", views(ok(0)))).toBe("mine");
    });

    it("sem aba: 'Minhas' quando há algo meu (ou erro), senão 'Da organização'", () => {
      expect(resolvePendingTab(undefined, views(ok(1)))).toBe("mine");
      expect(resolvePendingTab(undefined, views({ ok: false }))).toBe("mine");
      expect(resolvePendingTab("qualquer", views(ok(0)))).toBe("org");
    });

    it("resumo por aba separa 'Minhas' de 'Da organização'", () => {
      const v = views(ok(1));
      expect(summarizePendingTab(v, "mine")).toEqual({ count: 1, overdue: 0, failed: 0 });
      // Os provedores sem leitura no mapa aparecem como erro na aba deles.
      expect(summarizePendingTab(v, "org").count).toBe(2);
      expect(summarizePendingTab(v, "org").failed).toBeGreaterThan(0);
    });
  });
});
