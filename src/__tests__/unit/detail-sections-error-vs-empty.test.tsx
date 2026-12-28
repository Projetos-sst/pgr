/**
 * F8 · P10 (§6, "Erro de leitura"): seções de páginas de detalhe fora da Medicina.
 * A falha de leitura de uma seção diz que falhou (SectionLoadError), nunca
 * "nenhum registro"; a leitura vazia continua com a mensagem de vazio.
 */
// Primeiro import: as fábricas de `jest.mock` abaixo usam `mockActionModule`.
import {
  ACTION_FAIL,
  actionMock,
  mockActionModule,
  resetActionMocks,
} from "./_helpers/action-mocks";
import { render, screen } from "@testing-library/react";

import { DocumentAttachmentsSection } from "@/app/(protected)/documents/_components/document-attachments-section";
import { ExposedEmployeesSection } from "@/app/(protected)/ges/[id]/_components/exposed-employees-section";
import EmployeeDetailPage from "@/app/(protected)/employees/[id]/page";
import IncidentDetailPage from "@/app/(protected)/incidents/[id]/page";
import { SectionLoadError } from "@/app/(protected)/_ui/section-load-error";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(async () => ({ role: "owner", plan: "pro" })),
}));
jest.mock("@/shared/server/actions/pgr/employees", () => mockActionModule());
jest.mock("@/shared/server/actions/documents/documents", () => mockActionModule());
jest.mock("@/shared/server/actions/safety/accidents", () => mockActionModule());
jest.mock("@/shared/server/actions/safety/action-plans", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/companies", () => mockActionModule());
// §10: a ficha decide o CTA "Registrar exame" pelas capacidades efetivas.
jest.mock("@/shared/server/actions/platform/access-scopes", () => mockActionModule());

jest.mock("@/shared/server/actions/pgr/ges", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/job-roles", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/epi-deliveries", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/epi-record", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/epi-stock", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/training-records", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/training-catalog", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/job-role-required-trainings", () =>
  mockActionModule(),
);
jest.mock("@/shared/server/actions/platform/company-modules", () => mockActionModule());
jest.mock("@/shared/server/actions/medicine/absences", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/health-exams", () => mockActionModule());
// Seções da Medicina na ficha do funcionário (merge Medicina × F8): sem configuração, falham.
jest.mock("@/shared/server/actions/medicine/cat-notices", () => mockActionModule());
jest.mock("@/shared/server/actions/medicine/assignment-changes", () =>
  mockActionModule(),
);
jest.mock("@/shared/server/actions/medicine/immunization", () => mockActionModule());
jest.mock("@/shared/server/actions/retention/retention", () => mockActionModule());

const EMPLOYEES = "@/shared/server/actions/pgr/employees";
const DOCUMENTS = "@/shared/server/actions/documents/documents";
const ACCIDENTS = "@/shared/server/actions/safety/accidents";
const PLANS = "@/shared/server/actions/safety/action-plans";
const PAGED_EMPTY = { ok: true, data: { rows: [], total: 0 } };

beforeEach(() => resetActionMocks());

describe("SectionLoadError", () => {
  it("com a URL, oferece 'Tentar novamente'", () => {
    render(<SectionLoadError what="os anexos" retryHref="/x" />);
    expect(screen.getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      "/x",
    );
  });

  it("sem a URL, pede para recarregar a página", () => {
    render(<SectionLoadError what="os anexos" />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Recarregue a página para tentar novamente.",
    );
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("Funcionários expostos do GES", () => {
  it("falha: alerta, sem 'Nenhum funcionário vinculado'", async () => {
    render(await ExposedEmployeesSection({ gesId: "g1", retryHref: "/ges/g1/edit" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar os funcionários deste GES",
    );
    expect(screen.queryByText(/Nenhum funcionário vinculado/)).toBeNull();
  });

  it("vazio: mensagem de vazio, sem alerta", async () => {
    actionMock(EMPLOYEES, "listEmployeesAction").mockResolvedValue(PAGED_EMPTY);
    render(await ExposedEmployeesSection({ gesId: "g1", retryHref: "/ges/g1/edit" }));
    expect(screen.getByText(/Nenhum funcionário vinculado/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Documentos vinculados (seção reutilizada)", () => {
  const props = {
    relatedEntityType: "ges" as const,
    relatedEntityId: "g1",
    attachHref: "/documents/new",
  };

  it("falha: alerta, sem 'Nenhum documento vinculado'", async () => {
    render(await DocumentAttachmentsSection(props));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar os documentos vinculados",
    );
    expect(screen.queryByText(/Nenhum documento vinculado/)).toBeNull();
  });

  it("vazio: mensagem de vazio, sem alerta", async () => {
    actionMock(DOCUMENTS, "listDocumentsAction").mockResolvedValue(PAGED_EMPTY);
    render(await DocumentAttachmentsSection(props));
    expect(screen.getByText(/Nenhum documento vinculado/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Incidente: planos de ação vinculados", () => {
  const accident = {
    id: "inc-1",
    companyId: "c1",
    employeeId: null,
    occurredAt: "2026-12-01T10:00:00.000Z",
    status: "registered",
    type: "accident",
    category: null,
    severity: "low",
    location: null,
    activityProcedure: null,
    description: "Queda",
    awayFromWork: false,
    workedHours: null,
    hospital: null,
    responsibleArea: null,
    fatalityPotential: null,
    investigationNotes: null,
    environmentalImpact: null,
    materialLoss: null,
    thirdParties: null,
    completionJustification: null,
  };

  async function renderIncident() {
    actionMock(ACCIDENTS, "getAccidentAction").mockResolvedValue({
      ok: true,
      data: accident,
    });
    render(await IncidentDetailPage({ params: Promise.resolve({ id: "inc-1" }) }));
  }

  it("falha: alerta e sem a contagem '(0)'", async () => {
    await renderIncident();
    expect(
      screen
        .getAllByRole("alert")
        .some((a) => /os planos de ação vinculados/.test(a.textContent ?? "")),
    ).toBe(true);
    expect(screen.queryByText("Nenhum plano vinculado.")).toBeNull();
    expect(screen.queryByText(/Planos de ação vinculados \(0\)/)).toBeNull();
  });

  it("§18: empresa e funcionário pelo id (antes: procurados em listas com teto de 100)", async () => {
    const one = (value: string, label: string) => ({
      ok: true,
      data: { items: [{ value, label }], hasMore: false },
    });
    actionMock(
      "@/shared/server/actions/pgr/companies",
      "searchCompanyOptionsAction",
    ).mockResolvedValue(one("c1", "Empresa Fictícia 101"));
    actionMock(EMPLOYEES, "searchEmployeeOptionsAction").mockResolvedValue(
      one("e1", "Pessoa Fictícia"),
    );
    actionMock(ACCIDENTS, "getAccidentAction").mockResolvedValue({
      ok: true,
      data: { ...accident, employeeId: "e1" },
    });
    render(await IncidentDetailPage({ params: Promise.resolve({ id: "inc-1" }) }));
    expect(screen.getByText("Empresa Fictícia 101")).toBeInTheDocument();
    expect(screen.getByText("Pessoa Fictícia")).toBeInTheDocument();
    expect(
      actionMock("@/shared/server/actions/pgr/companies", "searchCompanyOptionsAction"),
    ).toHaveBeenCalledWith({ id: "c1" });
    expect(actionMock(EMPLOYEES, "searchEmployeeOptionsAction")).toHaveBeenCalledWith({
      id: "e1",
    });
  });

  it("vazio: '(0)' e 'Nenhum plano vinculado.'", async () => {
    actionMock(PLANS, "listActionPlansAction").mockResolvedValue(PAGED_EMPTY);
    await renderIncident();
    expect(screen.getByText("Nenhum plano vinculado.")).toBeInTheDocument();
    expect(screen.getByText(/Planos de ação vinculados \(0\)/)).toBeInTheDocument();
  });
});

describe("Ficha do funcionário: entregas, ficha de EPI, treinamentos e obrigatórios", () => {
  const A = "@/shared/server/actions/";
  const SECTIONS = [
    [
      "pgr/epi-deliveries",
      "listDeliveriesAction",
      PAGED_EMPTY,
      "as entregas de EPI",
      /Nenhuma entrega registrada/,
    ],
    [
      "pgr/training-records",
      "listTrainingRecordsAction",
      PAGED_EMPTY,
      "os treinamentos",
      /Nenhum treinamento registrado/,
    ],
    [
      "pgr/job-role-required-trainings",
      "getEmployeeComplianceAction",
      { ok: true, data: [] },
      "os treinamentos obrigatórios",
      /nenhum treinamento obrigatório se aplica/,
    ],
    ["pgr/epi-record", "getEmployeeEpiRecordAction", PAGED_EMPTY, "a ficha de EPI", null],
  ] as const;

  async function renderEmployee(okSections: readonly (typeof SECTIONS)[number][]) {
    actionMock(EMPLOYEES, "getEmployeeAction").mockResolvedValue({
      ok: true,
      data: {
        id: "emp-1",
        companyId: "c1",
        gesId: null,
        jobRoleId: null,
        fullName: "Maria Teste",
        status: "active",
        cpf: null,
        dismissalDate: null,
      },
    });
    actionMock(
      `${A}pgr/training-catalog`,
      "listTrainingCatalogOptionsAction",
    ).mockResolvedValue({
      ok: true,
      data: [],
    });
    for (const [module, fn, value] of okSections) {
      actionMock(`${A}${module}`, fn).mockResolvedValue(value);
    }
    render(await EmployeeDetailPage({ params: Promise.resolve({ id: "emp-1" }) }));
  }

  it.each(SECTIONS.map((section) => [section[3], section] as const))(
    "falha em %s: alerta da seção, sem o vazio",
    async (_what, section) => {
      await renderEmployee(SECTIONS.filter((other) => other !== section));
      const alerts = screen.getAllByRole("alert").map((a) => a.textContent ?? "");
      expect(
        alerts.some((text) => text.includes(`Não foi possível carregar ${section[3]}`)),
      ).toBe(true);
      if (section[4]) expect(screen.queryByText(section[4])).toBeNull();
    },
  );

  it("tudo vazio: as mensagens de vazio, sem alertas dessas seções", async () => {
    await renderEmployee(SECTIONS);
    for (const section of SECTIONS) {
      if (section[4]) expect(screen.getByText(section[4])).toBeInTheDocument();
      expect(screen.queryByText(new RegExp(`carregar ${section[3]}\\.`))).toBeNull();
    }
  });
});

it("ACTION_FAIL é uma falha do contrato", () => {
  expect(ACTION_FAIL.ok).toBe(false);
});
