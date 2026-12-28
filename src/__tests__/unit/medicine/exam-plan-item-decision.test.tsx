/**
 * NOB-112 (lote 02B): a decisão de um item do plano de exames é retomada sem perda. Ao reabrir o
 * rascunho, o formulário traz a justificativa já registrada pelo médico; alterar só a
 * periodicidade não apaga a justificativa. Dados fictícios.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import ExamPlanPage from "@/app/(protected)/companies/[id]/exam-plan/page";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import {
  decideExamPlanItemAction,
  getExamPlanAction,
  listExamPlansAction,
} from "@/shared/server/actions/medicine/exam-plans";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn().mockResolvedValue({ role: "collaborator" }),
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  getCompanyAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/medicine/clinics", () => ({
  listClinicOptionsAction: jest.fn().mockResolvedValue({
    ok: true,
    data: [
      {
        id: "c2222222-2222-4222-8222-222222222222",
        name: "Clínica Fictícia",
        city: "São Luís",
        state: "MA",
      },
    ],
  }),
}));
jest.mock("@/shared/server/actions/medicine/exam-plans", () => ({
  listExamPlansAction: jest.fn(),
  getExamPlanAction: jest.fn(),
  createExamPlanDraftAction: jest.fn(),
  decideExamPlanItemAction: jest.fn(),
  addExamPlanItemAction: jest.fn(),
  approveExamPlanAction: jest.fn(),
}));

const COMPANY = "c1111111-1111-4111-8111-111111111111";
const PLAN_ID = "p1111111-1111-4111-8111-111111111111";
const ADDED_ID = "i2222222-2222-4222-8222-222222222222";
const SAVED_WHY = "Acrescentado pela exposição fictícia descrita no PGR.";

const PLAN = {
  id: PLAN_ID,
  companyId: COMPANY,
  version: 1,
  status: "draft" as const,
  approvedAt: null,
  approvalNote: null,
  canDecide: true,
  items: [
    {
      id: "i1111111-1111-4111-8111-111111111111",
      procedureCode: "0281",
      otherDescription: null,
      exposureGroup: "Produção",
      jobRole: "",
      origin: "suggested",
      decision: "kept" as const,
      periodicity: "Anual",
      justification: null,
    },
    {
      id: ADDED_ID,
      procedureCode: "1057",
      otherDescription: null,
      exposureGroup: "Produção",
      jobRole: "",
      origin: "added",
      decision: "kept" as const,
      periodicity: "Anual",
      justification: SAVED_WHY,
    },
  ],
  events: [],
  criticalActivities: [],
  criticalActivityHints: [],
  previousCriticalActivities: [],
};

const decide = decideExamPlanItemAction as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  (getCompanyAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: { razaoSocial: "Empresa Fictícia" },
  });
  (listExamPlansAction as jest.Mock).mockResolvedValue({ ok: true, data: [PLAN] });
  (getExamPlanAction as jest.Mock).mockResolvedValue({ ok: true, data: PLAN });
  decide.mockResolvedValue({ ok: true, data: {} });
});

async function itemOf(code: string) {
  render(await ExamPlanPage({ params: Promise.resolve({ id: COMPANY }) }));
  const item = screen
    .getAllByRole("listitem")
    .find((li) => li.textContent?.includes(code));
  if (!item) throw new Error(`item ${code} não renderizado`);
  return item;
}

const field = (item: HTMLElement, name: string) =>
  item.querySelector(`[name="${name}"]`) as HTMLInputElement;

describe("decisão do item do plano de exames: retomada sem perda", () => {
  it("reabrir o rascunho traz a justificativa já registrada no formulário", async () => {
    const item = await itemOf("1057");
    expect(field(item, "justification").value).toBe(SAVED_WHY);
    expect(field(item, "periodicity").value).toBe("Anual");
  });

  it("alterar só a periodicidade envia a justificativa salva, sem apagá-la", async () => {
    const item = await itemOf("1057");
    fireEvent.change(field(item, "periodicity"), {
      target: { value: "Admissional e a cada dois anos" },
    });
    fireEvent.click(within(item).getByRole("button", { name: "Registrar decisão" }));
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
    expect(decide).toHaveBeenCalledWith(PLAN_ID, ADDED_ID, {
      decision: "kept",
      periodicity: "Admissional e a cada dois anos",
      justification: SAVED_WHY,
      examTypes: [],
      periodicityMonths: "",
      clinicId: "",
    });
  });

  it("o rótulo diz quando a justificativa é obrigatória: exame acrescentado ou retirada", async () => {
    const added = await itemOf("1057");
    expect(added).toHaveTextContent(/obrigatória para exame acrescentado/);
  });

  it("item sugerido sem justificativa abre vazio e o médico pode limpá-la de propósito", async () => {
    const suggested = await itemOf("0281");
    expect(field(suggested, "justification").value).toBe("");
    fireEvent.click(within(suggested).getByRole("button", { name: "Registrar decisão" }));
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
    expect(decide.mock.calls[0][2]).toEqual({
      decision: "kept",
      periodicity: "Anual",
      justification: undefined,
      examTypes: [],
      periodicityMonths: "",
      clinicId: "",
    });
  });
});

describe("tipos de exame, meses e clínica do item (questionário do médico, P2)", () => {
  it("abre com os tipos e meses gravados e envia a seleção com a clínica", async () => {
    (getExamPlanAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        ...PLAN,
        items: [
          {
            ...PLAN.items[0],
            examTypes: ["admissional", "periodic", "dismissal"],
            periodicityMonths: 12,
            clinicId: null,
            clinicName: null,
          },
        ],
      },
    });
    const item = await itemOf("0281");
    expect(item).toHaveTextContent("Tipos: Admissional, Periódico, Demissional");
    expect(item).toHaveTextContent("Clínica: a definir");
    expect(within(item).getByRole("checkbox", { name: "Periódico" })).toBeChecked();
    expect(
      within(item).getByRole("checkbox", { name: "Retorno ao Trabalho" }),
    ).not.toBeChecked();
    expect(
      within(item).getByRole("checkbox", { name: "Mudança de riscos ocupacionais" }),
    ).not.toBeChecked();
    expect(field(item, "periodicityMonths").value).toBe("12");
    fireEvent.click(within(item).getByRole("checkbox", { name: "Retorno ao Trabalho" }));
    fireEvent.change(field(item, "periodicityMonths"), { target: { value: "6" } });
    fireEvent.change(field(item, "clinicId"), {
      target: { value: "c2222222-2222-4222-8222-222222222222" },
    });
    fireEvent.click(within(item).getByRole("button", { name: "Registrar decisão" }));
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
    expect(decide.mock.calls[0][2]).toMatchObject({
      examTypes: ["admissional", "periodic", "return_to_work", "dismissal"],
      periodicityMonths: "6",
      clinicId: "c2222222-2222-4222-8222-222222222222",
    });
  });

  it("clínica gravada e depois inativada continua escolhida (não vira 'a definir' no envio)", async () => {
    const OLD = "c3333333-3333-4333-8333-333333333333";
    (getExamPlanAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        ...PLAN,
        items: [
          {
            ...PLAN.items[0],
            examTypes: ["admissional"],
            periodicityMonths: null,
            clinicId: OLD,
            clinicName: "Clínica Antiga",
          },
        ],
      },
    });
    const item = await itemOf("0281");
    const select = field(item, "clinicId") as unknown as HTMLSelectElement;
    expect(select.value).toBe(OLD);
    expect(
      within(item).getByRole("option", { name: "Clínica Antiga (inativa)" }),
    ).toBeTruthy();
    fireEvent.click(within(item).getByRole("button", { name: "Registrar decisão" }));
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
    expect(decide.mock.calls[0][2]).toMatchObject({ clinicId: OLD });
  });

  it("retirar item com periódico sem meses: sem aviso de meses e o envio não exige o intervalo", async () => {
    (getExamPlanAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        ...PLAN,
        items: [
          {
            ...PLAN.items[0],
            decision: "removed" as const,
            justification: "Retirado por motivo fictício.",
            examTypes: ["admissional", "periodic"],
            periodicityMonths: null,
            clinicId: null,
            clinicName: null,
          },
        ],
      },
    });
    const item = await itemOf("0281");
    expect(item).not.toHaveTextContent("Informe o intervalo do periódico");
    expect(field(item, "periodicityMonths")).not.toBeRequired();
    fireEvent.click(within(item).getByRole("button", { name: "Registrar decisão" }));
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
    expect(decide.mock.calls[0][2]).toMatchObject({
      decision: "removed",
      examTypes: ["admissional", "periodic"],
      periodicityMonths: "",
    });
  });

  it("item sem tipos avisa que a aprovação depende deles", async () => {
    const item = await itemOf("1057");
    expect(item).toHaveTextContent("Tipos: a definir");
    expect(item).toHaveTextContent("Defina os tipos de exame antes de aprovar.");
  });
});
