/**
 * `HealthExamForm` vindo da ficha (PLAN §3.3): `defaultEmployeeId` pré-seleciona
 * o funcionário e `returnTo` (montado no servidor) vira o destino do Cancelar e
 * do pós-salvar. Sem `returnTo`, volta para `/health-exams`. Dados fictícios.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { HealthExamForm } from "@/app/(protected)/health-exams/_components/health-exam-form";
import { createHealthExamAction } from "@/shared/server/actions/pgr/health-exams";
import { searchEmployeeOptionsAction } from "@/shared/server/actions/pgr/employees";

const mockPush = jest.fn();
const mockRefresh = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));
jest.mock("@/shared/server/actions/pgr/health-exams", () => ({
  createHealthExamAction: jest.fn(),
  updateHealthExamAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  searchEmployeeOptionsAction: jest.fn(),
}));

const EMPLOYEES = [
  { id: "a1111111-1111-4111-8111-111111111111", fullName: "Beltrana Fictícia" },
  { id: "a2222222-2222-4222-8222-222222222222", fullName: "Cicrano Ficcional" },
];
const TARGET = EMPLOYEES[1];

beforeEach(() => {
  jest.clearAllMocks();
  window.scrollTo = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
  // Busca fictícia: por id resolve o rótulo; por texto filtra pelo nome.
  jest.mocked(searchEmployeeOptionsAction).mockImplementation(async (input = {}) => ({
    ok: true,
    data: {
      items: EMPLOYEES.filter((e) => !input.id || e.id === input.id)
        .filter((e) => !input.q || e.fullName.includes(input.q))
        .map((e) => ({ value: e.id, label: e.fullName })),
      hasMore: false,
    },
  }));
});

/** O valor enviado: o `<input type="hidden">` do Combobox, com o mesmo `name`. */
function employeeValue(): string {
  return (document.querySelector('input[name="employeeId"]') as HTMLInputElement).value;
}
function employeeField(): HTMLInputElement {
  return screen.getByRole("combobox", { name: /Funcionário/ }) as HTMLInputElement;
}

describe("HealthExamForm — pré-seleção e retorno", () => {
  it("com defaultEmployeeId o campo vem pré-selecionado, com o nome", async () => {
    render(
      <HealthExamForm
        doctors={[]}
        defaultEmployeeId={TARGET.id}
        defaultEmployeeLabel={TARGET.fullName}
      />,
    );
    expect(employeeValue()).toBe(TARGET.id);
    expect(employeeField().value).toBe(TARGET.fullName);
  });

  it("sem rótulo conhecido, o nome do pré-selecionado vem da busca por id", async () => {
    render(<HealthExamForm doctors={[]} defaultEmployeeId={TARGET.id} />);
    await waitFor(() => expect(employeeField().value).toBe(TARGET.fullName));
    expect(searchEmployeeOptionsAction).toHaveBeenCalledWith(
      expect.objectContaining({ id: TARGET.id, module: "medicine" }),
    );
  });

  it("sem defaultEmployeeId o campo vem vazio", () => {
    render(<HealthExamForm doctors={[]} />);
    expect(employeeValue()).toBe("");
  });

  it("§18: a busca vai ao servidor, só em empresas com Medicina, e escolher envia o id", async () => {
    const user = userEvent.setup();
    render(<HealthExamForm doctors={[]} />);
    await user.type(employeeField(), "Cicr");
    await waitFor(() =>
      expect(searchEmployeeOptionsAction).toHaveBeenLastCalledWith({
        q: "Cicr",
        module: "medicine",
      }),
    );
    await user.click(await screen.findByRole("option", { name: /Cicrano Ficcional/ }));
    expect(employeeValue()).toBe(TARGET.id);
  });

  it("com returnTo o Cancelar aponta para ele", () => {
    render(
      <HealthExamForm
        doctors={[]}
        defaultEmployeeId={TARGET.id}
        returnTo={`/employees/${TARGET.id}`}
      />,
    );
    expect(screen.getByRole("link", { name: "Cancelar" })).toHaveAttribute(
      "href",
      `/employees/${TARGET.id}`,
    );
  });

  it("sem returnTo o Cancelar volta para /health-exams", () => {
    render(<HealthExamForm doctors={[]} />);
    expect(screen.getByRole("link", { name: "Cancelar" })).toHaveAttribute(
      "href",
      "/health-exams",
    );
  });

  it("ao salvar com sucesso envia o funcionário pré-selecionado e navega para returnTo", async () => {
    jest
      .mocked(createHealthExamAction)
      .mockResolvedValue({ ok: true, data: { id: "x" } } as never);
    render(
      <HealthExamForm
        doctors={[]}
        defaultEmployeeId={TARGET.id}
        defaultEmployeeLabel={TARGET.fullName}
        returnTo={`/employees/${TARGET.id}`}
      />,
    );
    fireEvent.submit(employeeField().closest("form")!);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`/employees/${TARGET.id}`));
    expect(createHealthExamAction).toHaveBeenCalledWith(
      expect.objectContaining({ employeeId: TARGET.id }),
    );
  });
});
