/**
 * F8 · P11 — seletores que ficaram como `<select>` (fora do escopo do Combobox): quando a
 * lista de opções vinda da página falha, o formulário diz que a leitura falhou, em vez de
 * mostrar um seletor vazio como se não houvesse registros (erro ≠ vazio). Fictício.
 */
import { render, screen } from "@testing-library/react";

import NewEpiStockPage from "@/app/(protected)/epi-stock/new/page";
import NewJobRolePage from "@/app/(protected)/job-roles/new/page";
import NewWorkUnitPage from "@/app/(protected)/work-units/new/page";
import { OptionsLoadError } from "@/app/(protected)/_ui/options-load-error";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { listAvailableCatalogOptionsAction } from "@/shared/server/actions/pgr/epi-stock";
import { listGesOptionsAction } from "@/shared/server/actions/pgr/ges";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  listCompanyOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  listGesOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/epi-stock", () => ({
  listAvailableCatalogOptionsAction: jest.fn(),
}));
jest.mock("@/app/(protected)/_components/onboarding-tip", () => ({
  OnboardingTip: () => null,
}));
jest.mock("@/app/(protected)/work-units/_components/work-unit-form", () => ({
  WorkUnitForm: () => <form aria-label="Formulário da unidade" />,
}));
jest.mock("@/app/(protected)/job-roles/_components/job-role-form", () => ({
  JobRoleForm: () => <form aria-label="Formulário da função" />,
}));
jest.mock("@/app/(protected)/epi-stock/_components/epi-stock-form", () => ({
  EpiStockForm: () => <form aria-label="Formulário do estoque" />,
}));

const ok = { ok: true, data: [] } as const;
const failed = { ok: false, error: { code: "INTERNAL", message: "x" } } as const;
const sp = (value: Record<string, string> = {}) => Promise.resolve(value);

describe("OptionsLoadError", () => {
  it("nada quando todas as listas carregaram", () => {
    const { container } = render(<OptionsLoadError results={[["as empresas", ok]]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("diz quais listas falharam, sem afirmar que não há registros", () => {
    render(
      <OptionsLoadError
        results={[
          ["as empresas", failed],
          ["os GES", ok],
          ["os funcionários", failed],
        ]}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "Não foi possível carregar as empresas e os funcionários dos seletores deste formulário.",
    );
    expect(alert).toHaveTextContent("Isso não significa que não haja registros.");
  });
});

describe("páginas com seletor vindo do servidor: erro ≠ vazio", () => {
  beforeEach(() => jest.clearAllMocks());

  it("nova unidade de obra: empresas que não carregaram aparecem como erro", async () => {
    jest.mocked(listCompanyOptionsAction).mockResolvedValue(failed as never);
    render(await NewWorkUnitPage({ searchParams: sp() }));
    expect(screen.getByRole("alert")).toHaveTextContent("as empresas dos seletores");
    expect(
      screen.getByRole("form", { name: "Formulário da unidade" }),
    ).toBeInTheDocument();
  });

  it("nova função: diz qual das duas listas falhou", async () => {
    jest.mocked(listCompanyOptionsAction).mockResolvedValue(ok as never);
    jest.mocked(listGesOptionsAction).mockResolvedValue(failed as never);
    render(await NewJobRolePage({ searchParams: sp() }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar os GES dos seletores",
    );
  });

  it("com as listas carregadas, nenhum aviso", async () => {
    jest.mocked(listCompanyOptionsAction).mockResolvedValue(ok as never);
    jest.mocked(listGesOptionsAction).mockResolvedValue(ok as never);
    render(await NewJobRolePage({ searchParams: sp() }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("estoque de EPI: falha no catálogo não vira 'todos já têm estoque'", async () => {
    jest.mocked(listAvailableCatalogOptionsAction).mockResolvedValue(failed as never);
    render(await NewEpiStockPage());
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar os itens do catálogo",
    );
    expect(screen.queryByText(/já têm estoque/)).toBeNull();
  });
});
