import { fireEvent, render, screen } from "@testing-library/react";

import { PgrConsolidatedTab } from "@/app/(protected)/pgr/[id]/_components/pgr-consolidated-tab";
import { measurementLink } from "@/app/(protected)/pgr/[id]/_components/risk-actions";
import type {
  ConsolidatedRisk,
  PgrConsolidated,
} from "@/shared/domains/pgr/pgr-consolidated";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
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

const PGR_ID = "p1";
const OPEN_NAME = "Ver detalhes do risco: Ruído de betoneira";

const RISK: ConsolidatedRisk = {
  id: "r1",
  agentType: "physical",
  description: "Ruído de betoneira",
  hazard: null,
  sources: null,
  propagation: null,
  exposureTime: null,
  possibleInjuries: null,
  noxiousAgentCode: null,
  measurementUnit: null,
  concentrationIntensity: null,
  riskLevel: 6,
  result: "tolerable",
  assessment: null,
  measures: [],
  planCoverage: "covered",
  epis: [],
};

function consolidated(risk: ConsolidatedRisk): PgrConsolidated {
  return {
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
    ges: [{ id: "g1", name: "GES Fictício", risks: [risk] }],
  };
}

const EXPECTED_HREF =
  "/risks/r1/assessments/new?criterion=quantitative&returnTo=" +
  encodeURIComponent("/pgr/p1?tab=consolidated&risk=r1");

describe("measurementLink", () => {
  it.each(["physical", "chemical", "biological"] as const)(
    "agente %s leva ao lançamento da medição e volta ao inventário",
    (agentType) => {
      expect(measurementLink({ ...RISK, agentType }, PGR_ID, false)).toEqual({
        href: EXPECTED_HREF,
        label: "Lançar medição",
      });
    },
  );

  it.each(["ergonomic", "accident", "psychosocial"] as const)(
    "agente %s não tem o link",
    (agentType) => {
      expect(measurementLink({ ...RISK, agentType }, PGR_ID, false)).toBeNull();
    },
  );

  it("PGR travado não tem o link", () => {
    expect(measurementLink(RISK, PGR_ID, true)).toBeNull();
  });
});

describe("painel do risco — medição NR-09", () => {
  it("mostra 'Sem medição registrada' e o link para risco elegível sem valor medido", () => {
    render(<PgrConsolidatedTab readOnly={false} consolidated={consolidated(RISK)} />);
    fireEvent.click(screen.getByRole("button", { name: OPEN_NAME }));

    expect(screen.getByText("Sem medição registrada")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Lançar medição/ })).toHaveAttribute(
      "href",
      EXPECTED_HREF,
    );
  });

  it("quebra palavra longa no detalhe do risco em vez de empurrar o card no celular", () => {
    const longWord = "Eletricidadesemquebradepalavraparatestarolimitedacoluna";
    render(
      <PgrConsolidatedTab
        readOnly={false}
        consolidated={consolidated({ ...RISK, hazard: longWord })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: OPEN_NAME }));

    expect(screen.getByText(longWord)).toHaveClass("wrap-anywhere");
  });

  it("não mostra o link com o PGR travado, mas continua declarando a ausência", () => {
    render(<PgrConsolidatedTab consolidated={consolidated(RISK)} readOnly />);
    fireEvent.click(screen.getByRole("button", { name: OPEN_NAME }));

    expect(screen.queryByRole("link", { name: /Lançar medição/ })).toBeNull();
    expect(screen.getByText("Sem medição registrada")).toBeInTheDocument();
  });

  it("agente ergonômico não mostra nem o link nem a ausência de medição", () => {
    const ergonomic: ConsolidatedRisk = { ...RISK, agentType: "ergonomic" };
    render(
      <PgrConsolidatedTab readOnly={false} consolidated={consolidated(ergonomic)} />,
    );
    fireEvent.click(screen.getByRole("button", { name: OPEN_NAME }));

    expect(screen.queryByRole("link", { name: /Lançar medição/ })).toBeNull();
    expect(screen.queryByText("Sem medição registrada")).toBeNull();
  });

  it("com valor medido mostra o resultado e não a ausência", () => {
    const measured: ConsolidatedRisk = {
      ...RISK,
      assessment: {
        criterion: "quantitative",
        probability: 3,
        severity: 2,
        riskLevel: 6,
        uncertaintyDegree: 0,
        toleranceLimit: null,
        result: "tolerable",
        assessedAt: "2026-12-01",
        evaluationMethod: null,
        measuredValue: "90",
        measuredUnit: "db_a",
        toleranceLimitValue: "85",
        nr09Conclusion: "above_limit",
      },
    };
    render(<PgrConsolidatedTab readOnly={false} consolidated={consolidated(measured)} />);
    fireEvent.click(screen.getByRole("button", { name: OPEN_NAME }));

    expect(screen.getByText("90 dB(A)")).toBeInTheDocument();
    expect(screen.queryByText("Sem medição registrada")).toBeNull();
    expect(screen.getByRole("link", { name: /Lançar nova medição/ })).toBeInTheDocument();
  });

  it("volta do lançamento com o risco já aberto e rolado até ele", () => {
    const scrollIntoView = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(
      <PgrConsolidatedTab
        readOnly={false}
        consolidated={consolidated(RISK)}
        openRiskId={RISK.id}
      />,
    );
    expect(screen.getByText("Sem medição registrada")).toBeInTheDocument();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  });
});
