/**
 * F8 · P3 — medidas de controle sem volta longa: a ação "Medidas de controle" na linha
 * da lista de riscos (G-16) e o `returnTo` da nova medida, que leva de volta ao PGR
 * (G-17) só quando é um caminho interno. Fictício.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";

import RisksPage from "@/app/(protected)/risks/page";
import NewControlMeasurePage from "@/app/(protected)/risks/[id]/control-measures/new/page";
import { ControlMeasureForm } from "@/app/(protected)/risks/[id]/control-measures/_components/control-measure-form";
import { coverageFixLink } from "@/app/(protected)/pgr/[id]/_components/risk-actions";
import { createControlMeasureAction } from "@/shared/server/actions/pgr/control-measures";
import { listRisksAction, getRiskAction } from "@/shared/server/actions/pgr/risks";
import type { ConsolidatedRisk } from "@/shared/domains/pgr/pgr-consolidated";

const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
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
// §10: a lista de riscos decide o CTA pelas capacidades efetivas (owner não lê escopo).
jest.mock("@/shared/server/actions/platform/access-scopes", () => ({
  listAccessScopesAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  removeGesFromPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-risks", () => ({
  deleteRiskFromPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({
  listRisksAction: jest.fn(),
  getRiskAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  listCompanyOptionsAction: jest.fn().mockResolvedValue({ ok: true, data: [] }),
}));
jest.mock("@/shared/server/actions/pgr/risk-assessments", () => ({
  getCurrentRiskAssessmentAction: jest.fn().mockResolvedValue({ ok: true, data: null }),
}));
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  listEmployeesAction: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { rows: [], total: 0 } }),
  searchEmployeeOptionsAction: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { items: [], hasMore: false } }),
}));
// Resíduo F7: a página resolve a empresa do risco pelo GES (sugestões de responsável).
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  getGesAction: jest.fn().mockResolvedValue({
    ok: true,
    data: { ges: { companyId: "c1" }, exposedWorkers: 0 },
  }),
}));
jest.mock("@/shared/server/actions/pgr/control-measures", () => ({
  createControlMeasureAction: jest.fn(),
  updateControlMeasureAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-control-measures", () => ({
  fillControlMeasureAction: jest.fn(),
}));
jest.mock("@/app/(protected)/risks/_components/risk-filters", () => ({
  RiskFilters: () => null,
}));
jest.mock("@/app/(protected)/risks/_components/delete-risk", () => ({
  DeleteRisk: () => null,
}));
jest.mock(
  "@/app/(protected)/risks/[id]/control-measures/_components/risk-context",
  () => ({
    RiskContext: () => null,
  }),
);

const RISK_ID = "r0000000-0000-4000-8000-000000000001";
const PGR_ID = "p0000000-0000-4000-8000-000000000001";

beforeEach(() => mockPush.mockReset());

describe("lista de riscos", () => {
  it("cada linha tem a ação 'Medidas de controle' (2 cliques)", async () => {
    (listRisksAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        rows: [
          {
            id: RISK_ID,
            agentType: "physical",
            description: "Ruído da serra",
            exposureTime: null,
            gesName: "GES Fictício",
          },
        ],
        total: 1,
      },
    });
    render(await RisksPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("link", { name: "Medidas de controle" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures`,
    );
  });
});

describe("nova medida — returnTo", () => {
  beforeEach(() => {
    (getRiskAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: RISK_ID, description: "Ruído da serra" },
    });
  });

  async function renderPage(returnTo?: string) {
    render(
      await NewControlMeasurePage({
        params: Promise.resolve({ id: RISK_ID }),
        searchParams: Promise.resolve(returnTo === undefined ? {} : { returnTo }),
      }),
    );
  }

  it("vindo do PGR: cancelar e salvar voltam ao PGR", async () => {
    (createControlMeasureAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: "m1" },
    });
    await renderPage(`/pgr/${PGR_ID}`);
    expect(screen.getByRole("link", { name: "Cancelar" })).toHaveAttribute(
      "href",
      `/pgr/${PGR_ID}`,
    );
    await act(async () => {
      fireEvent.submit(document.querySelector("form")!);
    });
    expect(mockPush).toHaveBeenCalledWith(`/pgr/${PGR_ID}`);
  });

  it.each(["//evil.com", "https://evil.com", "/\\evil", "javascript:alert(1)"])(
    "returnTo %s é ignorado: volta às medidas do risco",
    async (returnTo) => {
      await renderPage(returnTo);
      expect(screen.getByRole("link", { name: "Cancelar" })).toHaveAttribute(
        "href",
        `/risks/${RISK_ID}/control-measures`,
      );
    },
  );
});

describe("formulário de medida sem returnTo", () => {
  it("salvar volta às medidas do risco, como antes", async () => {
    (createControlMeasureAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: "m1" },
    });
    const { container } = render(
      <ControlMeasureForm riskId={RISK_ID} initial={{ applicable: false }} />,
    );
    await act(async () => {
      fireEvent.submit(container.querySelector("form")!);
    });
    expect(mockPush).toHaveBeenCalledWith(`/risks/${RISK_ID}/control-measures`);
  });
});

describe("PGR → nova medida", () => {
  it("'Cadastrar medida' leva o returnTo do PGR", () => {
    const risk = { id: RISK_ID, planCoverage: "no_measure" } as ConsolidatedRisk;
    expect(coverageFixLink(risk, PGR_ID)).toEqual({
      href: `/risks/${RISK_ID}/control-measures/new?returnTo=${encodeURIComponent(`/pgr/${PGR_ID}?tab=consolidated&risk=${RISK_ID}`)}`,
      label: "Cadastrar medida",
      required: true,
    });
  });
});
