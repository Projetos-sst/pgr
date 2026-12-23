import { fireEvent, render, screen } from "@testing-library/react";

import {
  PgrConsolidatedTab,
  RISK_GRID_COLUMNS,
} from "@/app/(protected)/pgr/[id]/_components/pgr-consolidated-tab";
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

const LONG_SOURCE =
  "Betoneira estacionária com motor elétrico antigo e correia sem enclausuramento no galpão de pré-moldados";

const RISK: ConsolidatedRisk = {
  id: "r1",
  agentType: "physical",
  description: "Ruído de betoneira",
  hazard: "RUÍDO",
  sources: LONG_SOURCE,
  propagation: null,
  exposureTime: null,
  possibleInjuries: null,
  noxiousAgentCode: null,
  measurementUnit: "mg_m3",
  concentrationIntensity: "0.5",
  riskLevel: 6,
  result: "tolerable",
  assessment: null,
  measures: [],
  planCoverage: "not_assessed",
  epis: [],
};

const CONSOLIDATED: PgrConsolidated = {
  pgr: {
    id: "p1",
    companyName: "Empresa Fictícia",
    workUnitName: null,
    responsible: null,
    registrationType: "not_applicable",
    registrationNumber: null,
    issuedAt: null,
    validUntil: null,
  },
  ges: [{ id: "g1", name: "GES Fictício", risks: [RISK] }],
};

function renderTab() {
  return render(<PgrConsolidatedTab consolidated={CONSOLIDATED} readOnly={false} />);
}

describe("tabela do inventário (consolidado)", () => {
  it("define as trilhas com minmax(0,…) e a última coluna fixa", () => {
    expect(RISK_GRID_COLUMNS).toMatch(/^@4xl:grid-cols-\[/);
    const tracks = RISK_GRID_COLUMNS.replace(/^@4xl:grid-cols-\[|\]$/g, "").split("_");
    expect(tracks).toHaveLength(8);
    expect(tracks.slice(0, 7).every((t) => /^minmax\(0,[\d.]+fr\)$/.test(t))).toBe(true);
    expect(tracks[7]).toBe("5.5rem");
  });

  it("cabeçalho e linha usam a mesma classe de colunas", () => {
    const { container } = renderTab();
    const header = container.querySelector(".uppercase.\\@4xl\\:grid");
    const row = container.querySelector(".grid.cursor-pointer");
    expect(header).not.toBeNull();
    expect(row).not.toBeNull();
    expect(header?.classList.contains(RISK_GRID_COLUMNS)).toBe(true);
    expect(row?.classList.contains(RISK_GRID_COLUMNS)).toBe(true);
  });

  it("a seção do GES é um container e o cabeçalho só aparece a partir de @4xl", () => {
    const { container } = renderTab();
    expect(container.querySelector("section.\\@container")).not.toBeNull();
    const header = container.querySelector(".uppercase.\\@4xl\\:grid");
    expect(header?.classList.contains("hidden")).toBe(true);
  });

  it("a fonte longa tem o texto completo no title", () => {
    renderTab();
    const source = screen.getByTitle(LONG_SOURCE);
    expect(source).toHaveTextContent(LONG_SOURCE);
    expect(source).toHaveClass("@4xl:line-clamp-2");
    expect(source).not.toHaveClass("truncate");
  });

  it("cada dado do cartão tem rótulo e o botão Detalhes está presente", () => {
    renderTab();
    for (const label of [
      "Tipo",
      "Agente / Fator",
      "Fonte",
      "Severidade",
      "Probabilidade",
      "Nível",
      "Plano",
    ]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    const button = screen.getByRole("button", {
      name: "Ver detalhes do risco: Ruído de betoneira",
    });
    expect(button).toHaveTextContent("Detalhes");
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("mostra a concentração com vírgula no painel de detalhe", () => {
    renderTab();
    fireEvent.click(
      screen.getByRole("button", { name: "Ver detalhes do risco: Ruído de betoneira" }),
    );
    expect(screen.getByText("0,5")).toBeInTheDocument();
  });

  it("palavra longa sem espaço no detalhe quebra dentro do painel em vez de vazar em 390px", () => {
    renderTab();
    fireEvent.click(
      screen.getByRole("button", { name: "Ver detalhes do risco: Ruído de betoneira" }),
    );
    const value = screen.getByText("RUÍDO", { selector: "dd" });
    expect(value).toHaveClass("wrap-anywhere");
    expect(value.parentElement).toHaveClass("min-w-0");
  });

  it("o botão geral diz Recolher quando todas as linhas foram abertas uma a uma", () => {
    renderTab();
    expect(
      screen.getByRole("button", { name: /Expandir todos os detalhes/ }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Ver detalhes do risco: Ruído de betoneira" }),
    );
    expect(
      screen.getByRole("button", { name: /Recolher todos os detalhes/ }),
    ).toBeInTheDocument();
  });

  it("o rodapé não tem o falso link de visão consolidada", () => {
    renderTab();
    expect(screen.queryByText(/Visão Consolidada de Riscos/)).toBeNull();
  });

  it("no cartão estreito fonte, severidade e probabilidade ficam só no detalhe", () => {
    const { container } = renderTab();
    const hidden = container.querySelectorAll(".cursor-pointer > .hidden");
    expect(hidden).toHaveLength(3);
    fireEvent.click(
      screen.getByRole("button", { name: "Ver detalhes do risco: Ruído de betoneira" }),
    );
    expect(screen.getAllByText("Fontes geradoras").length).toBeGreaterThan(0);
  });
});
