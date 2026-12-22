import { act, fireEvent, render, screen, within } from "@testing-library/react";

import { PgrConsolidatedTab } from "@/app/(protected)/pgr/[id]/_components/pgr-consolidated-tab";
import type {
  ConsolidatedGes,
  ConsolidatedMeasure,
  ConsolidatedRisk,
  PgrConsolidated,
} from "@/shared/domains/pgr/pgr-consolidated";
import { createGesVersionAction } from "@/shared/server/actions/pgr/ges";
import { removeGesFromPgrAction } from "@/shared/server/actions/pgr/pgr-ges";
import { deleteRiskFromPgrAction } from "@/shared/server/actions/pgr/pgr-risks";
import { getRiskDependentsAction } from "@/shared/server/actions/pgr/risks";

const mockRefresh = jest.fn();
const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  createGesVersionAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  removeGesFromPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-risks", () => ({
  deleteRiskFromPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({
  deleteRiskAction: jest.fn(),
  getRiskDependentsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/control-measures", () => ({
  deleteControlMeasureAction: jest.fn(),
}));

const PGR_ID = "p0000000-0000-4000-8000-000000000001";
const RISK_ID = "r0000000-0000-4000-8000-000000000001";
const GES_ID = "g0000000-0000-4000-8000-000000000001";
const NEW_GES_ID = "g0000000-0000-4000-8000-000000000002";
const MEASURE_ID = "m0000000-0000-4000-8000-000000000001";
const RETURN_TO = encodeURIComponent(`/pgr/${PGR_ID}?tab=consolidated&risk=${RISK_ID}`);

const MEASURE: ConsolidatedMeasure = {
  id: MEASURE_ID,
  controlLevel: "administrative",
  applicable: true,
  status: "maintain",
  justification: null,
  monitoring: null,
  actionWhat: null,
  actionWhy: null,
  actionHow: null,
  actionTracking: null,
  actionMeasurement: null,
  actionResponsible: null,
  actionDeadline: null,
  actionCost: null,
  state: "planned",
};

type CoverageCase = [ConsolidatedRisk["planCoverage"], string, string];
const PENDING_CASES: CoverageCase[] = [
  ["not_assessed", "Avaliar risco", `/risks/${RISK_ID}/assessments/new`],
  ["no_measure", "Cadastrar medida", `/risks/${RISK_ID}/control-measures/new`],
  ["incomplete", "Revisar medidas", `/risks/${RISK_ID}/control-measures`],
];

function riskWith(overrides: Partial<ConsolidatedRisk>): ConsolidatedRisk {
  return {
    id: RISK_ID,
    agentType: "physical",
    description: "Ruído de betoneira",
    hazard: null,
    sources: null,
    propagation: null,
    exposureTime: null,
    possibleInjuries: null,
    noxiousAgentCode: null,
    measurementUnit: null,
    concentrationIntensity: null,
    riskLevel: 6,
    result: "tolerable",
    assessment: null,
    measures: [],
    planCoverage: "covered",
    epis: [],
    ...overrides,
  };
}

function consolidatedWith(risk: ConsolidatedRisk): PgrConsolidated {
  const ges: ConsolidatedGes = { id: GES_ID, name: "GES Fictício", risks: [risk] };
  return {
    pgr: {
      id: PGR_ID,
      companyName: "Empresa Fictícia",
      workUnitName: null,
      responsible: null,
      registrationType: "not_applicable",
      registrationNumber: null,
      issuedAt: null,
      validUntil: null,
    },
    ges: [ges],
  };
}

function renderExpanded(risk: ConsolidatedRisk, readOnly: boolean) {
  render(
    <PgrConsolidatedTab consolidated={consolidatedWith(risk)} readOnly={readOnly} />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: `Ver detalhes do risco: ${risk.description}` }),
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  Element.prototype.scrollIntoView = jest.fn();
  jest.mocked(getRiskDependentsAction).mockResolvedValue({
    ok: true,
    data: {
      assessments: 0,
      controlMeasures: 0,
      activeActionPlans: 0,
      pgrs: [],
      issuedPgrs: [],
      gesId: GES_ID,
    },
  });
});

describe("inventário — ações do risco", () => {
  it("risco coberto tem todas as ações com returnTo do inventário e sem pendência", () => {
    renderExpanded(riskWith({ planCoverage: "covered", measures: [MEASURE] }), false);
    const bar = screen.getByRole("group", { name: "Ações do risco" });
    expect(within(bar).getByRole("link", { name: "Editar risco" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/edit?returnTo=${RETURN_TO}`,
    );
    expect(within(bar).getByRole("link", { name: "Avaliações" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/assessments?returnTo=${RETURN_TO}`,
    );
    expect(
      within(bar).getByRole("link", { name: "Medidas de controle" }),
    ).toHaveAttribute("href", `/risks/${RISK_ID}/control-measures?returnTo=${RETURN_TO}`);
    expect(
      within(bar).getByRole("button", { name: /Excluir risco/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Avaliar risco/)).toBeNull();
  });

  it.each(PENDING_CASES)(
    "pendência %s abre a barra com a correção como primeira ação",
    (coverage, label, path) => {
      renderExpanded(riskWith({ planCoverage: coverage, result: "moderate" }), false);
      const bar = screen.getByRole("group", { name: "Ações do risco" });
      const first = within(bar).getAllByRole("link")[0];
      expect(first).toHaveAccessibleName(label);
      expect(first).toHaveAttribute("href", `${path}?returnTo=${RETURN_TO}`);
      expect(screen.getAllByRole("link", { name: new RegExp(label) })).toHaveLength(1);
    },
  );

  it.each(["tolerable", "trivial"] as const)(
    "risco %s sem medida oferece cadastrar medida como opcional, sem destaque de pendência",
    (result) => {
      renderExpanded(riskWith({ planCoverage: "no_measure", result }), false);
      const bar = screen.getByRole("group", { name: "Ações do risco" });
      const links = within(bar).getAllByRole("link");
      const optional = within(bar).getByRole("link", {
        name: "Cadastrar medida (opcional)",
      });
      expect(optional).toHaveAttribute(
        "href",
        `/risks/${RISK_ID}/control-measures/new?returnTo=${RETURN_TO}`,
      );
      expect(optional).not.toHaveClass("btn-primary");
      expect(links.indexOf(optional)).toBe(
        links.indexOf(within(bar).getByRole("link", { name: "Medidas de controle" })) + 1,
      );
    },
  );

  it("risco com avaliação copiada pendente leva a confirmar a avaliação, não a avaliar de novo", () => {
    renderExpanded(
      riskWith({ planCoverage: "not_assessed", result: null, pendingAssessment: true }),
      false,
    );
    const bar = screen.getByRole("group", { name: "Ações do risco" });
    const first = within(bar).getAllByRole("link")[0];
    expect(first).toHaveAccessibleName("Confirmar avaliação");
    expect(first).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/assessments?returnTo=${RETURN_TO}`,
    );
    expect(screen.queryByRole("link", { name: "Avaliar risco" })).toBeNull();
    expect(screen.getAllByText("Pendente de validação").length).toBeGreaterThan(0);
    expect(
      screen.getByText("Avaliação copiada, aguardando sua confirmação."),
    ).toBeInTheDocument();
    expect(
      screen.queryAllByText("Não avaliado", { selector: "span:not(:has(span))" }),
    ).toHaveLength(0);
  });

  it("Excluir risco fica no fim da barra, separado da navegação", () => {
    renderExpanded(riskWith({}), false);
    const bar = screen.getByRole("group", { name: "Ações do risco" });
    const remove = within(bar).getByRole("button", { name: /Excluir risco/ });
    expect(remove.parentElement).toHaveClass("ml-auto");
    expect(bar.lastElementChild).toBe(remove.parentElement);
  });

  it("voltar ao inventário reabre e ancora o risco de onde o usuário saiu", () => {
    const { container } = render(
      <PgrConsolidatedTab
        consolidated={consolidatedWith(riskWith({}))}
        readOnly={false}
        openRiskId={RISK_ID}
      />,
    );
    expect(screen.getByRole("group", { name: "Ações do risco" })).toBeInTheDocument();
    expect(container.querySelector(`#risk-${RISK_ID}`)).not.toBeNull();
  });

  it("voltar ao inventário rola até a linha do risco reaberto, não só até o painel", () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      scrolled.push(this);
    };
    const { container } = render(
      <PgrConsolidatedTab
        consolidated={consolidatedWith(riskWith({}))}
        readOnly={false}
        openRiskId={RISK_ID}
      />,
    );
    expect(scrolled).toEqual([container.querySelector(`#risk-${RISK_ID}`)]);
  });

  it("duas medidas do mesmo nível têm nomes de botão diferentes, pelo o quê de cada uma", () => {
    const second: ConsolidatedMeasure = {
      ...MEASURE,
      id: "m0000000-0000-4000-8000-000000000002",
      actionWhat: "Rodízio de tarefas",
    };
    renderExpanded(
      riskWith({ measures: [{ ...MEASURE, actionWhat: "Pausas programadas" }, second] }),
      false,
    );
    expect(
      screen.getByRole("link", {
        name: "Editar medida de controle IV — Medidas Administrativas/Organização: Pausas programadas",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Excluir medida de controle IV — Medidas Administrativas/Organização: Rodízio de tarefas",
      }),
    ).toBeInTheDocument();
  });

  it("cada medida tem Editar e Excluir com o nome da medida", () => {
    renderExpanded(riskWith({ measures: [MEASURE] }), false);
    const edit = screen.getByRole("link", { name: /Editar medida de controle/ });
    expect(edit).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/control-measures/${MEASURE_ID}/edit?returnTo=${RETURN_TO}`,
    );
    expect(
      screen.getByRole("button", { name: /Excluir medida de controle/ }),
    ).toBeInTheDocument();
  });

  it("somente leitura não mostra nenhuma ação de escrita nem a pendência", () => {
    renderExpanded(riskWith({ planCoverage: "no_measure", measures: [MEASURE] }), true);
    expect(screen.queryByRole("group", { name: "Ações do risco" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Editar risco" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Editar medida/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Excluir/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /deste PGR/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Cadastrar medida/ })).toBeNull();
    expect(screen.queryByText(/Cadastre|Avalie|Revise/)).toBeNull();
  });
});

describe("inventário — excluir risco pelo documento", () => {
  it("lista avaliações, medidas, planos ativos e os outros PGRs e exclui pelo PGR", async () => {
    jest.mocked(getRiskDependentsAction).mockResolvedValue({
      ok: true,
      data: {
        assessments: 2,
        controlMeasures: 1,
        activeActionPlans: 1,
        pgrs: ["Outra Empresa · Obra Norte"],
        issuedPgrs: [],
        gesId: GES_ID,
      },
    });
    jest.mocked(deleteRiskFromPgrAction).mockResolvedValue({
      ok: true,
      data: { id: RISK_ID, cancelledPlans: 1 },
    });
    renderExpanded(riskWith({}), false);
    fireEvent.click(screen.getByRole("button", { name: /Excluir risco/ }));
    expect(await screen.findByText("Avaliações: 2")).toBeInTheDocument();
    expect(screen.getByText("Medidas de controle: 1")).toBeInTheDocument();
    expect(
      screen.getByText("Planos de ação ativos que serão cancelados: 1"),
    ).toBeInTheDocument();
    expect(screen.getByText("Outra Empresa · Obra Norte")).toBeInTheDocument();
    expect(screen.getByText(/Em PGR em rascunho/)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(GES_ID))).toBeNull();
    expect(getRiskDependentsAction).toHaveBeenCalledWith(RISK_ID, PGR_ID);

    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", { name: "Excluir risco" }),
      );
    });
    expect(deleteRiskFromPgrAction).toHaveBeenCalledWith(PGR_ID, RISK_ID);
    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(
      'Risco "Ruído de betoneira" excluído. 1 plano de ação foi cancelado.',
    );
    expect(screen.getByRole("heading", { name: "Inventário de Riscos" })).toHaveFocus();
  });

  it("GES em PGR emitido bloqueia: mostra a mensagem, esconde confirmar e cria a nova versão", async () => {
    jest.mocked(getRiskDependentsAction).mockResolvedValue({
      ok: true,
      data: {
        assessments: 1,
        controlMeasures: 0,
        activeActionPlans: 0,
        pgrs: ["Empresa Rascunho · Obra Norte"],
        issuedPgrs: ["Empresa Emitida · Obra Sul"],
        gesId: GES_ID,
      },
    });
    jest.mocked(createGesVersionAction).mockResolvedValue({
      ok: true,
      data: { id: NEW_GES_ID, replacedInPgrs: 1 },
    });
    renderExpanded(riskWith({}), false);
    fireEvent.click(screen.getByRole("button", { name: /Excluir risco/ }));
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(/Este risco é de um GES que está em PGR emitido/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("heading", { name: "Este risco não pode ser excluído" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /Crie uma nova versão do GES/,
    );
    expect(within(dialog).getByText("Empresa Emitida · Obra Sul")).toBeInTheDocument();
    expect(
      within(dialog).getByText(/PGRs em rascunho que recebem a nova versão/),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/Avaliações/)).toBeNull();
    expect(within(dialog).queryByText(/O risco sai do inventário/)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Excluir risco" })).toBeNull();

    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Criar nova versão do GES" }),
      );
    });
    expect(createGesVersionAction).toHaveBeenCalledWith(GES_ID);
    expect(mockPush).toHaveBeenCalledWith(
      `/ges/${NEW_GES_ID}/edit?version=1&replacedInPgrs=1#riscos`,
    );
    expect(mockRefresh).toHaveBeenCalled();
    expect(deleteRiskFromPgrAction).not.toHaveBeenCalled();
  });

  it("falha ao criar a nova versão aparece no diálogo e não navega", async () => {
    jest.mocked(getRiskDependentsAction).mockResolvedValue({
      ok: true,
      data: {
        assessments: 0,
        controlMeasures: 0,
        activeActionPlans: 0,
        pgrs: [],
        issuedPgrs: ["Empresa Emitida · Obra Sul"],
        gesId: GES_ID,
      },
    });
    jest.mocked(createGesVersionAction).mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Sem permissão para criar a versão." },
    });
    renderExpanded(riskWith({}), false);
    fireEvent.click(screen.getByRole("button", { name: /Excluir risco/ }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Criar nova versão do GES" }),
      );
    });
    expect(
      within(dialog).getByText("Sem permissão para criar a versão. Tente de novo."),
    ).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("confirmar fica desabilitado enquanto as vinculações carregam, para não excluir antes do bloqueio", async () => {
    let resolveDependents: (
      value: Awaited<ReturnType<typeof getRiskDependentsAction>>,
    ) => void = () => undefined;
    jest.mocked(getRiskDependentsAction).mockReturnValue(
      new Promise((resolve) => {
        resolveDependents = resolve;
      }),
    );
    renderExpanded(riskWith({}), false);
    fireEvent.click(screen.getByRole("button", { name: /Excluir risco/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Verificando…" })).toBeDisabled();

    await act(async () => {
      resolveDependents({
        ok: true,
        data: {
          assessments: 0,
          controlMeasures: 0,
          activeActionPlans: 0,
          pgrs: [],
          issuedPgrs: [],
          gesId: GES_ID,
        },
      });
    });
    expect(within(dialog).getByRole("button", { name: "Excluir risco" })).toBeEnabled();
  });

  it("falha ao ler vinculações avisa, não impede a exclusão e o aviso usa os planos que o servidor cancelou", async () => {
    jest.mocked(getRiskDependentsAction).mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "x" },
    });
    jest.mocked(deleteRiskFromPgrAction).mockResolvedValue({
      ok: true,
      data: { id: RISK_ID, cancelledPlans: 2 },
    });
    renderExpanded(riskWith({}), false);
    fireEvent.click(screen.getByRole("button", { name: /Excluir risco/ }));
    expect(
      await screen.findByText("Não foi possível verificar as vinculações."),
    ).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", { name: "Excluir risco" }),
      );
    });
    expect(deleteRiskFromPgrAction).toHaveBeenCalledWith(PGR_ID, RISK_ID);
    expect(screen.getByRole("status")).toHaveTextContent(
      'Risco "Ruído de betoneira" excluído. 2 planos de ação foram cancelados.',
    );
  });
});

describe("inventário — retirar GES deste PGR", () => {
  it("confirma, chama a action e atualiza a página", async () => {
    jest.mocked(removeGesFromPgrAction).mockResolvedValue({
      ok: true,
      data: { gesId: GES_ID },
    });
    render(
      <PgrConsolidatedTab
        consolidated={consolidatedWith(riskWith({}))}
        readOnly={false}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: 'Retirar "GES Fictício" deste PGR' }),
    );
    const dialog = screen.getByRole("dialog", {
      name: 'Retirar "GES Fictício" deste PGR?',
    });
    expect(dialog).toHaveTextContent(
      "O risco deste GES deixa de aparecer no inventário e no documento.",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retirar GES" }));
    });
    expect(removeGesFromPgrAction).toHaveBeenCalledWith(PGR_ID, GES_ID);
    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "GES Fictício foi retirado deste PGR.",
    );
    expect(screen.getByRole("heading", { name: "Inventário de Riscos" })).toHaveFocus();
  });

  it("mostra o erro quando a action falha e não atualiza", async () => {
    jest.mocked(removeGesFromPgrAction).mockResolvedValue({
      ok: false,
      error: { code: "CONFLICT", message: "PGR bloqueado" },
    });
    render(
      <PgrConsolidatedTab
        consolidated={consolidatedWith(riskWith({}))}
        readOnly={false}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: 'Retirar "GES Fictício" deste PGR' }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retirar GES" }));
    });
    expect(await screen.findByText("PGR bloqueado")).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
