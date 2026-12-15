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
import ActionPlansPage from "@/app/(protected)/action-plans/page";
import EquipmentInspectionsPage from "@/app/(protected)/equipment-inspections/page";
import EsocialPage from "@/app/(protected)/esocial/page";
import FormControlsPage from "@/app/(protected)/form-controls/page";
import IncidentsManagementPage from "@/app/(protected)/incidents/management/page";
import IncidentsPage from "@/app/(protected)/incidents/page";
import InspectionPlansPage from "@/app/(protected)/inspection-plans/page";
import CampaignsPage from "@/app/(protected)/psychosocial/campaigns/page";
import RiskFactorsPage from "@/app/(protected)/psychosocial/risk-factors/page";
import SafetyInspectionsPage from "@/app/(protected)/safety-inspections/page";
import SchedulePage from "@/app/(protected)/schedule/page";
import ServiceOrdersPage from "@/app/(protected)/service-orders/page";
import VehiclesPage from "@/app/(protected)/vehicles/page";
import VehicularInspectionsPage from "@/app/(protected)/vehicular-inspections/page";
import WorkPermitsPage from "@/app/(protected)/work-permits/page";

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
jest.mock("@/shared/server/actions/safety/action-plans", () => mockActionModule());
jest.mock("@/shared/server/actions/safety/accidents", () => mockActionModule());
jest.mock("@/shared/server/actions/safety/service-orders", () => mockActionModule());
jest.mock("@/shared/server/actions/inspections/safety-inspections", () =>
  mockActionModule(),
);
jest.mock("@/shared/server/actions/inspections/equipment-inspections", () =>
  mockActionModule(),
);
jest.mock("@/shared/server/actions/inspections/vehicular-inspections", () =>
  mockActionModule(),
);
jest.mock("@/shared/server/actions/inspections/plans", () => mockActionModule());
jest.mock("@/shared/server/actions/inspections/vehicles", () => mockActionModule());
jest.mock("@/shared/server/actions/work-permits/work-permits", () => mockActionModule());
jest.mock("@/shared/server/actions/documents/form-controls", () => mockActionModule());
jest.mock("@/shared/server/actions/psychosocial/campaigns", () => mockActionModule());
jest.mock("@/shared/server/actions/psychosocial/risk-factors", () => mockActionModule());
jest.mock("@/shared/server/actions/platform/scheduling", () => mockActionModule());
jest.mock("@/shared/server/actions/esocial/events", () => mockActionModule());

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
  {
    name: "Planos de ação",
    render: () => ActionPlansPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/safety/action-plans", "listActionPlansAction"],
    empty: PAGED_EMPTY,
    ok: [
      [
        "@/shared/server/actions/safety/action-plans",
        "listActionPlanKpisAction",
        {
          ok: true,
          data: {
            planned: 0,
            inProgress: 0,
            completed: 0,
            cancelled: 0,
            dueSoon: 0,
            total: 0,
          },
        },
      ],
    ],
    errorTitle: /Não foi possível carregar os planos de ação/,
    emptyText: /Nenhum plano de ação encontrado/,
    cta: { name: "Novo plano de ação", href: "/action-plans/new" },
  },
  {
    name: "Incidentes",
    render: () => IncidentsPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/safety/accidents", "listAccidentsAction"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar os incidentes/,
    emptyText: /Nenhum incidente\/acidente encontrado/,
    cta: { name: "Novo Registro", href: "/incidents/new" },
  },
  {
    name: "Gestão de incidentes",
    render: () => IncidentsManagementPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/safety/accidents", "listIncidentsManagementAction"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar os incidentes/,
    emptyText: /Nenhum incidente neste estágio/,
  },
  {
    name: "Ordens de Serviço",
    render: () => ServiceOrdersPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/safety/service-orders", "listServiceOrdersAction"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar as Ordens de Serviço/,
    emptyText: /Nenhuma Ordem de Serviço encontrada/,
    cta: { name: "Nova OS", href: "/service-orders/new" },
  },
  {
    name: "Inspeções de segurança",
    render: () => SafetyInspectionsPage({ searchParams: sp() }),
    target: [
      "@/shared/server/actions/inspections/safety-inspections",
      "listSafetyInspectionsAction",
    ],
    empty: PAGED_EMPTY,
    ok: [
      ["@/shared/server/actions/pgr/companies", "listCompanyOptionsAction", LIST_EMPTY],
    ],
    errorTitle: /Não foi possível carregar as inspeções de segurança/,
    emptyText: /Nenhuma inspeção de segurança registrada/,
  },
  {
    name: "Inspeções de equipamentos",
    render: () => EquipmentInspectionsPage({ searchParams: sp() }),
    target: [
      "@/shared/server/actions/inspections/equipment-inspections",
      "listEquipmentInspectionsAction",
    ],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar as inspeções de equipamentos/,
    emptyText: /Nenhuma inspeção de equipamento/,
  },
  {
    name: "Inspeções veiculares",
    render: () => VehicularInspectionsPage({ searchParams: sp() }),
    target: [
      "@/shared/server/actions/inspections/vehicular-inspections",
      "listVehicularInspectionsAction",
    ],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar as inspeções veiculares/,
    emptyText: /Nenhuma inspeção veicular registrada/,
  },
  {
    name: "Planos de inspeção",
    render: () => InspectionPlansPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/inspections/plans", "listPlansAction"],
    empty: PAGED_EMPTY,
    ok: [
      [
        "@/shared/server/actions/inspections/plans",
        "listPlanCategoriesAction",
        LIST_EMPTY,
      ],
    ],
    errorTitle: /Não foi possível carregar os planos de inspeção/,
    emptyText: /Nenhum plano de inspeção/,
    cta: { name: "Novo Plano", href: "/inspection-plans/new" },
  },
  {
    name: "Veículos",
    render: () => VehiclesPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/inspections/vehicles", "listVehiclesAction"],
    empty: PAGED_EMPTY,
    ok: [
      [
        "@/shared/server/actions/inspections/vehicles",
        "listVehicleCompanyOptionsAction",
        LIST_EMPTY,
      ],
    ],
    errorTitle: /Não foi possível carregar os veículos/,
    emptyText: /Nenhum veículo cadastrado/,
    cta: { name: "Novo Veículo", href: "/vehicles/new" },
  },
  {
    name: "Permissões de trabalho",
    render: () => WorkPermitsPage({ searchParams: sp() }),
    target: [
      "@/shared/server/actions/work-permits/work-permits",
      "listWorkPermitsAction",
    ],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar as permissões de trabalho/,
    emptyText: /Nenhuma permissão de trabalho/,
    cta: { name: "Nova PT", href: "/work-permits/new" },
  },
  {
    name: "Controle de formulários",
    render: () => FormControlsPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/documents/form-controls", "listFormControlsAction"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar os controles de formulário/,
    emptyText: /Nenhum controle de formulário cadastrado/,
    cta: { name: "Novo Controle", href: "/form-controls/new" },
  },
  {
    name: "Campanhas psicossociais",
    render: () => CampaignsPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/psychosocial/campaigns", "listCampaignsAction"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar as campanhas/,
    emptyText: /Nenhuma campanha psicossocial cadastrada/,
    cta: { name: "Nova Campanha", href: "/psychosocial/campaigns/new" },
  },
  {
    name: "Fatores de risco psicossociais",
    render: () => RiskFactorsPage({ searchParams: sp() }),
    target: [
      "@/shared/server/actions/psychosocial/risk-factors",
      "listPsychosocialRiskFactorsAction",
    ],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar os fatores de risco psicossociais/,
    emptyText: /Nenhum fator de risco psicossocial cadastrado/,
    cta: { name: "Novo Fator", href: "/psychosocial/risk-factors/new" },
  },
  {
    name: "Agenda",
    render: () => SchedulePage({ searchParams: sp() }),
    target: ["@/shared/server/actions/platform/scheduling", "listScheduleEventsAction"],
    empty: PAGED_EMPTY,
    errorTitle: /Não foi possível carregar a agenda/,
    emptyText: /Nenhum evento na agenda/,
    cta: { name: "Novo evento", href: "/schedule/new" },
  },
  {
    name: "eSocial",
    render: () => EsocialPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/esocial/events", "listEventsAction"],
    empty: PAGED_EMPTY,
    ok: [["@/shared/server/actions/esocial/events", "listBatchesAction", LIST_EMPTY]],
    errorTitle: /Não foi possível carregar os eventos do eSocial/,
    emptyText: /Nenhum evento eSocial/,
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
