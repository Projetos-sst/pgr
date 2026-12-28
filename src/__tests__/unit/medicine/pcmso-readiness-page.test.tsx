/**
 * Tela da conferência do PCMSO (NOB-148): agrupa pendências, etapas inexistentes e avisos;
 * nunca afirma que o PCMSO está pronto com etapa inexistente; sem botão de gerar. Campanhas de
 * saúde (NOB-108) são aviso, com link para o cadastro. Dados fictícios.
 */
import { render, screen } from "@testing-library/react";

import PcmsoReadinessPage from "@/app/(protected)/companies/[id]/pcmso-readiness/page";
import { buildExamProposal } from "@/shared/domains/medicine/exam-proposal";
import { checkPcmsoReadiness } from "@/shared/domains/medicine/pcmso-readiness";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import { getPcmsoReadinessAction } from "@/shared/server/actions/medicine/pcmso-readiness";
import { getPcmsoExemptionAction } from "@/shared/server/actions/medicine/pcmso-exemption";
import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { pcmsoExemptionState } from "@/shared/domains/medicine/pcmso-exemption";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useRouter: () => ({ refresh: jest.fn() }),
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn().mockResolvedValue({ role: "owner" }),
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  getCompanyAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/medicine/pcmso-readiness", () => ({
  getPcmsoReadinessAction: jest.fn(),
}));
// NOB-110 (F6c1): a seção da dispensa lê a própria action (Server Action com `next/cache`), mockada
// como as demais actions desta página: a tela é testada pelo contrato `ActionResult`.
jest.mock("@/shared/server/actions/medicine/pcmso-exemption", () => ({
  getPcmsoExemptionAction: jest.fn(),
  declarePcmsoExemptionAction: jest.fn(),
  revokePcmsoExemptionAction: jest.fn(),
}));

const COMPANY = "c1111111-1111-4111-8111-111111111111";
const getCompany = getCompanyAction as jest.Mock;
const getReadiness = getPcmsoReadinessAction as jest.Mock;
const getExemption = getPcmsoExemptionAction as jest.Mock;
const noExemption = {
  ...pcmsoExemptionState({
    events: [],
    riskGrade: 3,
    exposures: null,
    today: "2026-12-14",
  }),
  history: [],
  riskGrade: 3,
};

beforeEach(() => {
  jest.clearAllMocks();
  (requireOfficeStaffPage as jest.Mock).mockResolvedValue({ role: "owner" });
  getCompany.mockResolvedValue({ ok: true, data: { razaoSocial: "Empresa Fictícia" } });
  getExemption.mockResolvedValue({ ok: true, data: noExemption });
});

async function renderPage() {
  render(await PcmsoReadinessPage({ params: Promise.resolve({ id: COMPANY }) }));
}

describe("PcmsoReadinessPage", () => {
  it("mostra pendências com link, etapas inexistentes e o resumo, sem botão", async () => {
    getReadiness.mockResolvedValue({
      ok: true,
      data: checkPcmsoReadiness({
        companyId: COMPANY,
        company: {
          razaoSocial: "Empresa Fictícia",
          cnpj: "11222333000181",
          cnae: null,
          mainActivity: "Construção",
          riskGrade: 3,
        },
        activeEmployees: 3,
        coordinator: null,
        proposal: buildExamProposal([]),
        usableRisks: [],
        activePhysicians: 1,
        examPlan: { approved: null, draftVersion: null },
        interpretationCriteriaMissing: null,
        analyticalReport: null,
        healthCampaigns: { cycleStart: "2026-12-01", cycleEnd: "2027-11-30", planned: 0 },
      }),
    });
    await renderPage();
    expect(
      screen.getByText("O PCMSO ainda não pode ser gerado: 4 pendência(s) e 2 aviso(s)."),
    ).toHaveAttribute("role", "status");
    expect(
      screen.getByRole("heading", { name: "Pendências que impedem a geração (4)" }),
    ).toBeInTheDocument();
    // NOB-108: campanhas de saúde deixaram de ser etapa inexistente; viram aviso, com link.
    expect(
      screen.queryByRole("heading", { name: /Etapas que o sistema ainda não tem/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Nenhuma campanha ou ação de saúde planejada para o ciclo/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Campanhas de saúde da empresa/ }),
    ).toHaveAttribute("href", `/companies/${COMPANY}/health-campaigns`);
    expect(
      screen.getByText("Designe o médico responsável pelo PCMSO da empresa."),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Corrigir" })[0]).toHaveAttribute(
      "href",
      `/companies/${COMPANY}/edit`,
    );
    // Nenhum botão de gerar, aprovar ou assinar o PCMSO (os da dispensa são outro assunto).
    expect(screen.queryByRole("button", { name: /gerar|aprovar|assinar/i })).toBeNull();
  });

  describe("dispensa do PCMSO (NOB-110 F6c1)", () => {
    beforeEach(() =>
      getReadiness.mockResolvedValue({
        ok: true,
        data: {
          items: [],
          counts: { blocking: 0, warning: 0, not_available: 0 },
          ready: true,
        },
      }),
    );

    it("owner vê as condições, o histórico vazio e o formulário de declarar", async () => {
      await renderPage();
      expect(
        screen.getByText("Sem declaração de dispensa: a empresa é obrigada ao PCMSO."),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("list", { name: "Condições do NR-01 1.8.6" }),
      ).toHaveTextContent("Não confirmada · Porte MEI, ME ou EPP");
      expect(
        screen.getByText("Nenhuma declaração registrada: a empresa é obrigada ao PCMSO."),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Registrar declaração" }),
      ).toBeInTheDocument();
    });

    it("colaborador não vê declarar nem revogar", async () => {
      (requireOfficeStaffPage as jest.Mock).mockResolvedValue({ role: "collaborator" });
      await renderPage();
      expect(screen.queryByRole("button", { name: "Registrar declaração" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Revogar declaração" })).toBeNull();
      expect(screen.getByRole("note")).toHaveTextContent(
        "só o responsável pelo escritório",
      );
    });

    it("erro da leitura da dispensa aparece como erro, nunca como vazio", async () => {
      getExemption.mockResolvedValue({
        ok: false,
        error: {
          code: "FORBIDDEN",
          message: "Serviço não habilitado para esta empresa.",
        },
      });
      await renderPage();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Não foi possível conferir a dispensa do PCMSO: Serviço não habilitado",
      );
      expect(screen.queryByText(/Nenhuma declaração registrada/)).toBeNull();
    });
  });

  it("erro do servidor (ex.: sem Medicina) aparece como alerta", async () => {
    getReadiness.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Medicina não habilitada para esta empresa." },
    });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Medicina não habilitada");
  });

  it("empresa de outro tenant cai no notFound sem consultar a conferência", async () => {
    getCompany.mockResolvedValue({
      ok: false,
      error: { code: "NOT_FOUND", message: "x" },
    });
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(getReadiness).not.toHaveBeenCalled();
  });
});
