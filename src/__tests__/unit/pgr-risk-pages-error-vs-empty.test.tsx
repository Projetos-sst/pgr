/**
 * P2-E (auditoria final, 29/12): nas telas de GES, risco e medida, falha de leitura nunca vira
 * vazio. Antes: os riscos conhecidos do GES viravam `[]` (a sugestão por IA deixava duplicar e
 * "Analisar agora" sumia), o selo "Pendente de validação" sumia, o PGR de origem do novo GES era
 * descartado, a classificação da medida virava `null` (sem prazo sugerido) e a dispensa do PGR
 * não oferecia "Tentar novamente". P3: prazo da medida em pt-BR. Tudo fictício.
 */
// Primeiro import: as fábricas de `jest.mock` abaixo usam `mockActionModule`.
import {
  ACTION_FAIL,
  actionMock,
  mockActionModule,
  resetActionMocks,
} from "./_helpers/action-mocks";
import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(async () => ({
    role: "owner",
    plan: "pro",
    userId: "user_a",
    tenantId: "org_a",
  })),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/companies", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/pgr", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/ai-risk-suggestion", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/risk-analysis-queue", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/risks", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/risk-assessments", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/control-measures", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/pgr-exemption", () => mockActionModule());

// Seções que leem sozinhas (fora deste achado): marcadores.
function mockMarker(name: string) {
  return function Marker() {
    return <div>{name}</div>;
  };
}
jest.mock("@/app/(protected)/ges/[id]/_components/ges-edit-dirty", () => ({
  GesEditDirtyProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  GesFormWithDirty: () => <div>formulário do GES</div>,
}));
jest.mock("@/app/(protected)/ges/[id]/_components/manage-functions", () => ({
  ManageFunctions: mockMarker("funções"),
}));
jest.mock("@/app/(protected)/ges/[id]/_components/suggest-risks-section", () => ({
  SuggestRisksSection: ({ pendingAnalysis }: { pendingAnalysis: number }) => (
    <div>sugestão de riscos ({pendingAnalysis} na fila)</div>
  ),
}));
jest.mock("@/app/(protected)/ges/[id]/_components/ges-risks-section", () => ({
  GesRisksSection: mockMarker("riscos do GES"),
}));
jest.mock("@/app/(protected)/ges/[id]/_components/exposed-employees-section", () => ({
  ExposedEmployeesSection: mockMarker("expostos"),
}));
jest.mock("@/app/(protected)/ges/[id]/_components/ges-documents-section", () => ({
  GesDocumentsSection: mockMarker("documentos"),
}));
jest.mock("@/app/(protected)/ges/_components/delete-ges", () => ({
  DeleteGes: mockMarker("excluir"),
}));
jest.mock("@/app/(protected)/ges/_components/exposed-workers-adjustment", () => ({
  ExposedWorkersAdjustment: mockMarker("ajuste de expostos"),
}));
jest.mock("@/app/(protected)/ges/_components/ges-form", () => ({
  GesForm: ({ pgrId }: { pgrId?: string }) => (
    <div>formulário do novo GES {pgrId ?? "sem PGR"}</div>
  ),
}));
jest.mock("@/app/(protected)/risks/_components/delete-risk", () => ({
  DeleteRisk: mockMarker("excluir risco"),
}));
jest.mock(
  "@/app/(protected)/risks/[id]/_components/ergonomic-evaluation-section",
  () => ({
    ErgonomicEvaluationSection: mockMarker("NR-17"),
  }),
);
jest.mock("@/app/(protected)/documents/_components/document-attachments-section", () => ({
  DocumentAttachmentsSection: mockMarker("anexos"),
}));
jest.mock(
  "@/app/(protected)/risks/[id]/control-measures/_components/control-measure-form",
  () => ({
    ControlMeasureForm: ({ suggestedDeadline }: { suggestedDeadline: string | null }) => (
      <div>formulário da medida (prazo {suggestedDeadline ?? "nenhum"})</div>
    ),
  }),
);
jest.mock(
  "@/app/(protected)/risks/[id]/control-measures/_components/suggest-measures-section",
  () => ({ SuggestMeasuresSection: () => null }),
);
jest.mock(
  "@/app/(protected)/risks/[id]/control-measures/_components/delete-control-measure",
  () => ({ DeleteControlMeasure: () => null }),
);

import EditGesPage from "@/app/(protected)/ges/[id]/edit/page";
import NewGesPage from "@/app/(protected)/ges/new/page";
import RiskDetailPage from "@/app/(protected)/risks/[id]/page";
import NewControlMeasurePage from "@/app/(protected)/risks/[id]/control-measures/new/page";
import EditControlMeasurePage from "@/app/(protected)/risks/[id]/control-measures/[measureId]/edit/page";
import ControlMeasuresPage from "@/app/(protected)/risks/[id]/control-measures/page";
import { PgrExemptionSection } from "@/app/(protected)/companies/[id]/pgr-exemption/exemption-section";

const GES = "@/shared/server/actions/pgr/ges";
const COMPANIES = "@/shared/server/actions/pgr/companies";
const PGR = "@/shared/server/actions/pgr/pgr";
const AI = "@/shared/server/actions/pgr/ai-risk-suggestion";
const QUEUE = "@/shared/server/actions/pgr/risk-analysis-queue";
const RISKS = "@/shared/server/actions/pgr/risks";
const ASSESSMENTS = "@/shared/server/actions/pgr/risk-assessments";
const MEASURES = "@/shared/server/actions/pgr/control-measures";

const GES_ID = "11111111-1111-4111-8111-1111111111a1";
const RISK_ID = "11111111-1111-4111-8111-1111111111b1";
const PGR_ID = "11111111-1111-4111-8111-1111111111c1";
const COMPANY_ID = "11111111-1111-4111-8111-1111111111d1";
const MEASURE_ID = "11111111-1111-4111-8111-1111111111e1";

const RISK = {
  id: RISK_ID,
  orgId: "org_a",
  gesId: GES_ID,
  agentType: "physical",
  hazard: null,
  description: "Ruído fictício",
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

const ok = <T,>(data: T) => ({ ok: true as const, data });

beforeEach(() => {
  resetActionMocks();
  actionMock(COMPANIES, "listCompanyOptionsAction").mockResolvedValue(ok([]));
});

describe("GES: riscos conhecidos e fila de análise", () => {
  function mockGes() {
    actionMock(GES, "getGesAction").mockResolvedValue(
      ok({
        ges: { id: GES_ID, name: "GES Fictício", companyId: COMPANY_ID },
        exposed: { effective: 3, computed: 3, informed: null, adjusted: false },
      }),
    );
    actionMock(GES, "listGesJobRolesAction").mockResolvedValue(ok([]));
  }
  const renderEdit = async () =>
    render(
      await EditGesPage({
        params: Promise.resolve({ id: GES_ID }),
        searchParams: Promise.resolve({}),
      }),
    );

  it("falha nos riscos conhecidos: alerta com Tentar novamente; a sugestão não abre", async () => {
    mockGes();
    actionMock(QUEUE, "getGesAnalysisQueueAction").mockResolvedValue(
      ok({ queue: [{}, {}] }),
    );
    await renderEdit();
    expect(
      screen.getByText(/Não foi possível carregar os riscos já cadastrados neste GES/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/sugestão de riscos \(\d+ na fila\)/)).toBeNull();
    expect(
      screen
        .getAllByRole("link", { name: "Tentar novamente" })
        .some((a) => a.getAttribute("href") === `/ges/${GES_ID}/edit`),
    ).toBe(true);
  });

  it("falha na fila: a sugestão abre e um alerta diz que a fila não foi lida", async () => {
    mockGes();
    actionMock(AI, "listGesKnownRisksAction").mockResolvedValue(ok([]));
    await renderEdit();
    expect(screen.getByText("sugestão de riscos (0 na fila)")).toBeInTheDocument();
    expect(
      screen.getByText(/Não foi possível carregar os riscos que aguardam análise/),
    ).toBeInTheDocument();
  });

  it("leituras ok: nenhum alerta", async () => {
    mockGes();
    actionMock(AI, "listGesKnownRisksAction").mockResolvedValue(ok([]));
    actionMock(QUEUE, "getGesAnalysisQueueAction").mockResolvedValue(ok({ queue: [{}] }));
    await renderEdit();
    expect(screen.getByText("sugestão de riscos (1 na fila)")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Risco: avaliações", () => {
  it("falha na leitura das avaliações: alerta, nunca some o selo calado", async () => {
    actionMock(RISKS, "getRiskAction").mockResolvedValue(ok(RISK));
    await render(
      await RiskDetailPage({
        params: Promise.resolve({ id: RISK_ID }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar as avaliações deste risco",
    );
    expect(screen.getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}`,
    );
  });
});

describe("Novo GES a partir do PGR", () => {
  it("falha ao ler o PGR de origem: não abre o formulário sem ele", async () => {
    render(await NewGesPage({ searchParams: Promise.resolve({ pgrId: PGR_ID }) }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar o PGR deste GES",
    );
    expect(screen.queryByText(/formulário do novo GES/)).toBeNull();
    expect(screen.getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      `/ges/new?pgrId=${PGR_ID}`,
    );
  });

  it("PGR lido: o formulário abre com ele", async () => {
    actionMock(PGR, "getPgrAction").mockResolvedValue(
      ok({ id: PGR_ID, companyId: COMPANY_ID }),
    );
    render(await NewGesPage({ searchParams: Promise.resolve({ pgrId: PGR_ID }) }));
    expect(screen.getByText(`formulário do novo GES ${PGR_ID}`)).toBeInTheDocument();
  });
});

describe("Medida de controle: avaliação vigente", () => {
  beforeEach(() => {
    actionMock(RISKS, "getRiskAction").mockResolvedValue(ok(RISK));
    actionMock(GES, "getGesAction").mockResolvedValue(
      ok({ ges: { id: GES_ID, companyId: COMPANY_ID } }),
    );
  });

  it("nova medida: falha na avaliação não abre o formulário sem classificação", async () => {
    render(
      await NewControlMeasurePage({
        params: Promise.resolve({ id: RISK_ID }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar a avaliação vigente do risco",
    );
    expect(screen.queryByText(/formulário da medida/)).toBeNull();
    expect(screen.getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures/new`,
    );
  });

  it("nova medida: avaliação lida (moderado) abre com o prazo sugerido", async () => {
    actionMock(ASSESSMENTS, "getCurrentRiskAssessmentAction").mockResolvedValue(
      ok({ riskLevel: 12, result: "moderate" }),
    );
    render(
      await NewControlMeasurePage({
        params: Promise.resolve({ id: RISK_ID }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByText(/formulário da medida \(prazo \d{4}-\d{2}-\d{2}\)/),
    ).toBeTruthy();
  });

  it("edição: falha na avaliação não abre o formulário", async () => {
    actionMock(MEASURES, "getControlMeasureAction").mockResolvedValue(
      ok({ id: MEASURE_ID, controlLevel: "ppe", applicable: true }),
    );
    render(
      await EditControlMeasurePage({
        params: Promise.resolve({ id: RISK_ID, measureId: MEASURE_ID }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar a avaliação vigente do risco",
    );
    expect(screen.queryByText(/formulário da medida/)).toBeNull();
  });

  it("lista: falha na avaliação é alerta (nunca 'Sem avaliação vigente'); prazo em pt-BR", async () => {
    actionMock(MEASURES, "listControlMeasuresAction").mockResolvedValue(
      ok({
        rows: [
          {
            id: MEASURE_ID,
            controlLevel: "ppe",
            applicable: true,
            status: null,
            justification: null,
            monitoring: null,
            actionWhat: "Protetor auricular",
            actionWhy: null,
            actionHow: null,
            actionTracking: null,
            actionMeasurement: null,
            actionResponsible: "Pessoa Fictícia",
            actionDeadline: "2027-03-29",
            actionCost: null,
            deadlineJustification: null,
            deadlineChangedBy: null,
            deadlineChangedAt: null,
            createdAt: new Date("2026-01-01T00:00:00Z"),
          },
        ],
        total: 1,
      }),
    );
    render(
      await ControlMeasuresPage({
        params: Promise.resolve({ id: RISK_ID }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(
      screen.getByText(/Não foi possível carregar a avaliação vigente deste risco/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Sem avaliação vigente")).toBeNull();
    expect(screen.getByText("29/03/2027")).toBeInTheDocument();
    expect(screen.queryByText("2027-03-29")).toBeNull();
  });
});

describe("Dispensa do PGR na empresa", () => {
  it("falha na leitura: alerta com Tentar novamente para o hub", () => {
    render(<PgrExemptionSection companyId={COMPANY_ID} canManage result={ACTION_FAIL} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar a dispensa do PGR",
    );
    expect(screen.getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      `/companies/${COMPANY_ID}#pgr-exemption`,
    );
  });
});
