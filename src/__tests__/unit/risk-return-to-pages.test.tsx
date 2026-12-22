import { act, fireEvent, render, screen, within } from "@testing-library/react";

import { ConfirmDeleteButton } from "@/app/(protected)/_ui/confirm-delete-button";
import RiskAssessmentsPage from "@/app/(protected)/risks/[id]/assessments/page";
import { AssessmentForm } from "@/app/(protected)/risks/[id]/assessments/_components/assessment-form";
import ControlMeasuresPage from "@/app/(protected)/risks/[id]/control-measures/page";
import { listControlMeasuresAction } from "@/shared/server/actions/pgr/control-measures";
import { listRiskAssessmentsAction } from "@/shared/server/actions/pgr/risk-assessments";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import type { Risk } from "@/shared/db/schema/risks";
import type { ControlMeasureListItem } from "@/shared/domains/pgr/control-measure";
import type { ClassificationBand } from "@/shared/domains/pgr/methodology";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  notFound: () => {
    throw new Error("notFound");
  },
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(async () => ({
    userId: "user_a",
    tenantId: "org_a",
    plan: "pro",
    role: "owner",
  })),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({
  getRiskAction: jest.fn(),
  deleteRiskAction: jest.fn(),
  getRiskDependentsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-risks", () => ({
  deleteRiskFromPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risk-assessments", () => ({
  listRiskAssessmentsAction: jest.fn(),
  getCurrentRiskAssessmentAction: jest.fn().mockResolvedValue({ ok: true, data: null }),
  createRiskAssessmentAction: jest.fn(),
  updateRiskAssessmentAction: jest.fn(),
  deleteRiskAssessmentAction: jest.fn(),
  confirmRiskAssessmentAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ergonomic-evaluations", () => ({
  confirmErgonomicEvaluationAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/control-measures", () => ({
  listControlMeasuresAction: jest.fn(),
  deleteControlMeasureAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-risk-assessment-fill", () => ({
  fillRiskAssessmentAction: jest.fn(),
}));
jest.mock(
  "@/app/(protected)/risks/[id]/control-measures/_components/risk-context",
  () => ({ RiskContext: () => null }),
);
jest.mock(
  "@/app/(protected)/risks/[id]/control-measures/_components/suggest-measures-section",
  () => ({ SuggestMeasuresSection: () => null }),
);

const RISK_ID = "r0000000-0000-4000-8000-000000000001";
const PGR_ID = "p0000000-0000-4000-8000-000000000001";
const INVENTORY = `/pgr/${PGR_ID}?tab=consolidated`;
const ENCODED_INVENTORY = encodeURIComponent(INVENTORY);
const NESTED_LIST = `/risks/${RISK_ID}/control-measures?returnTo=${ENCODED_INVENTORY}`;

const MEASURE_ROW: ControlMeasureListItem = {
  id: "m1",
  controlLevel: "administrative",
  applicable: true,
  status: null,
  justification: null,
  monitoring: null,
  actionWhat: null,
  actionHow: null,
  actionTracking: null,
  actionMeasurement: null,
  actionWhy: null,
  actionResponsible: null,
  actionDeadline: null,
  actionCost: null,
  deadlineJustification: null,
  deadlineChangedBy: null,
  deadlineChangedAt: null,
  createdAt: new Date("2026-11-01T12:00:00Z"),
};

const RISK: Risk = {
  id: RISK_ID,
  orgId: "org_a",
  gesId: "g1",
  agentType: "physical",
  hazard: null,
  description: "Ruído da serra",
  sources: null,
  propagation: null,
  exposureTime: null,
  possibleInjuries: null,
  noxiousAgentCode: null,
  measurementUnit: null,
  concentrationIntensity: null,
  createdAt: new Date("2026-11-01T12:00:00Z"),
  updatedAt: new Date("2026-11-01T12:00:00Z"),
  deletedAt: null,
  deletedBy: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getRiskAction).mockResolvedValue({
    ok: true,
    data: RISK,
  });
  jest.mocked(listControlMeasuresAction).mockResolvedValue({
    ok: true,
    data: { rows: [MEASURE_ROW], total: 1 },
  });
  jest.mocked(listRiskAssessmentsAction).mockResolvedValue({
    ok: true,
    data: { rows: [], total: 0 },
  });
});

async function renderMeasures(returnTo?: string, page?: string) {
  render(
    await ControlMeasuresPage({
      params: Promise.resolve({ id: RISK_ID }),
      searchParams: Promise.resolve({
        ...(returnTo === undefined ? {} : { returnTo }),
        ...(page === undefined ? {} : { page }),
      }),
    }),
  );
}

describe("lista de medidas", () => {
  it("com returnTo do inventário: voltar vira inventário e Nova/Editar aninham a lista", async () => {
    await renderMeasures(INVENTORY);
    expect(screen.getByRole("link", { name: "Voltar ao inventário" })).toHaveAttribute(
      "href",
      INVENTORY,
    );
    expect(screen.getByRole("link", { name: "Nova medida" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures/new?returnTo=${encodeURIComponent(NESTED_LIST)}`,
    );
    expect(screen.getByRole("link", { name: /Editar/ })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures/m1/edit?returnTo=${encodeURIComponent(NESTED_LIST)}`,
    );
  });

  it("na página 2 da lista, editar ou criar medida volta para a página 2", async () => {
    await renderMeasures(INVENTORY, "2");
    const nestedPage2 = `/risks/${RISK_ID}/control-measures?page=2&returnTo=${ENCODED_INVENTORY}`;
    expect(screen.getByRole("link", { name: "Nova medida" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures/new?returnTo=${encodeURIComponent(nestedPage2)}`,
    );
    expect(screen.getByRole("link", { name: /Editar/ })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures/m1/edit?returnTo=${encodeURIComponent(nestedPage2)}`,
    );
  });

  it("em 768 o rótulo longo de voltar não quebra dentro do botão", async () => {
    await renderMeasures(INVENTORY);
    const back = screen.getByRole("link", { name: "Voltar ao inventário" });
    expect(back).toHaveClass("whitespace-nowrap");
    expect(back.parentElement).toHaveClass("shrink-0");
  });

  it("sem returnTo os links são os de hoje", async () => {
    await renderMeasures();
    expect(screen.getByRole("link", { name: "Voltar ao risco" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}`,
    );
    expect(screen.getByRole("link", { name: "Nova medida" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures/new`,
    );
    expect(screen.getByRole("link", { name: /Editar/ })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures/m1/edit`,
    );
  });

  it("returnTo externo é recusado", async () => {
    await renderMeasures("//evil.com");
    expect(screen.getByRole("link", { name: "Voltar ao risco" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}`,
    );
    expect(screen.getByRole("link", { name: "Nova medida" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures/new`,
    );
  });

  it("falha de leitura mantém o returnTo no Tentar novamente", async () => {
    jest.mocked(listControlMeasuresAction).mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "x" },
    });
    await renderMeasures(INVENTORY);
    expect(screen.getByRole("link", { name: /Tentar novamente/ })).toHaveAttribute(
      "href",
      NESTED_LIST,
    );
  });
});

describe("lista de avaliações", () => {
  async function renderAssessments(sp: { returnTo?: string; page?: string }) {
    render(
      await RiskAssessmentsPage({
        params: Promise.resolve({ id: RISK_ID }),
        searchParams: Promise.resolve(sp),
      }),
    );
  }

  it("com returnTo: Voltar ao inventário e Nova avaliação aninhada", async () => {
    await renderAssessments({ returnTo: INVENTORY });
    expect(screen.getByRole("link", { name: "Voltar ao inventário" })).toHaveAttribute(
      "href",
      INVENTORY,
    );
    const nested = `/risks/${RISK_ID}/assessments?returnTo=${ENCODED_INVENTORY}`;
    expect(screen.getByRole("link", { name: "Nova avaliação" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/assessments/new?returnTo=${encodeURIComponent(nested)}`,
    );
  });

  it("sem returnTo a Nova avaliação é a de hoje", async () => {
    await renderAssessments({});
    expect(screen.getByRole("link", { name: "Voltar ao risco" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Nova avaliação" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/assessments/new`,
    );
  });

  it("a paginação preserva o returnTo", async () => {
    jest.mocked(listRiskAssessmentsAction).mockResolvedValue({
      ok: true,
      data: { rows: [], total: 500 },
    });
    await renderAssessments({ returnTo: INVENTORY });
    const pageLinks = screen
      .getAllByRole("link")
      .filter((link) => link.getAttribute("href")?.includes("page="));
    expect(pageLinks.length).toBeGreaterThan(0);
    for (const link of pageLinks) {
      expect(link.getAttribute("href")).toContain(`returnTo=${ENCODED_INVENTORY}`);
    }
  });

  it("falha de leitura mantém o returnTo no Tentar novamente", async () => {
    jest.mocked(listRiskAssessmentsAction).mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "x" },
    });
    await renderAssessments({ returnTo: INVENTORY });
    expect(screen.getByRole("link", { name: /Tentar novamente/ })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/assessments?returnTo=${ENCODED_INVENTORY}`,
    );
  });
});

const FORM_PROPS = {
  riskId: RISK_ID,
  initial: { assessedAt: "2026-11-01" },
  configured: true,
  bands: [
    { classification: "trivial", maxLevel: 5 },
    { classification: "tolerable", maxLevel: 10 },
    { classification: "moderate", maxLevel: 15 },
    { classification: "substantial", maxLevel: 20 },
    { classification: "intolerable", maxLevel: 25 },
  ] satisfies ClassificationBand[],
};

describe("formulário de avaliação", () => {
  it("cancelar volta ao returnTo seguro", () => {
    render(<AssessmentForm {...FORM_PROPS} returnTo={INVENTORY} />);
    expect(screen.getByRole("link", { name: "Cancelar" })).toHaveAttribute(
      "href",
      INVENTORY,
    );
  });

  it("sem returnTo ou com externo cancelar vai para a lista de avaliações", () => {
    const { unmount } = render(<AssessmentForm {...FORM_PROPS} />);
    expect(screen.getByRole("link", { name: "Cancelar" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/assessments`,
    );
    unmount();
    render(<AssessmentForm {...FORM_PROPS} returnTo="//evil.com" />);
    expect(screen.getByRole("link", { name: "Cancelar" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/assessments`,
    );
  });
});

describe("ConfirmDeleteButton compatível", () => {
  const okDelete = jest.fn().mockResolvedValue({ ok: true, data: { id: "x" } });

  it("chamada só com contagens renderiza como antes", async () => {
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        loadDependentsAction={async () => ({
          ok: true,
          data: { employees: 3, empty: 0 },
        })}
        dependentLabels={{ employees: "Funcionários", empty: "Vazio" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    expect(await screen.findByText("Funcionários: 3")).toBeInTheDocument();
    expect(screen.queryByText(/Vazio/)).toBeNull();
    expect(screen.queryByText("Não foi possível verificar as vinculações.")).toBeNull();
  });

  it("lista de texto mostra o rótulo e cada item; buttonLabel só vale com hasLabel", async () => {
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        hasLabel
        buttonLabel="Excluir risco"
        loadDependentsAction={async () => ({
          ok: true,
          data: { pgrs: ["A · B", "C · D"] },
        })}
        dependentLabels={{ pgrs: "Também usado em" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    expect(await screen.findByText("A · B")).toBeInTheDocument();
    expect(screen.getByText("C · D")).toBeInTheDocument();
    expect(screen.getByText(/Também usado em/)).toBeInTheDocument();
    expect(screen.getAllByText("Excluir risco").length).toBeGreaterThan(0);
  });

  it("o modal de exclusão é um diálogo modal com nome e descrição para leitor de tela", async () => {
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        description="Some com os vínculos."
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    const dialog = await screen.findByRole("dialog", { name: "Excluir Item?" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleDescription("Some com os vínculos.");
  });

  it("falha na leitura avisa e ainda permite excluir", async () => {
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        loadDependentsAction={async () => ({
          ok: false,
          error: { code: "INTERNAL", message: "x" },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    expect(
      await screen.findByText("Não foi possível verificar as vinculações."),
    ).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Confirmar exclusão" }));
    });
    expect(okDelete).toHaveBeenCalledWith("x");
  });

  it("o botão de confirmar diz o que faz quando recebe confirmLabel", async () => {
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        confirmLabel="Excluir risco"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Excluir risco" })).toBeEnabled();
    expect(
      within(dialog).queryByRole("button", { name: "Confirmar exclusão" }),
    ).toBeNull();
  });

  it("sem nenhum vínculo diz isso em vez de deixar o modal mudo", async () => {
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        loadDependentsAction={async () => ({
          ok: true,
          data: { employees: 0, pgrs: [] },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    expect(await screen.findByText("Nenhum registro vinculado.")).toBeInTheDocument();
  });

  it("vínculo destacado aparece separado, com o rótulo próprio", async () => {
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        loadDependentsAction={async () => ({
          ok: true,
          data: { pgrs: ["A · B"], lockedPgrs: ["C · D"] },
        })}
        dependentLabels={{ pgrs: "Também usado em", lockedPgrs: "Em PGR travado" }}
        highlightedDependents={["lockedPgrs"]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    const locked = (await screen.findByText("C · D")).closest("li[data-highlight]");
    expect(locked).toHaveAttribute("data-highlight", "true");
    expect(locked).toHaveTextContent("Em PGR travado");
    expect(screen.getByText("A · B").closest("li[data-highlight]")).toHaveAttribute(
      "data-highlight",
      "false",
    );
  });

  it("chave oculta não vira linha na lista", async () => {
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        loadDependentsAction={async () => ({
          ok: true,
          data: { employees: 3, gesId: "ges-1" },
        })}
        dependentLabels={{ employees: "Funcionários" }}
        hiddenDependentKeys={["gesId"]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    expect(await screen.findByText("Funcionários: 3")).toBeInTheDocument();
    expect(screen.queryByText(/gesId/)).toBeNull();
    expect(screen.queryByText(/ges-1/)).toBeNull();
  });

  it("dependente bloqueante mostra a mensagem e a ação, sem o botão de confirmar", async () => {
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        loadDependentsAction={async () => ({
          ok: true,
          data: { issuedPgrs: ["C · D"], gesId: "ges-1" },
        })}
        dependentLabels={{ issuedPgrs: "Em PGR emitido" }}
        hiddenDependentKeys={["gesId"]}
        blockingDependent={{
          key: "issuedPgrs",
          title: "Não dá para excluir",
          message: "Não pode excluir agora.",
          labels: { issuedPgrs: "Em PGR emitido" },
          action: (dependents) => (
            <button type="button">Seguir {dependents.gesId}</button>
          ),
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText("Não pode excluir agora."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("heading", { name: "Não dá para excluir" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("C · D")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Seguir ges-1" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Confirmar exclusão" }),
    ).toBeNull();
  });

  it("dependente bloqueante vazio deixa confirmar como antes", async () => {
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        loadDependentsAction={async () => ({
          ok: true,
          data: { issuedPgrs: [], pgrs: ["A · B"] },
        })}
        blockingDependent={{
          key: "issuedPgrs",
          title: "Não dá para excluir",
          message: "Não pode excluir agora.",
          labels: { issuedPgrs: "Em PGR emitido" },
          action: () => <button type="button">Seguir</button>,
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    await screen.findByText("A · B");
    expect(screen.queryByText("Não pode excluir agora.")).toBeNull();
    expect(screen.getByRole("button", { name: "Confirmar exclusão" })).toBeEnabled();
  });

  it("depois de excluir avisa quem chamou com os vínculos carregados", async () => {
    const onDeleted = jest.fn();
    render(
      <ConfirmDeleteButton
        id="x"
        entityName="Item"
        deleteAction={okDelete}
        loadDependentsAction={async () => ({
          ok: true,
          data: { activeActionPlans: 2 },
        })}
        onDeleted={onDeleted}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir Item" }));
    await screen.findByText("activeActionPlans: 2");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Confirmar exclusão" }));
    });
    expect(onDeleted).toHaveBeenCalledWith({ activeActionPlans: 2 });
  });
});
