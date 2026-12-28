/**
 * F8 · P3 — continuidade depois de salvar: cada formulário leva ao destino de
 * `_ui/after-save.ts` (as regras puras têm teste próprio). Aqui só a ligação: o id
 * devolvido pela Action, criação × edição, a Trilha e o `returnTo`. Fictício.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { CompanyForm } from "@/app/(protected)/companies/_components/company-form";
import { EmployeeForm } from "@/app/(protected)/employees/_components/employee-form";
import { GesForm } from "@/app/(protected)/ges/_components/ges-form";
import { JobRoleForm } from "@/app/(protected)/job-roles/_components/job-role-form";
import { RiskForm } from "@/app/(protected)/risks/_components/risk-form";
import { ServiceOrderForm } from "@/app/(protected)/service-orders/_components/service-order-form";
import { WorkUnitForm } from "@/app/(protected)/work-units/_components/work-unit-form";
import {
  createCompanyAction,
  updateCompanyAction,
} from "@/shared/server/actions/pgr/companies";
import {
  createEmployeeAction,
  listGesFunctionsAction,
  updateEmployeeAction,
} from "@/shared/server/actions/pgr/employees";
import {
  createGesAction,
  searchGesOptionsAction,
  updateGesAction,
} from "@/shared/server/actions/pgr/ges";
import { createRiskAction, updateRiskAction } from "@/shared/server/actions/pgr/risks";
import {
  createServiceOrderAction,
  updateServiceOrderAction,
} from "@/shared/server/actions/safety/service-orders";
import { createJobRoleAction } from "@/shared/server/actions/pgr/job-roles";
import {
  createWorkUnitAction,
  searchWorkUnitOptionsAction,
} from "@/shared/server/actions/pgr/work-units";

const mockPush = jest.fn();
jest.mock("@/shared/server/actions/medicine/assignment-changes", () => ({
  // F6a: o formulário de funcionário mostra a prévia da troca de lotação (merge Medicina × F8).
  previewAssignmentRiskChangeAction: jest.fn(async () => ({
    ok: false,
    error: { code: "INTERNAL", message: "falha" },
  })),
}));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  createCompanyAction: jest.fn(),
  updateCompanyAction: jest.fn(),
  uploadCompanyLogoAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  createGesAction: jest.fn(),
  updateGesAction: jest.fn(),
  searchGesOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  createEmployeeAction: jest.fn(),
  updateEmployeeAction: jest.fn(),
  listGesFunctionsAction: jest.fn(),
  uploadEmployeePhotoAction: jest.fn(),
  searchEmployeeOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({
  createRiskAction: jest.fn(),
  updateRiskAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-risk-suggestion", () => ({
  fillRisk: jest.fn(),
}));
jest.mock("@/shared/server/actions/safety/service-orders", () => ({
  createServiceOrderAction: jest.fn(),
  updateServiceOrderAction: jest.fn(),
  getSuggestedItemsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/safety/ai-service-order-instructions", () => ({
  suggestServiceOrderInstructions: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/job-roles", () => ({
  createJobRoleAction: jest.fn(),
  updateJobRoleAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  createWorkUnitAction: jest.fn(),
  updateWorkUnitAction: jest.fn(),
  searchWorkUnitOptionsAction: jest.fn(),
}));

const COMPANY = {
  id: "c0000000-0000-4000-8000-000000000001",
  razaoSocial: "Construtora Fictícia Ltda",
  zipCode: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
};
const NEW_ID = "n0000000-0000-4000-8000-000000000001";
const WORK_UNIT = { id: "w0000000-0000-4000-8000-000000000001", name: "Obra Centro" };

beforeEach(() => {
  mockPush.mockReset();
  window.scrollTo = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
  // F8 · P11: GES e unidade de obra vêm da busca do seletor (Combobox).
  (searchGesOptionsAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: { items: [], hasMore: false },
  });
  (listGesFunctionsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
  (searchWorkUnitOptionsAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: { items: [{ value: WORK_UNIT.id, label: WORK_UNIT.name }], hasMore: false },
  });
});

async function submit(container: HTMLElement) {
  await act(async () => {
    fireEvent.submit(container.querySelector("form")!);
  });
}

describe("Empresa", () => {
  it.each([
    // Fora da Trilha, o hub da empresa (F8 · P5); na Trilha, a próxima etapa (Serviços).
    [false, `/companies/${NEW_ID}`],
    [true, `/companies/${NEW_ID}/services?onboarding=1`],
  ])(
    "criada (Trilha: %s): abre o hub ou, na Trilha, os Serviços da empresa nova",
    async (onboarding, href) => {
      (createCompanyAction as jest.Mock).mockResolvedValue({
        ok: true,
        data: { id: NEW_ID },
      });
      const { container } = render(<CompanyForm onboarding={onboarding} />);
      await submit(container);
      expect(mockPush).toHaveBeenCalledWith(href);
    },
  );

  it("editada: volta para a lista, como antes", async () => {
    (updateCompanyAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: NEW_ID },
    });
    const company = { id: NEW_ID, razaoSocial: "Fictícia" } as unknown as Parameters<
      typeof CompanyForm
    >[0]["company"];
    const { container } = render(<CompanyForm company={company} onboarding />);
    await submit(container);
    expect(mockPush).toHaveBeenCalledWith("/companies");
  });
});

describe("GES", () => {
  it("criado: abre as funções do GES novo, mantendo a Trilha", async () => {
    (createGesAction as jest.Mock).mockResolvedValue({ ok: true, data: { id: NEW_ID } });
    const { container } = await act(async () =>
      render(<GesForm companies={[COMPANY]} initialCompanyId={COMPANY.id} onboarding />),
    );
    // A empresa tem unidade (1ª página da busca): o botão não fica bloqueado.
    await waitFor(() => expect(searchWorkUnitOptionsAction).toHaveBeenCalled());
    await submit(container);
    expect(mockPush).toHaveBeenCalledWith(`/ges/${NEW_ID}/edit?onboarding=1#funcoes`);
  });

  it("editado: volta para a lista, como antes", async () => {
    (updateGesAction as jest.Mock).mockResolvedValue({ ok: true, data: { id: NEW_ID } });
    const ges = {
      id: NEW_ID,
      companyId: COMPANY.id,
      workUnitId: WORK_UNIT.id,
      name: "GES Fictício",
    } as unknown as Parameters<typeof GesForm>[0]["ges"];
    const { container } = await act(async () =>
      render(<GesForm companies={[COMPANY]} ges={ges} onboarding />),
    );
    await submit(container);
    expect(mockPush).toHaveBeenCalledWith("/ges");
  });
});

describe("Função", () => {
  it("pedida pelas funções do GES: salvar volta para lá", async () => {
    (createJobRoleAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: NEW_ID },
    });
    const back = `/ges/${NEW_ID}/edit#funcoes`;
    const { container } = render(
      <JobRoleForm
        companies={[COMPANY]}
        gesOptions={[]}
        initialCompanyId={COMPANY.id}
        returnTo={back}
      />,
    );
    expect(screen.getByRole("link", { name: "Cancelar" })).toHaveAttribute("href", back);
    await submit(container);
    expect(mockPush).toHaveBeenCalledWith(back);
  });
});

describe("Unidade de obra", () => {
  it("na Trilha, sem returnTo: segue para o Novo GES da mesma empresa", async () => {
    (createWorkUnitAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: NEW_ID, companyId: COMPANY.id },
    });
    const { container } = render(
      <WorkUnitForm companies={[COMPANY]} initialCompanyId={COMPANY.id} onboarding />,
    );
    await submit(container);
    expect(mockPush).toHaveBeenCalledWith(
      `/ges/new?companyId=${COMPANY.id}&onboarding=1`,
    );
  });

  it("pedida pelo GES: volta para o GES (returnTo)", async () => {
    (createWorkUnitAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: NEW_ID, companyId: COMPANY.id },
    });
    const back = `/ges/new?companyId=${COMPANY.id}`;
    const { container } = render(
      <WorkUnitForm
        companies={[COMPANY]}
        initialCompanyId={COMPANY.id}
        returnTo={back}
      />,
    );
    await submit(container);
    expect(mockPush).toHaveBeenCalledWith(back);
  });
});

describe("Funcionário", () => {
  async function submitAllSteps(container: HTMLElement, action: jest.Mock) {
    // Formulário em etapas: cada envio antes da última só avança.
    for (let i = 0; i < 5 && action.mock.calls.length === 0; i += 1) {
      await submit(container);
    }
  }

  it.each([
    [false, `/employees/${NEW_ID}`],
    [true, "/getting-started"],
  ])(
    "criado (Trilha: %s): ficha do funcionário ou a Trilha",
    async (onboarding, href) => {
      const create = createEmployeeAction as jest.Mock;
      create.mockReset().mockResolvedValue({ ok: true, data: { id: NEW_ID } });
      const { container } = render(
        <EmployeeForm companies={[COMPANY]} onboarding={onboarding} />,
      );
      await submitAllSteps(container, create);
      expect(mockPush).toHaveBeenCalledWith(href);
    },
  );

  it("editado: volta para a ficha, nunca para a Trilha", async () => {
    const update = updateEmployeeAction as jest.Mock;
    update.mockReset().mockResolvedValue({ ok: true, data: { id: NEW_ID } });
    const employee = {
      id: NEW_ID,
      companyId: COMPANY.id,
      fullName: "Fulano Fictício",
      cpf: "",
      status: "active",
    } as unknown as Parameters<typeof EmployeeForm>[0]["employee"];
    const { container } = await act(async () =>
      render(<EmployeeForm companies={[COMPANY]} employee={employee} onboarding />),
    );
    await submitAllSteps(container, update);
    expect(mockPush).toHaveBeenCalledWith(`/employees/${NEW_ID}`);
  });

  it("empresa sem GES: explica e oferece cadastrar o GES (em outra aba)", async () => {
    render(<EmployeeForm companies={[COMPANY]} />);
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: /^Empresa/, hidden: true }), {
        target: { value: COMPANY.id },
      });
    });
    expect(await screen.findByText(/Esta empresa ainda não tem GES/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Cadastrar GES/, hidden: true });
    expect(link).toHaveAttribute("href", `/ges/new?companyId=${COMPANY.id}`);
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("falha ao ler os GES: não afirma que a empresa não tem GES", async () => {
    (searchGesOptionsAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "falhou" },
    });
    render(<EmployeeForm companies={[COMPANY]} />);
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: /^Empresa/, hidden: true }), {
        target: { value: COMPANY.id },
      });
    });
    expect(screen.queryByText(/Esta empresa ainda não tem GES/)).not.toBeInTheDocument();
  });
});

describe("Risco", () => {
  it.each([
    [false, `/risks/${NEW_ID}`],
    [true, "/getting-started"],
  ])("criado (Trilha: %s): detalhe do risco ou a Trilha", async (onboarding, href) => {
    (createRiskAction as jest.Mock).mockResolvedValue({ ok: true, data: { id: NEW_ID } });
    const { container } = render(<RiskForm companies={[]} onboarding={onboarding} />);
    await submit(container);
    expect(mockPush).toHaveBeenCalledWith(href);
  });

  it("editado: volta para o detalhe do risco", async () => {
    (updateRiskAction as jest.Mock).mockResolvedValue({ ok: true, data: { id: NEW_ID } });
    const { container } = render(<RiskForm companies={[]} riskId={NEW_ID} onboarding />);
    await submit(container);
    expect(mockPush).toHaveBeenCalledWith(`/risks/${NEW_ID}`);
  });
});

describe("Ordem de Serviço", () => {
  it.each([
    [false, `/service-orders/${NEW_ID}`],
    [true, "/getting-started"],
  ])("criada (Trilha: %s): detalhe da OS ou a Trilha", async (onboarding, href) => {
    (createServiceOrderAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: NEW_ID },
    });
    const { container } = render(<ServiceOrderForm onboarding={onboarding} />);
    await submit(container);
    expect(mockPush).toHaveBeenCalledWith(href);
  });

  it("editada: volta para o detalhe da OS", async () => {
    (updateServiceOrderAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: NEW_ID },
    });
    const { container } = render(<ServiceOrderForm id={NEW_ID} onboarding />);
    await submit(container);
    expect(mockPush).toHaveBeenCalledWith(`/service-orders/${NEW_ID}`);
  });
});
