/**
 * Tela do plano de exames (NOB-150): a coordenadora vinculada vê decisões e aprovação; a equipe
 * vê o rascunho sem controles e o aviso do vínculo; aprovado não tem controles. Dados fictícios.
 */
import { render, screen } from "@testing-library/react";

import ExamPlanPage from "@/app/(protected)/companies/[id]/exam-plan/page";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import {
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
  addExamPlanCriticalActivityAction: jest.fn(),
  removeExamPlanCriticalActivityAction: jest.fn(),
  copyPreviousCriticalActivitiesAction: jest.fn(),
  withdrawPreviousCriticalActivityAction: jest.fn(),
}));

const COMPANY = "c1111111-1111-4111-8111-111111111111";
const PLAN = {
  id: "p1111111-1111-4111-8111-111111111111",
  companyId: COMPANY,
  version: 1,
  status: "draft" as const,
  approvedAt: null,
  approvalNote: null,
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
  ],
  events: [
    {
      id: "e1",
      event: "draft_created",
      actor: "staff",
      createdAt: "2026-11-02T10:00:00.000Z",
    },
  ],
  criticalActivities: [] as {
    id: string;
    exposureGroup: string;
    jobRole: string;
    activityCode: string;
  }[],
  criticalActivityHints: [] as {
    exposureGroup: string;
    jobRole: string | null;
    risks: string[];
  }[],
  previousCriticalActivities: [] as {
    exposureGroup: string;
    jobRole: string;
    activityCode: string;
    gesId: string | null;
    state: "carried" | "withdrawn" | "pending";
    reason: string | null;
  }[],
};

const list = listExamPlansAction as jest.Mock;
const get = getExamPlanAction as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  (getCompanyAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: { razaoSocial: "Empresa Fictícia" },
  });
  list.mockResolvedValue({ ok: true, data: [PLAN] });
});

async function renderPage() {
  render(await ExamPlanPage({ params: Promise.resolve({ id: COMPANY }) }));
}

describe("ExamPlanPage", () => {
  it("coordenadora vinculada vê decisão, acréscimo e aprovação", async () => {
    get.mockResolvedValue({ ok: true, data: { ...PLAN, canDecide: true } });
    await renderPage();
    expect(screen.getByText("Audiometria tonal ocupacional")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Registrar decisão" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Acrescentar exame" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aprovar plano" })).toBeInTheDocument();
  });

  it("atividades críticas (NOB-110): a coordenadora declara e retira no rascunho; dica não bloqueia", async () => {
    get.mockResolvedValue({
      ok: true,
      data: {
        ...PLAN,
        canDecide: true,
        criticalActivities: [
          {
            id: "a1",
            exposureGroup: "Manutenção",
            jobRole: "",
            activityCode: "height_work",
          },
        ],
        criticalActivityHints: [
          { exposureGroup: "Produção", jobRole: null, risks: ["Queda de altura"] },
        ],
      },
    });
    await renderPage();
    expect(
      screen.getByText("Trabalho em altura (NR-35 35.4.4.1)", { selector: "p" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Manutenção · todas as funções/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retirar" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Declarar atividade crítica" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(
      /Produção: .*verifique se há atividade crítica.*Queda de altura/,
    );
    // A dica não bloqueia a aprovação.
    expect(screen.getByRole("button", { name: "Aprovar plano" })).toBeInTheDocument();
  });

  it("atividades críticas: a equipe só lê; plano legado sem declaração não infere nenhuma", async () => {
    get.mockResolvedValue({
      ok: true,
      data: {
        ...PLAN,
        status: "approved" as const,
        approvedAt: "2026-11-02T10:00:00.000Z",
        canDecide: false,
      },
    });
    await renderPage();
    expect(
      screen.getByText("Nenhuma atividade crítica declarada nesta versão."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Declarar atividade crítica" }),
    ).not.toBeInTheDocument();
  });

  it("equipe sem vínculo vê o rascunho, sem controles, e o aviso", async () => {
    get.mockResolvedValue({ ok: true, data: { ...PLAN, canDecide: false } });
    await renderPage();
    expect(screen.getByRole("note")).toHaveTextContent(/Somente o médico coordenador/);
    expect(
      screen.queryByRole("button", { name: "Aprovar plano" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Registrar decisão" }),
    ).not.toBeInTheDocument();
  });

  it("plano aprovado não tem controles e oferece nova versão", async () => {
    const approved = {
      ...PLAN,
      status: "approved" as const,
      approvedAt: "2026-11-02T12:00:00.000Z",
    };
    list.mockResolvedValue({ ok: true, data: [approved] });
    get.mockResolvedValue({ ok: true, data: { ...approved, canDecide: true } });
    await renderPage();
    // F8 · M3: o aprovado é a versão oficial em vigor ("Disponível").
    expect(screen.getByTestId("exam-plan-state")).toHaveTextContent("Disponível");
    expect(
      screen.queryByRole("button", { name: "Aprovar plano" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Preparar rascunho a partir da proposta" }),
    ).toBeInTheDocument();
  });

  it("rascunho sobre riscos que mudaram: sem aprovação, com aviso e novo rascunho; descartado na lista", async () => {
    const discarded = {
      ...PLAN,
      id: "p0000000-0000-4000-8000-000000000000",
      version: 1,
      status: "superseded" as const,
    };
    const stale = { ...PLAN, version: 2 };
    list.mockResolvedValue({ ok: true, data: [stale, discarded] });
    get.mockResolvedValue({
      ok: true,
      data: { ...stale, canDecide: true, basis: "outdated" },
    });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /riscos validados mudaram desde que este rascunho foi preparado/,
    );
    expect(
      screen.queryByRole("button", { name: "Aprovar plano" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Preparar rascunho a partir da proposta" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("exam-plan-state")).toHaveTextContent("Rascunho");
    expect(
      screen.getByRole("img", {
        name: /^Estado do plano de exames versão 1: Histórico · arquivado\./,
      }),
    ).toBeInTheDocument();
  });

  it("atividade crítica da versão anterior: pendente oferece copiar e retirar com motivo", async () => {
    list.mockResolvedValue({ ok: true, data: [PLAN] });
    get.mockResolvedValue({
      ok: true,
      data: {
        ...PLAN,
        canDecide: true,
        previousCriticalActivities: [
          {
            exposureGroup: "Manutenção",
            jobRole: "",
            activityCode: "height_work",
            gesId: null,
            state: "pending",
            reason: null,
          },
          {
            exposureGroup: "Pintura",
            jobRole: "",
            activityCode: "confined_space",
            gesId: null,
            state: "withdrawn",
            reason: "Setor desativado.",
          },
        ],
      },
    });
    await renderPage();
    expect(
      screen.getByText("Atividades críticas da versão aprovada em vigor"),
    ).toBeInTheDocument();
    expect(screen.getByText("Pendente: copie ou retire com motivo.")).toBeInTheDocument();
    expect(screen.getByText("Retirada: Setor desativado.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Copiar atividades críticas da versão anterior",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Retirar da nova versão" }),
    ).toHaveLength(1);
    expect(screen.getByLabelText(/Motivo da retirada/)).toBeInTheDocument();
  });

  it("sem plano, oferece preparar o rascunho; erro do servidor aparece", async () => {
    list.mockResolvedValue({ ok: true, data: [] });
    await renderPage();
    expect(screen.getByText("Nenhum plano preparado ainda.")).toBeInTheDocument();
    list.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Medicina não habilitada para esta empresa." },
    });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Medicina não habilitada");
  });
});
