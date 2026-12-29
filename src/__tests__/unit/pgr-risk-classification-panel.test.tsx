/**
 * Classificação de risco no editor do PGR (auditoria final, 29/12): o painel e o inventário usam
 * as classes da metodologia do projeto (Trivial, Tolerável, Moderado, Substancial, Intolerável),
 * a mesma classe gravada na avaliação e mostrada na tela do risco. Na homologação, um risco de
 * nível 12 classificado "Moderado" aparecia como "Risco alto". Fictício.
 */
import { render, screen, within } from "@testing-library/react";

import type { Pgr } from "@/shared/domains/pgr/pgr";
import type {
  ConsolidatedRisk,
  PgrConsolidated,
} from "@/shared/domains/pgr/pgr-consolidated";
import type { PgrReadinessReport } from "@/shared/domains/pgr/pgr-readiness";
import {
  countRisksByClassification,
  riskClassificationCardLabel,
} from "@/shared/domains/pgr/risk-classification-summary";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
  usePathname: () => "/pgr/11111111-1111-4111-8111-111111111111",
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("@/shared/server/actions/pgr/pgr", () => ({ publishPgrAction: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  createGesVersionAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  removeGesFromPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-risks", () => ({
  deleteRiskFromPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({
  deleteRiskAction: jest.fn(),
  getRiskDependentsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/control-measures", () => ({
  deleteControlMeasureAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/documents/pdf-batch", () => ({
  enqueuePgrPdfBatchAction: jest.fn(),
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-readiness-panel", () => ({
  PgrReadinessPanel: () => null,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-basic-info-tab", () => ({
  PgrBasicInfoTab: () => null,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-ges-tab", () => ({
  PgrGesTab: () => null,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-revisions-tab", () => ({
  PgrRevisionsTab: () => null,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-signature-panel", () => ({
  PgrSignaturePanel: () => null,
}));

import { PgrEditorTabs } from "@/app/(protected)/pgr/[id]/_components/pgr-editor-tabs";
import { PgrConsolidatedTab } from "@/app/(protected)/pgr/[id]/_components/pgr-consolidated-tab";

const PGR_ID = "11111111-1111-4111-8111-111111111111";

const PGR: Pgr = {
  id: PGR_ID,
  orgId: "org_a",
  companyId: "22222222-2222-4222-8222-222222222222",
  workUnitId: null,
  responsible: null,
  registrationType: "crea",
  registrationNumber: null,
  publishedAt: null,
  createdBy: null,
  createdAt: new Date("2026-11-01T12:00:00Z"),
  updatedAt: new Date("2026-11-01T12:00:00Z"),
  issuedAt: "2026-11-01",
  validUntil: "2027-11-01",
};

const READY: PgrReadinessReport = {
  ready: true,
  issues: [],
  blockingCount: 0,
  warningCount: 0,
  notice: "Conferência fictícia.",
  sourceSha256: "a".repeat(64),
};

function risk(
  id: string,
  riskLevel: number | null,
  result: string | null,
): ConsolidatedRisk {
  return {
    id,
    agentType: "physical",
    description: `Risco fictício ${id}`,
    hazard: "RUÍDO",
    sources: null,
    propagation: null,
    exposureTime: null,
    possibleInjuries: null,
    noxiousAgentCode: null,
    measurementUnit: null,
    concentrationIntensity: null,
    riskLevel,
    result,
    assessment: null,
    measures: [],
    planCoverage: "not_assessed",
    epis: [],
  } as unknown as ConsolidatedRisk;
}

// Faixas padrão do projeto (Fundacentro): 12 é Moderado, 16 é Substancial, 4 é Tolerável.
const RISKS = [
  risk("r1", 12, "moderate"),
  risk("r2", 16, "substantial"),
  risk("r3", 4, "tolerable"),
  risk("r4", 25, "intolerable"),
  risk("r5", 1, "trivial"),
  // Avaliação pendente de validação (o consolidado não a traz): sem classe.
  risk("r6", null, null),
  // Nível alto, mas sem classe gravada: não vira "crítico" por limite fixo.
  risk("r7", 20, null),
];

const CONSOLIDATED = {
  pgr: {
    id: PGR_ID,
    companyName: "Empresa Fictícia",
    workUnitName: null,
    responsible: null,
    registrationType: "not_applicable",
    registrationNumber: null,
    issuedAt: null,
    validUntil: null,
  },
  ges: [{ id: "g1", name: "GES Fictício", risks: RISKS }],
} as unknown as PgrConsolidated;

function card(label: string) {
  const el = screen.getByText(label, { selector: "span" });
  return el.parentElement as HTMLElement;
}

describe("contagem por classe (domínio)", () => {
  it("conta pela classe gravada, nunca pelo nível; sem classe é 'sem classificação'", () => {
    expect(
      countRisksByClassification(RISKS.map((r) => r.result as string | null)),
    ).toEqual({
      trivial: 1,
      tolerable: 1,
      moderate: 1,
      substantial: 1,
      intolerable: 1,
      unclassified: 2,
      total: 7,
    });
    expect(countRisksByClassification(["alto", undefined])).toMatchObject({
      unclassified: 2,
      total: 2,
    });
  });

  it("os rótulos dos cartões são os rótulos oficiais da metodologia", () => {
    expect(riskClassificationCardLabel("moderate")).toBe("Risco moderado");
    expect(riskClassificationCardLabel("substantial")).toBe("Risco substancial");
    expect(riskClassificationCardLabel("intolerable")).toBe("Risco intolerável");
    expect(riskClassificationCardLabel("tolerable")).toBe("Risco tolerável");
    expect(riskClassificationCardLabel("trivial")).toBe("Risco trivial");
  });
});

describe("painel do editor do PGR", () => {
  it("o risco Moderado (nível 12) conta como 'Risco moderado', não como 'Risco alto'", () => {
    render(
      <PgrEditorTabs
        pgrId={PGR_ID}
        pgr={PGR}
        isPublished={false}
        companyName="Empresa Fictícia"
        workUnitName={null}
        gesLinks={[]}
        revisions={[]}
        consolidated={CONSOLIDATED}
        linkedDocuments={[]}
        linkedDocumentsTotal={0}
        technicianDocuments={[]}
        technicianDocumentsTotal={0}
        nr18Checklist={null}
        epiRelation={[]}
        approval={null}
        readiness={READY}
        initialTab="basic"
      />,
    );
    expect(screen.queryByText("Risco alto")).toBeNull();
    expect(screen.queryByText("Risco baixo")).toBeNull();
    expect(screen.queryByText("Risco crítico")).toBeNull();
    expect(within(card("Risco intolerável")).getByText("1")).toBeInTheDocument();
    expect(within(card("Risco substancial")).getByText("1")).toBeInTheDocument();
    expect(within(card("Risco moderado")).getByText("1")).toBeInTheDocument();
    expect(within(card("Risco tolerável")).getByText("1")).toBeInTheDocument();
    expect(within(card("Risco trivial")).getByText("1")).toBeInTheDocument();
    expect(screen.getByText("2 riscos sem classificação")).toBeInTheDocument();
  });
});

describe("inventário do PGR (aba consolidada)", () => {
  it("o selo de cada risco é a classe da metodologia; sem classe, traço", () => {
    render(<PgrConsolidatedTab consolidated={CONSOLIDATED} readOnly={false} />);
    expect(screen.queryByText("Alto")).toBeNull();
    expect(screen.queryByText("Crítico")).toBeNull();
    expect(screen.queryByText("Baixo")).toBeNull();
    const row = (description: string) =>
      screen.getByText(description).closest(".grid") as HTMLElement;
    expect(within(row("Risco fictício r1")).getByText("Moderado")).toBeInTheDocument();
    expect(within(row("Risco fictício r2")).getByText("Substancial")).toBeInTheDocument();
    expect(within(row("Risco fictício r3")).getByText("Tolerável")).toBeInTheDocument();
    expect(within(row("Risco fictício r4")).getByText("Intolerável")).toBeInTheDocument();
    expect(within(row("Risco fictício r5")).getByText("Trivial")).toBeInTheDocument();
    expect(within(row("Risco fictício r7")).queryByText("Intolerável")).toBeNull();
  });
});
