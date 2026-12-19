import { render, screen } from "@testing-library/react";

import ControlMeasuresPage from "@/app/(protected)/risks/[id]/control-measures/page";
import { listControlMeasuresAction } from "@/shared/server/actions/pgr/control-measures";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";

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

function row(overrides: Record<string, unknown>) {
  return {
    id: "m1",
    controlLevel: "collective_protection",
    applicable: true,
    status: null,
    justification: null,
    monitoring: null,
    actionWhat: null,
    actionResponsible: null,
    actionDeadline: null,
    ...overrides,
  };
}

function mockList(rows: unknown[], total: number) {
  (getRiskAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: { id: RISK_ID, description: "Ruído da serra" },
  });
  (listControlMeasuresAction as jest.Mock).mockResolvedValue({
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
