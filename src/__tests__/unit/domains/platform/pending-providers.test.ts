import { ACCESS_AREAS } from "@/shared/domains/platform/access-scopes";
import {
  buildPendingViews,
  countPendingRows,
  MEDICINE_PENDING_FALLBACK_HREF,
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
const SAFETY_ONLY = viewer({ role: "collaborator", isOwner: false, areas: ["safety"] });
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
      // Só os sem área são lidos (M4: a comunicação ao PGR é das duas áreas).
      expect(plan.load.map((p) => p.key)).toEqual([
        "pgr_reviews_assigned",
        "medical_communications_open",
      ]);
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

  describe("Medicina (M4)", () => {
    const MEDICAL: PendingProviderKey[] = [
      "medical_communications_open",
      "cat_notices_pending",
      "custody_transfers_pending",
      "immunization_pending",
      "risk_change_exams_pending",
    ];
    const withFocus = (count: number, overdue: number, focus: string): PendingRead => ({
      ok: true,
      value: { count, overdue, focus },
    });

    const HEALTH_KEYS = MEDICAL.filter((k) => k !== "medical_communications_open");

    it("os 5 provedores médicos são da organização e do serviço Medicina", () => {
      for (const key of MEDICAL)
        expect(provider(key)).toMatchObject({ audience: "org", module: "medicine" });
      for (const key of HEALTH_KEYS) expect(provider(key).area).toBe("health");
      // A comunicação ao PGR é das duas áreas: a Medicina escreve, a equipe do PGR responde.
      expect(provider("medical_communications_open").area).toBeUndefined();
    });

    it("staff com a área health vê os 5: owner, colaborador sem escopo e só-Medicina", () => {
      for (const v of [OWNER, COLLAB, HEALTH_ONLY])
        expect(visibleKeys(v)).toEqual(expect.arrayContaining(MEDICAL));
    });

    it("colaborador só de Segurança vê só a comunicação ao PGR; client não vê nada", () => {
      // canSee antes da consulta: o que é só da Medicina nem é lido para ele.
      const plan = planPendingProviders(SAFETY_ONLY, true);
      for (const key of HEALTH_KEYS) {
        expect(visibleKeys(SAFETY_ONLY)).not.toContain(key);
        expect(plan.load.map((p) => p.key)).not.toContain(key);
        expect(plan.unverifiable.map((p) => p.key)).not.toContain(key);
      }
      expect(plan.load.map((p) => p.key)).toContain("medical_communications_open");
      for (const key of MEDICAL) expect(visibleKeys(CLIENT)).not.toContain(key);
    });

    it("áreas ilegíveis: os da área health viram erro (nunca 0), não somem", () => {
      const plan = planPendingProviders(HEALTH_ONLY, false);
      for (const key of HEALTH_KEYS) {
        expect(plan.unverifiable.map((p) => p.key)).toContain(key);
        expect(plan.load.map((p) => p.key)).not.toContain(key);
      }
      // Sem área, a comunicação não depende delas: é lida (a RLS recorta as empresas).
      expect(plan.load.map((p) => p.key)).toContain("medical_communications_open");
      const views = buildPendingViews(plan, new Map());
      expect(views.find((v) => v.key === "immunization_pending")).toMatchObject({
        status: "error",
        count: null,
        overdue: null,
      });
    });

    it("rótulos só com contagem (sem nome, sem CID, sem texto do médico)", () => {
      expect(toPendingView(provider("medical_communications_open"), ok(2)).label).toBe(
        "2 comunicações em aberto",
      );
      expect(toPendingView(provider("cat_notices_pending"), ok(1)).label).toBe(
        "1 indicação de CAT sem desfecho",
      );
      expect(toPendingView(provider("custody_transfers_pending"), ok(3)).label).toBe(
        "3 termos de transferência pendentes",
      );
      expect(toPendingView(provider("immunization_pending"), ok(2, 1)).label).toBe(
        "2 GES com imunização pendente, 1 com reforço atrasado",
      );
      expect(toPendingView(provider("risk_change_exams_pending"), ok(3, 2)).label).toBe(
        "3 exames de mudança de riscos pendentes, 2 atrasados",
      );
      expect(toPendingView(provider("risk_change_exams_pending"), ok(1)).label).toBe(
        "1 exame de mudança de riscos pendente",
      );
      expect(toPendingView(provider("cat_notices_pending"), ok(0)).label).toBe(
        "Nenhuma indicação de CAT sem desfecho",
      );
    });

    it("gravidade alta só com atraso (mudança de riscos: prazo vencido; imunização: reforço)", () => {
      for (const key of ["immunization_pending", "risk_change_exams_pending"] as const) {
        expect(toPendingView(provider(key), ok(2, 1)).severity).toBe("high");
        expect(toPendingView(provider(key), ok(2, 0)).severity).toBe("medium");
      }
      for (const key of [
        "medical_communications_open",
        "cat_notices_pending",
        "custody_transfers_pending",
      ] as const)
        expect(toPendingView(provider(key), ok(2)).severity).toBe("medium");
    });

    it("destino: direto à única empresa/trabalhador; senão o painel da Medicina", () => {
      const cases: [PendingProviderKey, string][] = [
        ["medical_communications_open", "/companies/c1/pgr-communications"],
        ["cat_notices_pending", "/employees/c1"],
        ["custody_transfers_pending", "/companies/c1/pcmso-coordinator"],
        ["immunization_pending", "/companies/c1/immunization"],
        ["risk_change_exams_pending", "/employees/c1"],
      ];
      for (const [key, href] of cases) {
        const focused = toPendingView(provider(key), withFocus(2, 0, "c1"));
        expect(focused.href).toBe(href);
        // O id do alvo só vai no link: nem no rótulo nem em campo próprio.
        expect(focused.label).not.toContain("c1");
        expect(Object.keys(focused)).not.toContain("focus");
        expect(toPendingView(provider(key), ok(2)).href).toBe(
          MEDICINE_PENDING_FALLBACK_HREF,
        );
      }
    });

    it("contagem das linhas: total, atrasados e alvo só quando é um só", () => {
      expect(countPendingRows([])).toEqual({ count: 0, overdue: 0 });
      expect(
        countPendingRows([
          { overdue: true, focus: "c1" },
          { overdue: false, focus: "c1" },
        ]),
      ).toEqual({ count: 2, overdue: 1, focus: "c1" });
      expect(
        countPendingRows([
          { overdue: false, focus: "c1" },
          { overdue: false, focus: "c2" },
        ]),
      ).toEqual({ count: 2, overdue: 0 });
      expect(countPendingRows([{ overdue: false }])).toEqual({ count: 1, overdue: 0 });
    });
  });
});
