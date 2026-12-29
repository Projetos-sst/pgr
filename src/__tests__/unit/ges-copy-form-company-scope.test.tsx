/**
 * Cópia de GES (#231): os dois seletores de empresa só oferecem empresas com o serviço PGR,
 * porque o servidor recusa a cópia (403) quando a origem ou o destino não têm o serviço.
 * Sem o filtro, a pessoa preenchia tudo e só então descobria a recusa. Dados fictícios.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { GesCopyForm } from "@/app/(protected)/ges/copy/_components/ges-copy-form";
import { searchCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  searchCompanyOptionsAction: jest.fn(async () => ({
    ok: true,
    data: { items: [], hasMore: false },
  })),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  searchGesOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges-copy", () => ({
  copyGesAction: jest.fn(),
  previewGesCopyAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  searchWorkUnitOptionsAction: jest.fn(),
}));

// O formulário só usa `plural` do modal de revisão; o modal arrasta Server Actions do GES.
jest.mock("@/app/(protected)/ges/[id]/_components/risk-review-modal", () => ({
  plural: (count: number, one: string, many: string) =>
    `${count} ${count === 1 ? one : many}`,
}));

describe("Copiar GES: empresas só com o serviço PGR", () => {
  it.each([
    ["destino", /^Empresa(?! de origem)/],
    ["origem", /^Empresa de origem/],
  ])("seletor de %s busca com module=pgr", async (_label, name) => {
    const user = userEvent.setup();
    render(<GesCopyForm />);
    await user.click(screen.getByRole("combobox", { name }));
    expect(searchCompanyOptionsAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ module: "pgr" }),
    );
  });
});
