import { act, render, screen } from "@testing-library/react";

import { GesForm } from "@/app/(protected)/ges/_components/ges-form";
import type { Ges } from "@/shared/domains/pgr/ges";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  createGesAction: jest.fn(),
  updateGesAction: jest.fn(),
  searchGesOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  searchWorkUnitOptionsAction: jest.fn(async () => ({ ok: true, data: { items: [] } })),
}));

const COMPANY_ID = "c0000000-0000-4000-8000-000000000001";
const COMPANY = {
  id: COMPANY_ID,
  razaoSocial: "Empresa Fictícia Ltda",
  zipCode: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
};

const GES: Ges = {
  id: "g0000000-0000-4000-8000-000000000001",
  orgId: "org_a",
  companyId: COMPANY_ID,
  workUnitId: "w0000000-0000-4000-8000-000000000001",
  name: "GES Fictício",
  processDescription: null,
  constructionType: null,
  ceilingHeight: "2.50",
  floor: null,
  roof: null,
  lighting: null,
  ventilation: null,
  otherCharacteristics: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  deletedAt: null,
  deletedBy: null,
  previousVersionId: null,
  lineageId: null,
  versionNumber: 1,
  exposedWorkersInformed: null,
  exposedWorkersReason: null,
  exposedWorkersInformedBy: null,
  exposedWorkersInformedAt: null,
};

describe("formulário do GES — pé-direito", () => {
  it("mostra o pé-direito salvo como 2.50 com vírgula ao editar", async () => {
    await act(async () => {
      render(<GesForm companies={[COMPANY]} ges={GES} />);
    });
    expect(screen.getByLabelText(/Pé-direito/)).toHaveValue("2,50");
  });
});
