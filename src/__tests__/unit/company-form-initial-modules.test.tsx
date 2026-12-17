/**
 * Serviços no cadastro da empresa (reextração da #137): o owner escolhe PGR e/ou Medicina com o
 * motivo; o colaborador vê só o aviso (o servidor recusaria a seleção); a edição não mostra a seção.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { CompanyForm } from "@/app/(protected)/companies/_components/company-form";
import { createCompanyAction } from "@/shared/server/actions/pgr/companies";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  createCompanyAction: jest.fn(),
  updateCompanyAction: jest.fn(),
  uploadCompanyLogoAction: jest.fn(),
}));

const create = jest.mocked(createCompanyAction);

beforeEach(() => {
  create.mockReset().mockResolvedValue({
    ok: true,
    data: { id: "11111111-1111-4111-8111-111111111111" },
  } as Awaited<ReturnType<typeof createCompanyAction>>);
});

function fill(container: HTMLElement) {
  fireEvent.change(screen.getByLabelText(/Razão social/), {
    target: { value: "Empresa Fictícia Ltda" },
  });
  const grade = container.querySelector<HTMLSelectElement>('select[name="riskGrade"]')!;
  fireEvent.change(grade, { target: { value: "2" } });
}

describe("CompanyForm — serviços no cadastro", () => {
  it("owner marca os serviços e informa o motivo: a Action recebe initialModules e moduleReason", async () => {
    const { container } = render(<CompanyForm canEnableModules />);
    fill(container);
    fireEvent.click(screen.getByRole("checkbox", { name: /PGR/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Medicina/ }));
    const reason = container.querySelector<HTMLInputElement>(
      'input[name="moduleReason"]',
    )!;
    // Obrigatório como os demais campos do formulário: "*" e `aria-required` (o servidor valida).
    expect(reason.getAttribute("aria-required")).toBe("true");
    fireEvent.change(reason, { target: { value: "Contrato 12/2026" } });
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0]).toMatchObject({
      razaoSocial: "Empresa Fictícia Ltda",
      initialModules: ["pgr", "medicine"],
      moduleReason: "Contrato 12/2026",
    });
  });

  it("owner sem seleção: motivo não é exigido e a Action recebe a lista vazia", async () => {
    const { container } = render(<CompanyForm canEnableModules />);
    fill(container);
    expect(
      container
        .querySelector<HTMLInputElement>('input[name="moduleReason"]')!
        .getAttribute("aria-required"),
    ).toBeNull();
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0]).toMatchObject({
      initialModules: [],
      moduleReason: "",
    });
  });

  it("colaborador vê só o aviso e a Action não recebe campos de serviço", async () => {
    const { container } = render(<CompanyForm />);
    expect(screen.queryByRole("checkbox", { name: /PGR/ })).toBeNull();
    expect(screen.getByText(/administrador habilita os serviços/)).toBeTruthy();
    fill(container);
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0]).not.toHaveProperty("initialModules");
    expect(create.mock.calls[0][0]).not.toHaveProperty("moduleReason");
  });

  it("edição não mostra a seção de serviços", () => {
    const company = {
      id: "11111111-1111-4111-8111-111111111111",
      razaoSocial: "Fictícia",
    } as unknown as Parameters<typeof CompanyForm>[0]["company"];
    render(<CompanyForm company={company} canEnableModules />);
    expect(screen.queryByText("Serviços contratados")).toBeNull();
  });
});
