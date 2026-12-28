/**
 * F8 · P10 — achados G-24, G-25, G-28, G-33 e G-34 (09-DESENHO, §5).
 * G-32 (Notificações) e G-35 (dashboard) já estavam corrigidos pela P9 e pela P1.
 */
// Primeiro import: as fábricas de `jest.mock` abaixo usam `mockActionModule`.
import { actionMock, mockActionModule, resetActionMocks } from "./_helpers/action-mocks";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import NewEpiCatalogPage from "@/app/(protected)/epi-catalog/new/page";
import NewEquipmentInspectionPage from "@/app/(protected)/equipment-inspections/new/page";
import ProfilePage from "@/app/(protected)/profile/page";
import { CampaignForm } from "@/app/(protected)/psychosocial/campaigns/_components/campaign-form";
import ReportsPage from "@/app/(protected)/reports/page";
import NewVehicularInspectionPage from "@/app/(protected)/vehicular-inspections/new/page";
import { campaignInputSchema } from "@/shared/domains/psychosocial/campaigns";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
}));
jest.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: null }) }));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(async () => ({ role: "owner", plan: "pro" })),
}));
jest.mock("@/shared/integrations/pdf/config", () => ({
  isPdfGenerationEnabled: () => false,
}));
jest.mock("@/shared/server/actions/inspections/equipment-inspections", () =>
  mockActionModule(),
);
jest.mock("@/shared/server/actions/inspections/vehicular-inspections", () =>
  mockActionModule(),
);
jest.mock("@/shared/server/actions/pgr/categories", () => mockActionModule());
// §10: as telas de nova inspeção decidem os CTAs pelas capacidades efetivas.
jest.mock("@/shared/server/actions/platform/access-scopes", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/companies", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/epi-catalog", () => mockActionModule());
jest.mock("@/shared/server/actions/platform/profile", () => mockActionModule());
jest.mock("@/shared/server/actions/psychosocial/campaigns", () => mockActionModule());

const EQUIPMENT = "@/shared/server/actions/inspections/equipment-inspections";
const VEHICULAR = "@/shared/server/actions/inspections/vehicular-inspections";
const UUID = "a1111111-1111-4111-8111-111111111111";

beforeEach(() => resetActionMocks());

describe("G-24: nova inspeção de equipamento", () => {
  it("falha de leitura: alerta, nunca 'cadastre um equipamento'", async () => {
    render(await NewEquipmentInspectionPage());
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar os equipamentos e planos",
    );
    expect(screen.queryByText(/Cadastre um/)).toBeNull();
  });

  it("sem equipamento: explica onde ele fica e leva ao catálogo com o tipo Máquina", async () => {
    actionMock(EQUIPMENT, "getEquipmentHeaderOptionsAction").mockResolvedValue({
      ok: true,
      data: { equipment: [], plans: [] },
    });
    render(await NewEquipmentInspectionPage());
    expect(screen.getByText(/ficam no Catálogo de EPI, com o tipo Máquina/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cadastrar equipamento" })).toHaveAttribute(
      "href",
      "/epi-catalog/new?type=machine",
    );
  });

  it("sem plano: leva ao cadastro de plano", async () => {
    actionMock(EQUIPMENT, "getEquipmentHeaderOptionsAction").mockResolvedValue({
      ok: true,
      data: { equipment: [{ value: UUID, label: "Betoneira" }], plans: [] },
    });
    render(await NewEquipmentInspectionPage());
    expect(screen.getByRole("link", { name: "Cadastrar plano" })).toHaveAttribute(
      "href",
      "/inspection-plans/new",
    );
  });

  it("?type=machine abre o catálogo com o tipo Máquina já escolhido", async () => {
    actionMock(
      "@/shared/server/actions/pgr/companies",
      "listCompanyOptionsAction",
    ).mockResolvedValue({
      ok: true,
      data: [],
    });
    actionMock(
      "@/shared/server/actions/pgr/categories",
      "listCategoriesAction",
    ).mockResolvedValue({
      ok: true,
      data: { rows: [], total: 0 },
    });
    render(
      await NewEpiCatalogPage({ searchParams: Promise.resolve({ type: "machine" }) }),
    );
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: /Tipo/ })).toHaveValue("machine"),
    );
  });
});

describe("G-25: nova inspeção veicular", () => {
  it("falha de leitura: alerta, nunca 'cadastre um veículo'", async () => {
    render(await NewVehicularInspectionPage());
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar os veículos e planos",
    );
  });

  it("sem veículo: o motivo e o caminho para cadastrar", async () => {
    actionMock(VEHICULAR, "getVehicularHeaderOptionsAction").mockResolvedValue({
      ok: true,
      data: { vehicles: [], plans: [] },
    });
    render(await NewVehicularInspectionPage());
    expect(screen.getByText(/Cadastre ao menos um veículo/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cadastrar veículo" })).toHaveAttribute(
      "href",
      "/vehicles/new",
    );
  });
});

describe("G-28: campanha psicossocial sem empresa", () => {
  it("o schema diz 'Empresa é obrigatória' (vazio) e 'Identificador inválido' (malformado)", () => {
    const empty = campaignInputSchema.safeParse({
      name: "C",
      companyId: "",
      workUnitId: UUID,
    });
    expect(empty.success).toBe(false);
    expect(empty.error?.issues.map((i) => i.message)).toContain("Empresa é obrigatória");

    const bad = campaignInputSchema.safeParse({
      name: "C",
      companyId: "x",
      workUnitId: UUID,
    });
    expect(bad.error?.issues.map((i) => i.message)).toContain("Identificador inválido");

    const noUnit = campaignInputSchema.safeParse({
      name: "C",
      companyId: UUID,
      workUnitId: "",
    });
    expect(noUnit.error?.issues.map((i) => i.message)).toContain(
      "Obra / Local é obrigatória",
    );
  });

  it("o formulário mostra o erro no campo Empresa", async () => {
    actionMock(
      "@/shared/server/actions/psychosocial/campaigns",
      "createCampaignAction",
    ).mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Dados inválidos.",
        fields: { companyId: "Empresa é obrigatória" },
      },
    });
    const { container } = render(<CampaignForm companies={[]} initialWorkUnits={[]} />);
    await act(async () => {
      fireEvent.submit(container.querySelector("form")!);
    });
    const company = screen.getByRole("combobox", { name: /Empresa/ });
    expect(company).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("link", { name: "Empresa é obrigatória" })).toBeTruthy();
  });
});

describe("G-33: perfil", () => {
  it("falha de leitura: alerta com 'Tentar novamente', não um vazio", async () => {
    render(await ProfilePage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar o perfil",
    );
    expect(screen.getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      "/profile",
    );
  });
});

describe("G-34: relatórios", () => {
  it("sem o serviço de PDF, mensagem neutra, sem o nome da variável", async () => {
    render(await ReportsPage());
    expect(screen.getByText(/geração de PDF está indisponível/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/GOTENBERG/);
  });
});
