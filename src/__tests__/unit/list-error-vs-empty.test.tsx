/**
 * F8 · P10 (§6, "Erro de leitura"): nas listas fora da Medicina, a falha de leitura
 * nunca vira "nenhum registro" (nem "tudo em dia", G-26). Para cada página tocada:
 * com a Action principal falhando, aparece o `ListErrorState` (role="alert", "Tentar
 * novamente") e nenhuma mensagem de vazio; com a Action devolvendo vazio, aparece o
 * `EmptyState` (com o CTA quando quem vê pode criar) e nenhum alerta.
 *
 * As Actions são mockadas por módulo com um Proxy: qualquer função exportada vira um
 * `jest.fn` que, sem configuração, devolve falha — cada caso configura só o que a
 * página precisa ler com sucesso.
 */
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

import TrainingCatalogPage from "@/app/(protected)/training-catalog/page";
import TrainingCompliancePage from "@/app/(protected)/training-compliance/page";
import TrainingExpiryPage from "@/app/(protected)/training-expiry/page";
import CategoriesPage from "@/app/(protected)/categories/page";
import CompaniesPage from "@/app/(protected)/companies/page";
import EmployeesPage from "@/app/(protected)/employees/page";
import GesPage from "@/app/(protected)/ges/page";
import JobRolesPage from "@/app/(protected)/job-roles/page";
import TeamPage from "@/app/(protected)/team/page";
import WorkUnitsPage from "@/app/(protected)/work-units/page";
import EpiCatalogPage from "@/app/(protected)/epi-catalog/page";
import EpiReturnsPage from "@/app/(protected)/epi-returns/page";
import EpiStockHistoryPage from "@/app/(protected)/epi-stock/[id]/history/page";
import EpiStockPage from "@/app/(protected)/epi-stock/page";
import PgrPage from "@/app/(protected)/pgr/page";
import RiskAuditsPage from "@/app/(protected)/risk-audits/page";
import RiskAssessmentsPage from "@/app/(protected)/risks/[id]/assessments/page";
import ControlMeasuresPage from "@/app/(protected)/risks/[id]/control-measures/page";
import ErgonomicEvaluationsPage from "@/app/(protected)/risks/[id]/ergonomic-evaluations/page";
import RisksPage from "@/app/(protected)/risks/page";

const FAIL = { ok: false, error: { code: "INTERNAL", message: "falha" } } as const;

function mockActionModule(): Record<string, unknown> {
  const registry = ((globalThis as Record<string, unknown>).__p10ActionMocks ??=
    []) as jest.Mock[];
  const target: Record<string | symbol, unknown> = { __esModule: true };
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      if (typeof prop === "symbol" || prop === "then") return undefined;
      // Criada sob demanda (inclusive durante o render): sem configuração, falha.
      const fn = jest.fn(async () => ({
        ok: false,
        error: { code: "INTERNAL", message: "falha" },
      }));
      registry.push(fn);
      obj[prop] = fn;
      return fn;
    },
  }) as Record<string, unknown>;
}

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(async () => ({
    orgId: "org_a",
    userId: "user_a",
    role: "owner",
    plan: "pro",
  })),
}));
jest.mock("@/shared/server/actions/pgr/training-catalog", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/training-records", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/job-role-required-trainings", () =>
  mockActionModule(),
);
jest.mock("@/shared/server/actions/pgr/employees", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/categories", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/companies", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/ges", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/job-roles", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/work-units", () => mockActionModule());
jest.mock("@/shared/server/actions/platform/team", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/epi-catalog", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/epi-returns", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/epi-stock", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/stock-movements", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/risks", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/risk-assessments", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/control-measures", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/ai-control-measures", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/ergonomic-evaluations", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/pgr", () => mockActionModule());
jest.mock("@/shared/server/actions/safety/risk-audits", () => mockActionModule());

type Mocked = Record<string, jest.Mock>;
const actions = (path: string) => jest.requireMock(path) as Mocked;

const PAGED_EMPTY = { ok: true, data: { rows: [], total: 0 } } as const;
const LIST_EMPTY = { ok: true, data: [] } as const;

type Case = {
  name: string;
  render: () => Promise<ReactNode>;
  /** Action principal: falha no caso de erro, devolve `empty` no caso vazio. */
  target: [module: string, fn: string];
  empty: unknown;
  /** Leituras secundárias que a página precisa com sucesso nos dois casos. */
  ok?: [module: string, fn: string, value: unknown][];
  errorTitle: RegExp;
  emptyText: RegExp;
  cta?: { name: string; href: string };
};

const sp = <T extends object>(value: T = {} as T) => Promise.resolve(value);

const CASES: Case[] = [
  {
    name: "Conformidade de treinamentos (G-26)",
    render: () => TrainingCompliancePage(),
    target: [
      "@/shared/server/actions/pgr/job-role-required-trainings",
      "listNonComplianceAction",
    ],
    empty: LIST_EMPTY,
    errorTitle: /Não foi possível verificar a conformidade/,
    emptyText: /todos os obrigatórios estão em dia/,
  },
  {
    name: "Vencimento de treinamentos (G-26)",
    render: () => TrainingExpiryPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/training-records", "listTrainingExpiryAction"],
    empty: LIST_EMPTY,
    ok: [
      [
        "@/shared/server/actions/pgr/training-records",
        "getTrainingDueSummaryAction",
        { ok: true, data: { expired: 0, dueSoon: 0 } },
      ],
      ["@/shared/server/actions/pgr/employees", "listEmployeesAction", PAGED_EMPTY],
    ],
    errorTitle: /Não foi possível carregar os vencimentos/,
    emptyText: /tudo em dia por aqui/,
  },
  {
    name: "Catálogo de treinamentos",
    render: () => TrainingCatalogPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/training-catalog", "listTrainingCatalogAction"],
    empty: PAGED_EMPTY,
    ok: [
      [
        "@/shared/server/actions/pgr/training-catalog",
        "listTrainingNormsAction",
        LIST_EMPTY,
      ],
    ],
    errorTitle: /Não foi possível carregar o catálogo de treinamentos/,
    emptyText: /Nenhum treinamento cadastrado/,
    cta: { name: "Novo Treinamento", href: "/training-catalog/new" },
  },

  {
    name: "Categorias",
    render: () => CategoriesPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/categories", "listCategoriesAction"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar as categorias/,
    emptyText: /Nenhuma categoria cadastrada/,
    cta: { name: "Nova Categoria", href: "/categories/new" },
  },
  {
    name: "Empresas",
    render: () => CompaniesPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/companies", "listCompaniesAction"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar as empresas/,
    emptyText: /Nenhuma empresa cadastrada/,
    cta: { name: "Nova Empresa", href: "/companies/new" },
  },
  {
    name: "Funcionários",
    render: () => EmployeesPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/employees", "listEmployeesAction"],
    empty: PAGED_EMPTY,
    ok: [
      ["@/shared/server/actions/pgr/companies", "listCompanyOptionsAction", LIST_EMPTY],
    ],
    errorTitle: /Não foi possível carregar os funcionários/,
    emptyText: /Nenhum funcionário encontrado/,
    cta: { name: "Novo funcionário", href: "/employees/new" },
  },
  {
    name: "GES",
    render: () => GesPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/ges", "listGesAction"],
    empty: { ok: true, data: { rows: [], total: 0, totalWorkers: 0 } },
    errorTitle: /Não foi possível carregar os GES/,
    emptyText: /Nenhum GES cadastrado/,
    cta: { name: "Novo GES", href: "/ges/new" },
  },
  {
    name: "Funções",
    render: () => JobRolesPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/job-roles", "listJobRolesAction"],
    empty: PAGED_EMPTY,
    ok: [["@/shared/server/actions/pgr/ges", "listGesOptionsAction", LIST_EMPTY]],
    errorTitle: /Não foi possível carregar as funções/,
    emptyText: /Nenhuma função cadastrada/,
    cta: { name: "Nova Função", href: "/job-roles/new" },
  },
  {
    name: "Unidades de obra",
    render: () => WorkUnitsPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/work-units", "listWorkUnitsAction"],
    empty: PAGED_EMPTY,
    ok: [
      ["@/shared/server/actions/pgr/companies", "listCompanyOptionsAction", LIST_EMPTY],
    ],
    errorTitle: /Não foi possível carregar as unidades de obra/,
    emptyText: /Nenhuma unidade/,
    cta: { name: "Nova Unidade", href: "/work-units/new" },
  },
  {
    name: "Equipe",
    render: () => TeamPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/platform/team", "listTeamMembers"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar a equipe/,
    emptyText: /Nenhum membro encontrado/,
  },

  {
    name: "Catálogo de EPI",
    render: () => EpiCatalogPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/epi-catalog", "listEpiCatalogAction"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar o catálogo de EPI/,
    emptyText: /Nenhum item no catálogo ainda/,
    cta: { name: "Novo Item", href: "/epi-catalog/new" },
  },
  {
    name: "Estoque de EPI",
    render: () => EpiStockPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/epi-stock", "listEpiStockAction"],
    empty: PAGED_EMPTY,
    ok: [["@/shared/server/actions/pgr/categories", "listCategoriesAction", PAGED_EMPTY]],
    errorTitle: /Não foi possível carregar o estoque/,
    emptyText: /Nenhum item no estoque/,
    cta: { name: "Adicionar ao estoque", href: "/epi-stock/new" },
  },
  {
    name: "Histórico de movimentações do estoque",
    render: () =>
      EpiStockHistoryPage({
        params: Promise.resolve({ id: "stock-1" }),
        searchParams: sp(),
      }),
    target: ["@/shared/server/actions/pgr/stock-movements", "listStockMovementsAction"],
    empty: PAGED_EMPTY,
    ok: [
      [
        "@/shared/server/actions/pgr/epi-stock",
        "getEpiStockAction",
        { ok: true, data: { id: "stock-1", name: "Luva" } },
      ],
    ],
    errorTitle: /Não foi possível carregar as movimentações/,
    emptyText: /Nenhuma movimentação registrada/,
  },
  {
    name: "Devoluções de EPI",
    render: () => EpiReturnsPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/epi-returns", "listPendingReturnsAction"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar as devoluções pendentes/,
    emptyText: /Nenhum EPI pendente de devolução/,
  },

  {
    name: "Riscos",
    render: () => RisksPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/risks", "listRisksAction"],
    empty: PAGED_EMPTY,
    ok: [
      ["@/shared/server/actions/pgr/companies", "listCompanyOptionsAction", LIST_EMPTY],
    ],
    errorTitle: /Não foi possível carregar os riscos/,
    emptyText: /Nenhum risco encontrado/,
    cta: { name: "Novo risco", href: "/risks/new" },
  },
  {
    name: "Avaliações do risco",
    render: () =>
      RiskAssessmentsPage({
        params: Promise.resolve({ id: "risk-1" }),
        searchParams: sp(),
      }),
    target: ["@/shared/server/actions/pgr/risk-assessments", "listRiskAssessmentsAction"],
    empty: PAGED_EMPTY,
    ok: [
      [
        "@/shared/server/actions/pgr/risks",
        "getRiskAction",
        { ok: true, data: { id: "risk-1", description: "Ruído contínuo" } },
      ],
    ],
    errorTitle: /Não foi possível carregar as avaliações/,
    emptyText: /Nenhuma avaliação registrada/,
  },
  {
    name: "Medidas de controle do risco",
    render: () => ControlMeasuresPage({ params: Promise.resolve({ id: "risk-1" }) }),
    target: ["@/shared/server/actions/pgr/control-measures", "listControlMeasuresAction"],
    empty: PAGED_EMPTY,
    ok: [
      [
        "@/shared/server/actions/pgr/risks",
        "getRiskAction",
        { ok: true, data: { id: "risk-1", description: "Ruído contínuo" } },
      ],
    ],
    errorTitle: /Não foi possível carregar as medidas de controle/,
    emptyText: /Nenhuma medida de controle registrada/,
  },
  {
    name: "Avaliações ergonômicas do risco",
    render: () =>
      ErgonomicEvaluationsPage({
        params: Promise.resolve({ id: "risk-1" }),
        searchParams: sp(),
      }),
    target: [
      "@/shared/server/actions/pgr/ergonomic-evaluations",
      "listErgonomicEvaluationsAction",
    ],
    empty: PAGED_EMPTY,
    ok: [
      [
        "@/shared/server/actions/pgr/risks",
        "getRiskAction",
        { ok: true, data: { id: "risk-1", description: "Ruído contínuo" } },
      ],
    ],
    errorTitle: /Não foi possível carregar as avaliações ergonômicas/,
    emptyText: /Sem avaliação ergonômica registrada/,
    cta: { name: "Nova avaliação", href: "/risks/risk-1/ergonomic-evaluations/new" },
  },
  {
    name: "PGRs",
    render: () => PgrPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/pgr", "listPgrAction"],
    empty: PAGED_EMPTY,
    ok: [["@/shared/server/actions/platform/team", "listTeamMembers", PAGED_EMPTY]],
    errorTitle: /Não foi possível carregar os PGRs/,
    emptyText: /Nenhum PGR cadastrado ainda/,
    cta: { name: "Novo PGR", href: "/pgr/new" },
  },
  {
    name: "Auditorias de risco",
    render: () => RiskAuditsPage(),
    target: ["@/shared/server/actions/safety/risk-audits", "listRiskAuditsAction"],
    empty: PAGED_EMPTY,
    ok: [
      [
        "@/shared/server/actions/safety/risk-audits",
        "listRiskAuditRiskOptionsAction",
        LIST_EMPTY,
      ],
      [
        "@/shared/server/actions/safety/risk-audits",
        "listRiskAuditIncidentOptionsAction",
        LIST_EMPTY,
      ],
    ],
    errorTitle: /Não foi possível carregar as auditorias/,
    emptyText: /Nenhuma auditoria\./,
  },
];

function resetActions() {
  const registry = ((globalThis as Record<string, unknown>).__p10ActionMocks ??
    []) as jest.Mock[];
  for (const fn of registry) {
    fn.mockReset();
    fn.mockResolvedValue(FAIL);
  }
}

function arrange(c: Case, mode: "error" | "empty") {
  resetActions();
  for (const [module, fn, value] of c.ok ?? []) {
    actions(module)[fn]!.mockResolvedValue(value);
  }
  const [module, fn] = c.target;
  actions(module)[fn]!.mockResolvedValue(mode === "error" ? FAIL : c.empty);
}

describe.each(CASES.map((c) => [c.name, c] as const))("%s — erro ≠ vazio", (_name, c) => {
  it("falha de leitura: alerta com 'Tentar novamente', nunca o vazio", async () => {
    arrange(c, "error");
    render(await c.render());

    const alerts = screen.getAllByRole("alert");
    const main = alerts.find((a) => c.errorTitle.test(a.textContent ?? ""));
    expect(main).toBeDefined();
    expect(main).toHaveTextContent("Tentar novamente");
    expect(screen.queryByText(c.emptyText)).toBeNull();
    expect(
      screen.queryByRole("heading", { level: 3, name: "Nenhum registro encontrado" }),
    ).toBeNull();
  });

  it("leitura vazia: estado vazio, sem alerta de falha", async () => {
    arrange(c, "empty");
    render(await c.render());

    expect(screen.getAllByText(c.emptyText).length).toBeGreaterThan(0);
    expect(screen.queryByText(c.errorTitle)).toBeNull();
    if (c.cta) {
      const links = screen.getAllByRole("link", { name: c.cta.name });
      expect(links.some((l) => l.getAttribute("href") === c.cta!.href)).toBe(true);
    }
  });
});
