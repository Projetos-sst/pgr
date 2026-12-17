/**
 * Tela do relatório analítico (NOB-154): sem relatório anterior, pede o período do primeiro; com
 * relatório, mostra a prévia com aviso, alíneas c/d insuficientes e campo de discussão. Fictício.
 */
import { render, screen } from "@testing-library/react";

import AnalyticalReportPage from "@/app/(protected)/companies/[id]/analytical-report/page";
import AnalyticalReportVersionPage from "@/app/(protected)/companies/[id]/analytical-report/[reportId]/page";
import { analyticalReportView } from "@/shared/domains/medicine/analytical-report-legacy-view";
import { buildActionScheduleView } from "@/shared/domains/medicine/action-schedule";
import { analyticalScheduleAnnex } from "@/shared/domains/medicine/action-schedule-documents";
import { composeAnalyticalReportV5 } from "@/shared/domains/medicine/analytical-report-v5";
import { composeAnalyticalReportV6 } from "@/shared/domains/medicine/analytical-report-v6";
import {
  analyticalCustodyTransfers,
  analyticalRegistration,
  composeAnalyticalReportV7,
} from "@/shared/domains/medicine/analytical-report-v7";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import {
  getAnalyticalReportContextAction,
  getAnalyticalReportViewAction,
  listAnalyticalReportsAction,
  listReportPresentationAction,
} from "@/shared/server/actions/medicine/analytical-reports";
import { cycleScenario } from "../../fixtures/action-schedule-documents";
import {
  multiSectorFixture,
  withHistoryFixture,
} from "../../fixtures/analytical-report-samples";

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
jest.mock("@/shared/server/actions/medicine/analytical-reports", () => ({
  listAnalyticalReportsAction: jest.fn(),
  getAnalyticalReportAction: jest.fn(),
  getAnalyticalReportViewAction: jest.fn(),
  getAnalyticalReportContextAction: jest.fn(),
  generateAnalyticalReportAction: jest.fn(),
  reviseAnalyticalReportAction: jest.fn(),
  listReportPresentationAction: jest.fn(),
  registerReportEventAction: jest.fn(),
  voidReportEventAction: jest.fn(),
}));

const COMPANY = "c1111111-1111-4111-8111-111111111111";
const content = composeAnalyticalReportV5(multiSectorFixture());
const DOC = {
  id: "r1",
  orgId: "org_a",
  companyId: COMPANY,
  version: 1,
  status: "preview",
  periodStart: "2025-11-01",
  periodEnd: "2026-10-31",
  previousReportId: null,
  supersedesReportId: null,
  revisionReason: null,
  schemaVersion: 5,
  authoredByMedicoId: "m1",
  generatedBy: "doctor",
  generatedAt: "2026-11-02T10:00:00.000Z",
  contentSha256: "d".repeat(64),
};
/** Visualização como o servidor devolve (getReportView). */
function viewOf(archived: unknown, over: Record<string, unknown> = {}) {
  const v = analyticalReportView(archived);
  return {
    ok: true,
    data: {
      report: { ...DOC, schemaVersion: v.schemaVersion, ...over },
      schemaVersion: v.schemaVersion,
      content: v.content,
      legacyNotice: v.legacyNotice,
      isLatest: true,
      canRevise: true,
      supersededBy: null,
      presentation: {
        state: "not_finalized",
        cipaSituation: null,
        cipaRequirementMet: false,
        previousVersionPresented: false,
      },
      finalizedAt: null,
      events: [],
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  (getCompanyAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: { razaoSocial: "Empresa Fictícia" },
  });
  (listReportPresentationAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: {
      current: null,
      summary: {
        state: "no_report",
        cipaSituation: null,
        cipaRequirementMet: false,
        previousVersionPresented: false,
      },
      events: [],
    },
  });
});

async function renderPage() {
  render(await AnalyticalReportPage({ params: Promise.resolve({ id: COMPANY }) }));
}

describe("AnalyticalReportPage", () => {
  it("sem relatório anterior, pede o período do primeiro e não mostra discussão", async () => {
    (listAnalyticalReportsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (getAnalyticalReportContextAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { previous: null, suggestedPeriod: null, eligibility: null },
    });
    await renderPage();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nenhum relatório analítico anterior registrado",
    );
    expect(
      screen.queryByLabelText(/Discussão sobre as variações/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Elaborar prévia do relatório" }),
    ).toBeInTheDocument();
  });

  it("relatório v1 arquivado: alínea c continua como informação insuficiente, com a nota", async () => {
    const v1 = {
      ...content,
      schemaVersion: 1,
      items: {
        ...content.items,
        c: {
          status: "insufficient",
          note: "Resultados de exames complementares não são registrados no sistema (v1).",
          reference: "NR-7 7.6.2 c; 7.6.4",
        },
      },
    };
    (listAnalyticalReportsAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [DOC],
    });
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(viewOf(v1));
    (getAnalyticalReportContextAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { previous: null, suggestedPeriod: null, eligibility: null },
    });
    await renderPage();
    expect(
      screen.getByRole("heading", {
        name: "c) Resultados dos exames complementares — Informação insuficiente",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Resultados de exames complementares não são registrados no sistema (v1).",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("table", { name: "Resultados por procedimento" }),
    ).not.toBeInTheDocument();
  });

  it("com relatório v5: conferência, prévia protegida, percentuais com denominador e histórico", async () => {
    (listAnalyticalReportsAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [DOC],
    });
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(viewOf(content));
    (getAnalyticalReportContextAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        previous: {
          id: "r1",
          version: 1,
          periodStart: "2025-11-01",
          periodEnd: "2026-10-31",
        },
        suggestedPeriod: { periodStart: "2026-11-01", periodEnd: "2026-11-02" },
        issues: [{ message: "Período curto (fictício)." }],
        eligibility: { eligible: false, basis: "Grau de risco 3; limite 10." },
        workforce: [
          {
            key: "period_end",
            label: "Ativos no fim do período",
            value: null,
            referenceDate: "2026-11-02",
            note: null,
          },
        ],
        coordinatorChange: { changed: true, basis: "Duas designações (fictício)." },
        totals: {
          clinicalExams: 4,
          unverifiedOrigin: 0,
          complementaryExams: 6,
          clinicalCodeIgnored: 1,
          cats: 0,
        },
      },
    });
    await renderPage();
    expect(screen.getByRole("status")).toHaveTextContent(
      "O próximo começa em 2026-11-01",
    );
    // Conferência: totais e efetivo, sem alínea c; troca de médico pede a declaração.
    const conference = screen.getByRole("region", { name: "Conferência do período" });
    expect(conference).toHaveTextContent(
      "Ativos no fim do período: informação insuficiente",
    );
    expect(conference).toHaveTextContent("Período curto (fictício).");
    // Obrigatório (marcado com "*"; o servidor recusa sem a declaração).
    expect(screen.getByLabelText(/^Situação dos prontuários\s*\*/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Discussão sobre as variações/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Relatório simplificado/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Recorte dos indicadores/)).toHaveValue("ges");
    expect(screen.getByRole("note")).toHaveTextContent(/PRÉVIA/);
    expect(
      screen.getByRole("heading", {
        name: "c) Resultados dos exames complementares — Parcial: só resultados com interpretação registrada",
      }),
    ).toBeInTheDocument();
    const results = screen.getByRole("table", { name: "Resultados por procedimento" });
    // Proteção hierárquica: a audiometria tem grupo protegido → "*" no procedimento.
    expect(results).toHaveTextContent(
      /0281 Audiometria tonal ocupacional\s*35\s*\*\s*\*/,
    );
    expect(results).toHaveTextContent("15,0 % (3 ÷ 20, sobre resultados interpretados)");
    expect(screen.getByText(/ANAMT-RQ-18/)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: "d) Doenças relacionadas ao trabalho — Informação insuficiente",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(`${"d".repeat(64)}`)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Baixar PDF da versão 1" })).toHaveAttribute(
      "href",
      "/api/v1/analytical-reports/r1/pdf",
    );
    expect(screen.getByRole("link", { name: "Ver versão 1" })).toHaveAttribute(
      "href",
      `/companies/${COMPANY}/analytical-report/r1`,
    );
  });

  it("estado vazio do histórico e erro da conferência aparecem por extenso", async () => {
    (listAnalyticalReportsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (getAnalyticalReportContextAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Sem acesso (fictício)." },
    });
    await renderPage();
    expect(screen.getByText(/Nenhuma versão gerada ainda/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Sem acesso (fictício).");
  });

  it("apresentação (NOB-168): CIPA não verificada avisa; medidas ficam como propostas; versão não finalizada pede finalização", async () => {
    (listAnalyticalReportsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (getAnalyticalReportContextAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { message: "x" },
    });
    const event = {
      reportId: "r1",
      reportSha256: "d".repeat(64),
      occurredOn: "2026-11-03",
      modality: null,
      participants: null,
      cipaSituation: null,
      cipaReference: null,
      summary: null,
      measures: null,
      evidenceReference: null,
      note: null,
      voidsId: null,
      voidReason: null,
      recordedBy: "staff",
      recordedAt: "2026-11-03T12:00:00.000Z",
    };
    (listReportPresentationAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        current: {
          id: "r1",
          version: 1,
          periodStart: "2025-11-01",
          periodEnd: "2026-10-31",
          contentSha256: "d".repeat(64),
        },
        summary: {
          state: "presented_and_discussed",
          cipaSituation: "unknown",
          cipaRequirementMet: false,
          previousVersionPresented: false,
        },
        events: [
          {
            ...event,
            id: "e1",
            kind: "finalized",
            occurredOn: null,
            recordedBy: "doctor",
          },
          {
            ...event,
            id: "e2",
            kind: "presented",
            modality: "in_person",
            participants: [{ role: "sst_responsible", name: "Fulana" }],
            cipaSituation: "unknown",
            evidenceReference: "Ata 12",
          },
          {
            ...event,
            id: "e3",
            kind: "discussed",
            participants: [{ role: "pcmso_coordinator" }],
            summary: "Síntese agregada fictícia.",
            measures: [{ description: "Revisar cronograma", dueDate: "2027-02-28" }],
          },
        ],
      },
    });
    await renderPage();
    expect(screen.getByText(/Apresentação e discussão registradas/)).toBeInTheDocument();
    expect(
      screen.getByText(/não é possível declarar a participação da CIPA atendida/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Revisar cronograma · prazo: 2027-02-28 · proposta/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Responsável por SST da organização \(Fulana\)/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Finalizar versão/ }),
    ).not.toBeInTheDocument();
  });
});

describe("AnalyticalReportVersionPage", () => {
  const render2 = async (reportId = "r1") =>
    render(
      await AnalyticalReportVersionPage({
        params: Promise.resolve({ id: COMPANY, reportId }),
      }),
    );

  it("versão mais recente com comparação: retificação disponível e diferença em p.p.", async () => {
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(
      viewOf(composeAnalyticalReportV5(withHistoryFixture()), { previousReportId: "r0" }),
    );
    await render2();
    expect(
      screen.getByRole("heading", { name: /Relatório analítico — versão 1/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("table", { name: /Percentuais da alínea c/ }),
    ).toHaveTextContent("-7,2 p.p.");
    expect(screen.getByText(/Mudança de critério/)).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Motivo da retificação da versão 1 .* \*$/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gerar retificação" })).toBeInTheDocument();
  });

  it("conteúdo v6 (F5b): anexo do cronograma com indicadores e adiamentos; v5 sem anexo", async () => {
    const scenario = cycleScenario("2026-07");
    const annex = analyticalScheduleAnnex({
      period: { periodStart: "2025-11-01", periodEnd: "2026-10-31" },
      referenceDate: "2026-10-31",
      views: [buildActionScheduleView({ ...scenario, asOf: "2026-10-31" })],
      draftCycles: [],
    });
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(
      viewOf(composeAnalyticalReportV6(multiSectorFixture(), annex)),
    );
    await render2();
    const section = screen.getByRole("region", { name: "Anexo do cronograma anual" });
    expect(section).toHaveTextContent("Ciclo 07/2026 a 06/2027");
    expect(
      screen.getByRole("table", { name: "Indicadores até 10/2026" }),
    ).toHaveTextContent(/I1 .*\(\d+ ÷ \d+, sobre /);
    expect(
      screen.getByRole("table", { name: "Observação de adiamentos" }),
    ).toHaveTextContent("Fornecedor EXEMPLO remarcou o material da campanha.");
    expect(section).not.toHaveTextContent(/emp-\d/);
  });

  it("conteúdo v6 sem ciclo cadastrado: situação por extenso; conteúdo v5: sem a seção", async () => {
    const annex = analyticalScheduleAnnex({
      period: { periodStart: "2025-11-01", periodEnd: "2026-10-31" },
      referenceDate: "2026-10-31",
      views: [],
      draftCycles: [],
    });
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(
      viewOf(composeAnalyticalReportV6(multiSectorFixture(), annex)),
    );
    const first = await render2();
    expect(
      screen.getByRole("region", { name: "Anexo do cronograma anual" }),
    ).toHaveTextContent("Situação: ciclo não cadastrado.");
    first.unmount();
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(viewOf(content));
    await render2();
    expect(
      screen.queryByRole("region", { name: "Anexo do cronograma anual" }),
    ).not.toBeInTheDocument();
  });

  it("conteúdo v7 (§13): CAEPF da empresa e termos de transferência do período (data e situação)", async () => {
    const period = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
    const annex = analyticalScheduleAnnex({
      period,
      referenceDate: "2026-10-31",
      views: [],
      draftCycles: [],
    });
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(
      viewOf(
        composeAnalyticalReportV7(multiSectorFixture(), annex, {
          registration: analyticalRegistration({
            registrationType: "caepf",
            cnpj: null,
            caepf: "12345678901234",
          }),
          custodyTransfers: analyticalCustodyTransfers(period, [
            { transferOn: "2026-03-10", status: "accepted_with_reservations" },
          ]),
        }),
      ),
    );
    const first = await render2();
    expect(screen.getByText(/CAEPF 12345678901234\./)).toBeInTheDocument();
    expect(
      screen.getByText(/Termos de transferência de prontuários no período/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Termo de 10/03/2026 · Aceito com ressalvas"),
    ).toBeInTheDocument();
    first.unmount();
    // v6: sem a referência e sem a inscrição na tela (como antes).
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(
      viewOf(composeAnalyticalReportV6(multiSectorFixture(), annex)),
    );
    await render2();
    expect(
      screen.queryByText(/Termos de transferência de prontuários no período/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/CAEPF/)).not.toBeInTheDocument();
  });

  it("conteúdo v7 com CNPJ: com a máscara, inclusive o alfanumérico (revisão F6, P3)", async () => {
    const period = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
    const annex = analyticalScheduleAnnex({
      period,
      referenceDate: "2026-10-31",
      views: [],
      draftCycles: [],
    });
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(
      viewOf(
        composeAnalyticalReportV7(multiSectorFixture(), annex, {
          registration: analyticalRegistration({
            registrationType: "cnpj",
            cnpj: "12ABC34501DE35",
            caepf: null,
          }),
          custodyTransfers: analyticalCustodyTransfers(period, []),
        }),
      ),
    );
    await render2();
    expect(screen.getByText(/CNPJ 12\.ABC\.345\/01DE-35\./)).toBeInTheDocument();
  });

  it("versão mais recente para quem não é o coordenador: sem o formulário de retificação", async () => {
    const view = viewOf(composeAnalyticalReportV5(withHistoryFixture()), {
      previousReportId: "r0",
    });
    view.data = { ...view.data, canRevise: false } as never;
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(view);
    await render2();
    expect(
      screen.getByRole("heading", { name: /Relatório analítico — versão 1/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Gerar retificação" }),
    ).not.toBeInTheDocument();
  });

  it("versão v3 substituída: aviso de legado e de substituição, sem retificação", async () => {
    const v3 = {
      schemaVersion: 3,
      notice: "PRÉVIA (fictícia)",
      period: { start: "2024-11-01", end: "2025-10-31" },
      items: {
        c: {
          status: "partial",
          altered: "*",
          normal: 9,
          withoutInterpretation: 0,
          resultPending: 0,
          byProcedure: [
            {
              procedureCode: "0281",
              description: "Audiometria",
              performed: 10,
              altered: "<3",
              normal: "*",
              withoutInterpretation: 0,
              resultPending: 0,
            },
          ],
        },
      },
    };
    const view = viewOf(v3);
    view.data = {
      ...view.data,
      isLatest: false,
      canRevise: false,
      supersededBy: { id: "r2", version: 2 },
    } as never;
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(view);
    await render2();
    expect(screen.getByText(/regra de proteção anterior \(v3\)/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver a versão 2" })).toBeInTheDocument();
    expect(
      screen.getByRole("table", { name: "Resultados por procedimento" }),
    ).toHaveTextContent(/0281 Audiometria\s*10\s*\*\s*\*/);
    expect(
      screen.queryByRole("button", { name: "Gerar retificação" }),
    ).not.toBeInTheDocument();
  });

  it("versão de outra empresa ou inexistente → não encontrada", async () => {
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue(
      viewOf(content, { companyId: "c2222222-2222-4222-8222-222222222222" }),
    );
    await expect(render2()).rejects.toThrow("NEXT_NOT_FOUND");
    (getAnalyticalReportViewAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "NOT_FOUND", message: "x" },
    });
    await expect(render2()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
