/**
 * F8 · P4 (revisão, P2-3) — a CTA da Trilha leva a empresa e o destino a usa: `?companyId=` só
 * vai para páginas que o leem, e elas só pré-selecionam uma empresa da lista da sessão (que já
 * passou pela RLS). Nenhum link com parâmetro ignorado. Dados fictícios.
 */
import { render, screen } from "@testing-library/react";

import NewEmployeePage from "@/app/(protected)/employees/new/page";
import NewEpiCatalogPage from "@/app/(protected)/epi-catalog/new/page";
import NewPgrPage from "@/app/(protected)/pgr/new/page";
import NewRiskPage from "@/app/(protected)/risks/new/page";
import NewSafetyInspectionPage from "@/app/(protected)/safety-inspections/new/page";
import { PgrForm } from "@/app/(protected)/pgr/_components/pgr-form";
import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import type { TrailFacts } from "@/shared/domains/platform/success-trail";
import { pgrTrackDefs } from "@/shared/domains/platform/trail-tracks";
import { listSafetyCompanyOptionsAction } from "@/shared/server/actions/inspections/safety-inspections";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  listCompanyOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/inspections/safety-inspections", () => ({
  listSafetyCompanyOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({ getRiskAction: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/ges", () => ({ getGesAction: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  listWorkUnitsAction: jest.fn().mockResolvedValue({ ok: true, data: { rows: [] } }),
}));
jest.mock("@/shared/server/actions/pgr/pgr", () => ({
  createPgrAction: jest.fn(),
  updatePgrAction: jest.fn(),
  // O formulário consulta os PGRs anteriores da empresa para sugerir o responsável (U-14).
  listPgrAction: jest.fn().mockResolvedValue({ ok: true, data: { rows: [], total: 0 } }),
}));
jest.mock("@/app/(protected)/_components/onboarding-tip", () => ({
  OnboardingTip: () => null,
}));
// Os formulários pesados viram sondas: o que importa aqui é a empresa que a página entrega.
function mockProbe(name: string, pick: (props: Record<string, unknown>) => unknown) {
  return function Probe(props: Record<string, unknown>) {
    return <output aria-label={name}>{String(pick(props) ?? "")}</output>;
  };
}
jest.mock("@/app/(protected)/employees/_components/employee-form", () => ({
  EmployeeForm: mockProbe("employee", (p) => p.initialCompanyId),
}));
jest.mock("@/app/(protected)/risks/_components/risk-form", () => ({
  RiskForm: mockProbe("risk", (p) => (p.initial as { companyId?: string })?.companyId),
}));
jest.mock("@/app/(protected)/epi-catalog/_components/epi-catalog-form", () => ({
  EpiCatalogForm: mockProbe("epi", (p) => p.initialCompanyId),
}));
jest.mock("@/app/(protected)/safety-inspections/_components/header-form", () => ({
  HeaderForm: mockProbe("inspection", (p) => p.initialCompanyId),
}));

const option = (id: string, razaoSocial: string) => ({
  id,
  razaoSocial,
  zipCode: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
});
const A = option("a1111111-1111-4111-8111-111111111111", "Alfa Fictícia Ltda");
const OUTSIDE = "c3333333-3333-4333-8333-333333333333";
const PGR_A = "a1111111-1111-4111-8111-0000000000f1";

beforeEach(() => {
  (requireOfficeStaffPage as jest.Mock).mockResolvedValue({
    role: "owner",
    tenantId: "org_a",
  });
  (listCompanyOptionsAction as jest.Mock).mockResolvedValue({ ok: true, data: [A] });
  (listSafetyCompanyOptionsAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: [{ value: A.id, label: A.razaoSocial }],
  });
});

const sp = (companyId?: string) => ({
  searchParams: Promise.resolve({ onboarding: "1", ...(companyId ? { companyId } : {}) }),
});

describe("destinos pré-selecionam a empresa só da lista da sessão", () => {
  it.each([
    ["employee", NewEmployeePage],
    ["risk", NewRiskPage],
    ["epi", NewEpiCatalogPage],
    ["inspection", NewSafetyInspectionPage],
  ] as const)(
    "%s: empresa da lista → pré-selecionada; de fora → ignorada",
    async (name, Page) => {
      const { unmount } = render(await Page(sp(A.id)));
      expect(screen.getByRole("status", { name })).toHaveTextContent(A.id);
      unmount();
      render(await Page(sp(OUTSIDE)));
      expect(screen.getByRole("status", { name })).toHaveTextContent("");
    },
  );

  it("Novo PGR: a empresa da lista já vem escolhida no seletor; a de fora não", async () => {
    const { unmount } = render(await NewPgrPage(sp(A.id)));
    expect(screen.getByRole("combobox", { name: /^Empresa/ })).toHaveValue(A.id);
    unmount();
    render(await NewPgrPage(sp(OUTSIDE)));
    expect(screen.getByRole("combobox", { name: /^Empresa/ })).toHaveValue("");
  });

  it("PgrForm aceita a empresa inicial", () => {
    render(<PgrForm companies={[A]} initialCompanyId={A.id} />);
    expect(screen.getByRole("combobox", { name: /^Empresa/ })).toHaveValue(A.id);
  });
});

describe("CTAs da Trilha: `companyId` só onde o destino o lê", () => {
  // Páginas que leem `?companyId=` (e só pré-selecionam empresa visível na sessão).
  const READS_COMPANY = new Set([
    "/work-units/new",
    "/ges/new",
    "/ges",
    "/employees/new",
    "/employees",
    "/risks/new",
    "/risks",
    "/pgr/new",
    "/epi-catalog/new",
    "/safety-inspections/new",
  ]);
  // Páginas que leem `?onboarding=1` (dica da Trilha / volta à Trilha).
  const READS_ONBOARDING = new Set([
    "/companies/x/services",
    "/work-units/new",
    "/ges/new",
    "/employees/new",
    "/risks/new",
    "/pgr/new",
    "/epi-catalog/new",
    "/service-orders/new",
  ]);
  const facts = (refs: TrailFacts["refs"]): TrailFacts => ({
    counts: { approvalRequired: 1 },
    failed: [],
    refs,
  });

  it.each([
    ["com PGR de referência", { pgrId: PGR_A }],
    ["sem PGR de referência", {}],
  ])("%s: nenhum parâmetro ignorado", (_label, refs) => {
    const f = facts(refs);
    for (const def of pgrTrackDefs(f)) {
      const url = new URL(def.href("x", f), "http://localhost");
      if (url.searchParams.has("companyId"))
        expect([def.key, READS_COMPANY.has(url.pathname)]).toEqual([def.key, true]);
      if (url.searchParams.has("onboarding"))
        expect([def.key, READS_ONBOARDING.has(url.pathname)]).toEqual([def.key, true]);
    }
  });

  it("as CTAs que criam algo da empresa levam a empresa", () => {
    const f = facts({ pgrId: PGR_A });
    const href = (key: string) =>
      pgrTrackDefs(f)
        .find((d) => d.key === key)!
        .href(A.id, f);
    expect(href("pgr.employees")).toBe(`/employees/new?onboarding=1&companyId=${A.id}`);
    expect(href("pgr.draft")).toBe(`/pgr/new?onboarding=1&companyId=${A.id}`);
    expect(href("safety.epi")).toBe(`/epi-catalog/new?onboarding=1&companyId=${A.id}`);
    // §17: com EPI disponível no catálogo, o passo seguinte é associá-lo a um risco da empresa.
    const withEpi: TrailFacts = { ...f, counts: { ...f.counts, epiItems: 1 } };
    expect(
      pgrTrackDefs(withEpi)
        .find((d) => d.key === "safety.epi")!
        .href(A.id, withEpi),
    ).toBe(`/risks?companyId=${A.id}`);
    expect(href("safety.inspection")).toBe(`/safety-inspections/new?companyId=${A.id}`);
    expect(href("safety.training")).toBe(`/employees?companyId=${A.id}`);
  });
});
