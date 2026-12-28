/**
 * F8 · P11 — adoção do seletor com busca (Combobox) nos formulários de G-14, G-21 e G-27 e
 * nas jornadas J1/J5: cada seletor chama a Action `search*Options` com o contexto certo
 * (o contexto só restringe — o GES pedido é o da empresa/obra escolhida), o valor
 * pré-selecionado é resolvido por id e continua sendo enviado no mesmo `name`, e a falha
 * da busca aparece como erro, nunca como "nenhum". Dados fictícios.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ActionPlanForm } from "@/app/(protected)/action-plans/_components/action-plan-form";
import { EmployeeForm } from "@/app/(protected)/employees/_components/employee-form";
import { GesForm } from "@/app/(protected)/ges/_components/ges-form";
import { IncidentForm } from "@/app/(protected)/incidents/_components/incident-form";
import { PgrForm } from "@/app/(protected)/pgr/_components/pgr-form";
import { CreateRiskAudit } from "@/app/(protected)/risk-audits/_components/create-risk-audit";
import { RiskFilters } from "@/app/(protected)/risks/_components/risk-filters";
import { RiskForm } from "@/app/(protected)/risks/_components/risk-form";
import TrainingExpiryPage from "@/app/(protected)/training-expiry/page";
import { searchCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { searchEmployeeOptionsAction } from "@/shared/server/actions/pgr/employees";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";
import { searchRiskOptionsAction } from "@/shared/server/actions/pgr/risks";
import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";
import {
  createAccidentAction,
  searchIncidentOptionsAction,
} from "@/shared/server/actions/safety/accidents";
import { createActionPlanAction } from "@/shared/server/actions/safety/action-plans";
import { createRiskAuditAction } from "@/shared/server/actions/safety/risk-audits";
import {
  getTrainingDueSummaryAction,
  listTrainingExpiryAction,
} from "@/shared/server/actions/pgr/training-records";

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
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  searchEmployeeOptionsAction: jest.fn(),
  listGesFunctionsAction: jest.fn(),
  createEmployeeAction: jest.fn(),
  updateEmployeeAction: jest.fn(),
  uploadEmployeePhotoAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  searchGesOptionsAction: jest.fn(),
  createGesAction: jest.fn(),
  updateGesAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  searchWorkUnitOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({
  searchRiskOptionsAction: jest.fn(),
  createRiskAction: jest.fn(),
  updateRiskAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-risk-suggestion", () => ({
  fillRisk: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr", () => ({
  createPgrAction: jest.fn(),
  updatePgrAction: jest.fn(),
  listPgrAction: jest.fn(async () => ({ ok: true, data: { rows: [], total: 0 } })),
}));
jest.mock("@/shared/server/actions/safety/accidents", () => ({
  searchIncidentOptionsAction: jest.fn(),
  createAccidentAction: jest.fn(),
  updateAccidentAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  searchCompanyOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/safety/action-plans", () => ({
  createActionPlanAction: jest.fn(),
  updateActionPlanAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/safety/risk-audits", () => ({
  createRiskAuditAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/training-records", () => ({
  listTrainingExpiryAction: jest.fn(),
  getTrainingDueSummaryAction: jest.fn(),
}));

const company = (id: string, razaoSocial: string) => ({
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
const A = company("a1111111-1111-4111-8111-111111111111", "Alfa Fictícia Ltda");
const B = company("b2222222-2222-4222-8222-222222222222", "Beta Fictícia Ltda");
const UNIT_A = { value: "c3333333-3333-4333-8333-333333333333", label: "Obra Alfa" };
const GES_A = { value: "d4444444-4444-4444-8444-444444444444", label: "GES Alfa" };
const RISK = {
  value: "e5555555-5555-4555-8555-555555555555",
  label: "Ruído contínuo",
  description: "GES Alfa · Físico",
};
const EMPLOYEE = {
  value: "f6666666-6666-4666-8666-666666666666",
  label: "Fulana Fictícia",
  description: "Matrícula 0042",
};

const page = (items: unknown[]) => ({ ok: true, data: { items, hasMore: false } });
const failure = { ok: false, error: { code: "INTERNAL", message: "x" } };

/** Busca fictícia: responde só às opções do contexto pedido (como o servidor). */
function byContext<T extends { value: string; label: string }>(
  rows: (T & { companyId?: string; workUnitId?: string })[],
) {
  return async (input: { id?: string; companyId?: string; workUnitId?: string } = {}) =>
    page(
      rows
        .filter((row) => !input.id || row.value === input.id)
        .filter((row) => !input.companyId || row.companyId === input.companyId)
        .filter((row) => !input.workUnitId || row.workUnitId === input.workUnitId)
        .map(({ value, label }) => ({ value, label })),
    );
}

beforeEach(() => {
  jest.clearAllMocks();
  window.scrollTo = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
  jest
    .mocked(searchWorkUnitOptionsAction)
    .mockImplementation(byContext([{ ...UNIT_A, companyId: A.id }]) as never);
  jest
    .mocked(searchGesOptionsAction)
    .mockImplementation(
      byContext([{ ...GES_A, companyId: A.id, workUnitId: UNIT_A.value }]) as never,
    );
});

async function chooseCompany(name: RegExp, id: string) {
  await act(async () => {
    fireEvent.change(screen.getByRole("combobox", { name, hidden: true }), {
      target: { value: id },
    });
  });
}

describe("G-14 / J1 — GES e unidade de obra no contexto da empresa", () => {
  it("funcionário: o GES fica desabilitado sem empresa e busca só os GES da empresa", async () => {
    const user = userEvent.setup();
    render(<EmployeeForm companies={[A, B]} />);
    const ges = screen.getByRole("combobox", { name: /^GES/, hidden: true });
    expect(ges).toBeDisabled();
    expect(ges).toHaveAccessibleDescription("Escolha a empresa primeiro.");

    await chooseCompany(/^Empresa/, A.id);
    expect(ges).toBeEnabled();
    await user.click(ges);
    await screen.findByRole("option", { name: "GES Alfa", hidden: true });
    expect(searchGesOptionsAction).toHaveBeenLastCalledWith({
      q: "",
      companyId: A.id,
      purpose: "assignment",
    });

    // Outra empresa: a escolha anterior não vale; a busca pede a empresa nova.
    await chooseCompany(/^Empresa/, B.id);
    expect(ges).toHaveValue("");
    await user.click(ges);
    expect(
      await screen.findByText("Esta empresa ainda não tem GES.", {
        selector: '[role="status"]',
      }),
    ).toBeInTheDocument();
    expect(searchGesOptionsAction).toHaveBeenLastCalledWith({
      q: "",
      companyId: B.id,
      purpose: "assignment",
    });
  });

  it("GES em edição: a unidade escolhida mostra o rótulo (resolvido por id no contexto)", async () => {
    const ges = {
      id: "g0000000-0000-4000-8000-000000000001",
      companyId: A.id,
      workUnitId: UNIT_A.value,
      name: "GES Fictício",
    } as unknown as Parameters<typeof GesForm>[0]["ges"];
    render(<GesForm companies={[A]} ges={ges} />);
    const unit = screen.getByRole("combobox", { name: /^Unidade de obra/ });
    await waitFor(() => expect(unit).toHaveValue("Obra Alfa"));
    expect(searchWorkUnitOptionsAction).toHaveBeenCalledWith({
      q: "",
      id: UNIT_A.value,
      companyId: A.id,
    });
    expect(document.querySelector('input[type="hidden"][name="workUnitId"]')).toHaveValue(
      UNIT_A.value,
    );
  });

  it("risco: o GES busca na obra e na empresa escolhidas (um GES de outra obra não vem)", async () => {
    const user = userEvent.setup();
    render(<RiskForm companies={[A]} />);
    await chooseCompany(/^Empresa/, A.id);
    const unit = screen.getByRole("combobox", { name: /^Obra\/Contrato/ });
    await user.click(unit);
    await user.click(await screen.findByRole("option", { name: "Obra Alfa" }));
    const ges = screen.getByRole("combobox", { name: /^GES/ });
    await user.click(ges);
    await screen.findByRole("option", { name: "GES Alfa" });
    expect(searchGesOptionsAction).toHaveBeenLastCalledWith({
      q: "",
      companyId: A.id,
      workUnitId: UNIT_A.value,
    });
  });

  it("PGR: a obra busca só na empresa escolhida e a falha não vira 'sem obras'", async () => {
    jest.mocked(searchWorkUnitOptionsAction).mockResolvedValue(failure as never);
    const user = userEvent.setup();
    render(<PgrForm companies={[A]} initialCompanyId={A.id} />);
    await user.click(screen.getByRole("combobox", { name: /^Obra \/ Unidade/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível carregar as opções",
    );
    expect(screen.queryByText("Empresa sem obras cadastradas.")).toBeNull();
    expect(searchWorkUnitOptionsAction).toHaveBeenLastCalledWith({
      q: "",
      companyId: A.id,
    });
  });
});

describe("J3 — filtros da lista de riscos", () => {
  it("filtro vindo da URL mostra os rótulos e escolher o GES navega com os 3 filtros", async () => {
    const user = userEvent.setup();
    render(<RiskFilters companies={[A]} companyId={A.id} workUnitId={UNIT_A.value} />);
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Obra/Contrato" })).toHaveValue(
        "Obra Alfa",
      ),
    );
    await user.click(screen.getByRole("combobox", { name: "GES" }));
    await user.click(await screen.findByRole("option", { name: "GES Alfa" }));
    expect(mockPush).toHaveBeenLastCalledWith(
      `/risks?companyId=${A.id}&workUnitId=${UNIT_A.value}&gesId=${GES_A.value}`,
    );
  });
});

describe("G-21 — origem do plano de ação", () => {
  const initial = {
    type: null,
    what: "Isolar a área",
    why: "Ruído",
    who: "Equipe",
    where: "Obra",
    when: null,
    how: "Barreira",
    howMuch: null,
    priority: null,
  };

  it("o risco de origem vem da busca no servidor e é enviado no mesmo campo", async () => {
    jest.mocked(searchRiskOptionsAction).mockResolvedValue(page([RISK]) as never);
    jest
      .mocked(createActionPlanAction)
      .mockResolvedValue({ ok: false, error: { code: "VALIDATION", message: "x" } });
    const user = userEvent.setup();
    render(<ActionPlanForm initial={initial} />);
    await user.type(screen.getByRole("combobox", { name: /^Origem/ }), "Ruí");
    await waitFor(() =>
      expect(searchRiskOptionsAction).toHaveBeenLastCalledWith({ q: "Ruí" }),
    );
    await user.click(await screen.findByRole("option", { name: /Ruído contínuo/ }));
    await user.click(screen.getByRole("button", { name: "Criar plano" }));
    await waitFor(() =>
      expect(createActionPlanAction).toHaveBeenCalledWith(
        expect.objectContaining({ originType: "risk", originId: RISK.value }),
      ),
    );
  });

  it("§18: o incidente de origem vem da busca no servidor (sem teto de 100) e vai no mesmo campo", async () => {
    const INCIDENT = {
      value: "a7777777-7777-4777-8777-777777777777",
      label: "INC-0007 · Típico — 2026-03-10",
      description: "Alfa Fictícia Ltda · Galpão",
    };
    jest.mocked(searchIncidentOptionsAction).mockResolvedValue(page([INCIDENT]) as never);
    jest
      .mocked(createActionPlanAction)
      .mockResolvedValue({ ok: false, error: { code: "VALIDATION", message: "x" } });
    const user = userEvent.setup();
    render(<ActionPlanForm initial={initial} />);
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: /^Tipo de origem/ }), {
        target: { value: "incident" },
      });
    });
    await user.type(screen.getByRole("combobox", { name: /^Origem/ }), "INC-7");
    await waitFor(() =>
      expect(searchIncidentOptionsAction).toHaveBeenLastCalledWith({ q: "INC-7" }),
    );
    expect(searchRiskOptionsAction).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("option", { name: /INC-0007/ }));
    await user.click(screen.getByRole("button", { name: "Criar plano" }));
    await waitFor(() =>
      expect(createActionPlanAction).toHaveBeenCalledWith(
        expect.objectContaining({ originType: "incident", originId: INCIDENT.value }),
      ),
    );
  });

  it("§18: falha da busca de incidentes aparece como erro, nunca como 'nenhum'", async () => {
    jest.mocked(searchIncidentOptionsAction).mockResolvedValue(failure as never);
    const user = userEvent.setup();
    render(<ActionPlanForm initial={initial} />);
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: /^Tipo de origem/ }), {
        target: { value: "incident" },
      });
    });
    await user.click(screen.getByRole("combobox", { name: /^Origem/ }));
    expect(await screen.findByText(/Tentar novamente/)).toBeInTheDocument();
    expect(screen.queryByText(/Nenhum incidente/)).not.toBeInTheDocument();
  });
});

describe("§18 — origem da auditoria de risco", () => {
  const INCIDENT = {
    value: "a8888888-8888-4888-8888-888888888888",
    label: "INC-0123 · Trajeto — 2026-04-02",
  };

  it("risco e incidente vêm da busca no servidor; a auditoria é criada com o id escolhido", async () => {
    jest.mocked(searchRiskOptionsAction).mockResolvedValue(page([RISK]) as never);
    jest.mocked(searchIncidentOptionsAction).mockResolvedValue(page([INCIDENT]) as never);
    jest
      .mocked(createRiskAuditAction)
      .mockResolvedValue({ ok: true, data: { id: "x" } } as never);
    const user = userEvent.setup();
    render(<CreateRiskAudit />);
    await user.type(screen.getByRole("combobox", { name: /^Origem/ }), "Ruí");
    await waitFor(() =>
      expect(searchRiskOptionsAction).toHaveBeenLastCalledWith({ q: "Ruí" }),
    );
    expect(await screen.findByRole("option", { name: /Ruído contínuo/ })).toBeVisible();

    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: /^Tipo de origem/ }), {
        target: { value: "incident" },
      });
    });
    await user.type(screen.getByRole("combobox", { name: /^Origem/ }), "0123");
    await waitFor(() =>
      expect(searchIncidentOptionsAction).toHaveBeenLastCalledWith({ q: "0123" }),
    );
    await user.click(await screen.findByRole("option", { name: /INC-0123/ }));
    await user.click(screen.getByRole("button", { name: "Criar auditoria" }));
    await waitFor(() =>
      expect(createRiskAuditAction).toHaveBeenCalledWith({
        originType: "incident",
        originId: INCIDENT.value,
      }),
    );
  });

  it("sem origem escolhida, não chama o servidor e pede a origem", async () => {
    jest.mocked(searchRiskOptionsAction).mockResolvedValue(page([]) as never);
    const user = userEvent.setup();
    render(<CreateRiskAudit />);
    await user.click(screen.getByRole("button", { name: "Criar auditoria" }));
    expect(createRiskAuditAction).not.toHaveBeenCalled();
    expect(screen.getByText("Selecione a origem da auditoria.")).toBeInTheDocument();
  });
});

describe("§18 — empresa e funcionário do incidente", () => {
  const initial = {
    companyId: null,
    employeeId: null,
    occurredAt: "2026-12-01T10:00",
    type: "typical",
    category: "without_leave",
    severity: "minor",
    location: null,
    description: null,
    awayFromWork: null,
    workedHours: null,
    hospital: null,
    injuryNatureCode: null,
    injuryNatureDescription: null,
    bodyPartCode: null,
    bodyPartDescription: null,
    causativeAgentCode: null,
    causativeAgentDescription: null,
    causes: null,
    environmentalImpact: null,
    materialLoss: null,
    thirdParties: null,
    fatalityPotential: null,
    responsibleArea: null,
    activityProcedure: null,
    witnesses: null,
    investigationNotes: null,
    catNumber: null,
    catIssuedAt: null,
  };

  it("busca no servidor; o funcionário fica desabilitado sem empresa e busca só nela", async () => {
    jest
      .mocked(searchCompanyOptionsAction)
      .mockResolvedValue(page([{ value: A.id, label: A.razaoSocial }]) as never);
    jest.mocked(searchEmployeeOptionsAction).mockResolvedValue(page([EMPLOYEE]) as never);
    jest
      .mocked(createAccidentAction)
      .mockResolvedValue({ ok: false, error: { code: "VALIDATION", message: "x" } });
    const user = userEvent.setup();
    render(<IncidentForm initial={initial} />);
    expect(screen.getByRole("combobox", { name: /^Funcionário/ })).toBeDisabled();

    await user.type(screen.getByRole("combobox", { name: /^Empresa/ }), "Alfa");
    await waitFor(() =>
      expect(searchCompanyOptionsAction).toHaveBeenLastCalledWith({ q: "Alfa" }),
    );
    await user.click(await screen.findByRole("option", { name: /Alfa Fictícia/ }));

    await user.type(screen.getByRole("combobox", { name: /^Funcionário/ }), "Ful");
    await waitFor(() =>
      expect(searchEmployeeOptionsAction).toHaveBeenLastCalledWith({
        q: "Ful",
        companyId: A.id,
      }),
    );
    await user.click(await screen.findByRole("option", { name: /Fulana Fictícia/ }));
    await user.click(screen.getByRole("button", { name: /Registrar|Salvar/ }));
    await waitFor(() =>
      expect(createAccidentAction).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: A.id, employeeId: EMPLOYEE.value }),
      ),
    );
  });
});

describe("G-27 — filtro de funcionário em Vencimentos", () => {
  beforeEach(() => {
    jest
      .mocked(listTrainingExpiryAction)
      .mockResolvedValue({ ok: true, data: [] } as never);
    jest
      .mocked(getTrainingDueSummaryAction)
      .mockResolvedValue({ ok: true, data: { expired: 0, dueSoon: 0 } } as never);
  });

  it("?employeeId= continua filtrando: rótulo pela busca e o GET envia o mesmo id", async () => {
    jest
      .mocked(searchEmployeeOptionsAction)
      .mockImplementation((async (input: { id?: string } = {}) =>
        page(!input.id || input.id === EMPLOYEE.value ? [EMPLOYEE] : [])) as never);
    render(
      await TrainingExpiryPage({
        searchParams: Promise.resolve({ employeeId: EMPLOYEE.value }),
      }),
    );
    const field = screen.getByRole("combobox", { name: "Funcionário" });
    await waitFor(() => expect(field).toHaveValue("Fulana Fictícia"));
    expect(listTrainingExpiryAction).toHaveBeenCalledWith(
      expect.objectContaining({ employeeId: EMPLOYEE.value }),
    );
    const form = field.closest("form")!;
    expect(form).toHaveAttribute("method", "get");
    expect(new FormData(form).get("employeeId")).toBe(EMPLOYEE.value);
    // A tela não mostra CPF: só nome e matrícula vêm da busca.
    expect(document.body.textContent).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);
  });
});
