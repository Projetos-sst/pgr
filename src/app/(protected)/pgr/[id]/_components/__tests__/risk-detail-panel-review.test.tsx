jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("../../../../risks/_components/delete-risk", () => ({
  DeleteRisk: () => null,
}));
jest.mock(
  "../../../../risks/[id]/control-measures/_components/delete-control-measure",
  () => ({ DeleteControlMeasure: () => null }),
);

import { render, screen } from "@testing-library/react";

import type {
  ConsolidatedAssessment,
  ConsolidatedMeasure,
  ConsolidatedRisk,
} from "@/shared/domains/pgr/pgr-consolidated";

import { RiskDetailPanel } from "../risk-detail-panel";

const ASSESSMENT: ConsolidatedAssessment = {
  criterion: "qualitative",
  probability: 2,
  severity: 2,
  riskLevel: 4,
  uncertaintyDegree: 0,
  toleranceLimit: null,
  result: "tolerable",
  assessedAt: "2026-03-10",
  evaluationMethod: null,
  measuredValue: null,
  measuredUnit: null,
  toleranceLimitValue: null,
  nr09Conclusion: null,
};

function riskWith(assessment: ConsolidatedAssessment): ConsolidatedRisk {
  return {
    id: "r0000000-0000-4000-8000-000000000001",
    agentType: "accident",
    description: "Queda no mesmo nível",
    hazard: null,
    sources: null,
    propagation: null,
    exposureTime: null,
    possibleInjuries: null,
    noxiousAgentCode: null,
    measurementUnit: null,
    concentrationIntensity: null,
    riskLevel: assessment.riskLevel,
    result: assessment.result,
    assessment,
    measures: [],
    planCoverage: "covered",
    epis: [],
  };
}

describe("RiskDetailPanel — revisão do risco tolerável", () => {
  it("na edição mostra a data de revisão uma vez só, na orientação do plano", () => {
    render(
      <RiskDetailPanel
        risk={{ ...riskWith(ASSESSMENT), planCoverage: "no_measure" }}
        pgrId="p1"
        readOnly={false}
      />,
    );
    expect(
      screen.getByText("Não exige controle novo. Revise o risco até 06/09/2026."),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/06\/09\/2026/)).toHaveLength(1);
  });

  it("somente leitura mostra a data de revisão contada da avaliação", () => {
    render(<RiskDetailPanel risk={riskWith(ASSESSMENT)} pgrId="p1" readOnly />);
    expect(
      screen.getByText(
        "Revisar o risco até 06/09/2026 (180 dias da avaliação, sem ação obrigatória).",
      ),
    ).toBeInTheDocument();
  });

  it("risco moderado não ganha data de revisão", () => {
    render(
      <RiskDetailPanel
        risk={riskWith({ ...ASSESSMENT, result: "moderate", riskLevel: 9 })}
        pgrId="p1"
        readOnly={false}
      />,
    );
    expect(screen.queryByText(/Revisar o risco até/)).toBeNull();
  });
});

describe("RiskDetailPanel — providência imediata e prazo da medida", () => {
  it("mostra a providência registrada na avaliação intolerável", () => {
    render(
      <RiskDetailPanel
        risk={riskWith({
          ...ASSESSMENT,
          result: "intolerable",
          riskLevel: 25,
          immediateAction: "activity_stopped",
          immediateActionDescription: "Corte interrompido",
        })}
        pgrId="p1"
        readOnly={false}
      />,
    );
    expect(
      screen.getByText("Providência imediata: Paralisação da atividade"),
    ).toBeInTheDocument();
    expect(screen.getByText(/Corte interrompido/)).toBeInTheDocument();
  });
});

const MEASURE: ConsolidatedMeasure = {
  id: "m1",
  controlLevel: "administrative",
  applicable: true,
  status: null,
  justification: null,
  monitoring: null,
  actionWhat: "Rodízio da equipe",
  actionWhy: null,
  actionHow: null,
  actionTracking: null,
  actionMeasurement: null,
  actionResponsible: null,
  actionDeadline: "2027-03-31",
  actionCost: null,
  state: "planned",
};

describe("RiskDetailPanel — prazo da medida", () => {
  it("mostra o prazo em dd/mm/aaaa (antes saía 2027-03-31)", () => {
    render(
      <RiskDetailPanel
        risk={{ ...riskWith(ASSESSMENT), measures: [MEASURE] }}
        pgrId="p1"
        readOnly={false}
      />,
    );
    expect(screen.getByText("31/03/2027")).toBeInTheDocument();
    expect(screen.queryByText("2027-03-31")).toBeNull();
  });
});
