import { render, screen } from "@testing-library/react";

import ControlMeasuresPage from "@/app/(protected)/risks/[id]/control-measures/page";
import { listControlMeasuresAction } from "@/shared/server/actions/pgr/control-measures";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import type { ControlMeasureListItem, Risk } from "@/shared/domains/pgr/control-measure";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  notFound: () => {
    throw new Error("notFound");
  },
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(async () => ({
    userId: "user_a",
    tenantId: "org_a",
    plan: "pro",
    role: "owner",
  })),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({ getRiskAction: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/risk-assessments", () => ({
  getCurrentRiskAssessmentAction: jest.fn().mockResolvedValue({ ok: true, data: null }),
}));
jest.mock("@/shared/server/actions/pgr/control-measures", () => ({
  listControlMeasuresAction: jest.fn(),
  deleteControlMeasureAction: jest.fn(),
}));
jest.mock(
  "@/app/(protected)/risks/[id]/control-measures/_components/risk-context",
  () => ({ RiskContext: () => null }),
);
jest.mock(
  "@/app/(protected)/risks/[id]/control-measures/_components/suggest-measures-section",
  () => ({ SuggestMeasuresSection: () => null }),
);
jest.mock(
  "@/app/(protected)/risks/[id]/control-measures/_components/delete-control-measure",
  () => ({ DeleteControlMeasure: () => null }),
);

const RISK_ID = "r0000000-0000-4000-8000-000000000001";

const RISK: Risk = {
  id: RISK_ID,
  orgId: "org_a",
  gesId: "g0000000-0000-4000-8000-000000000001",
  agentType: "physical",
  hazard: null,
  description: "Ruído da serra",
  sources: null,
  propagation: null,
  exposureTime: null,
  possibleInjuries: null,
  noxiousAgentCode: null,
  measurementUnit: null,
  concentrationIntensity: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  deletedAt: null,
  deletedBy: null,
};

function row(overrides: Partial<ControlMeasureListItem>): ControlMeasureListItem {
  return {
    id: "m1",
    controlLevel: "collective_protection",
    applicable: true,
    status: null,
    justification: null,
    monitoring: null,
    actionWhat: null,
    actionHow: null,
    actionTracking: null,
    actionMeasurement: null,
    actionWhy: null,
    actionResponsible: null,
    actionDeadline: null,
    actionCost: null,
    deadlineJustification: null,
    deadlineChangedBy: null,
    deadlineChangedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function mockList(rows: ControlMeasureListItem[], total: number) {
  jest.mocked(getRiskAction).mockResolvedValue({ ok: true, data: RISK });
  jest.mocked(listControlMeasuresAction).mockResolvedValue({
    ok: true,
    data: { rows, total },
  });
}

async function renderPage(searchParams: { page?: string } = {}) {
  render(
    await ControlMeasuresPage({
      params: Promise.resolve({ id: RISK_ID }),
      searchParams: Promise.resolve(searchParams),
    }),
  );
}

describe("lista de medidas de controle do risco", () => {
  beforeEach(() => jest.clearAllMocks());

  it("mostra a ação (o quê) e a justificativa da medida não aplicável", async () => {
    mockList(
      [
        row({ id: "m1", actionWhat: "Enclausurar a fonte" }),
        row({ id: "m2", actionWhat: "Barreira acústica" }),
        row({ id: "m3", applicable: false, justification: "Sem espaço físico" }),
      ],
      3,
    );
    await renderPage();

    expect(
      screen.getByRole("columnheader", { name: "Ação (o quê)" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Enclausurar a fonte")).toBeInTheDocument();
    expect(screen.getByText("Barreira acústica")).toBeInTheDocument();
    expect(screen.getByText("Não aplicável: Sem espaço físico")).toBeInTheDocument();
    expect(
      screen.getAllByText("III — Controles de Engenharia (Proteção Coletiva)"),
    ).toHaveLength(3);
  });

  it("pagina com ?page= e repassa a página à consulta", async () => {
    mockList([row({ id: "m21", actionWhat: "Medida da página 2" })], 45);
    await renderPage({ page: "2" });

    expect(listControlMeasuresAction).toHaveBeenCalledWith(RISK_ID, { page: 2 });
    expect(screen.getByLabelText("Página anterior")).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures?page=1`,
    );
    expect(screen.getByText("45")).toBeInTheDocument();
  });
});
