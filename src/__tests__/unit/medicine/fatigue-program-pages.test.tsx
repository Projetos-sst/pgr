/**
 * Telas do programa de fadiga (NOB-142): o escritório vê situação e agregados (com "grupo
 * insuficiente" e detalhamento oculto), sem formulário de configuração; o coordenador vê o
 * formulário; a área clínica mostra a recusa do servidor sem dado individual. Fictício.
 */
import { render, screen } from "@testing-library/react";

import FatigueProgramPage from "@/app/(protected)/companies/[id]/fatigue-program/page";
import FatigueCheckinsPage from "@/app/(protected)/companies/[id]/fatigue-program/checkins/page";
import { FATIGUE_EMPTY_QUESTIONNAIRE_HELP } from "@/shared/domains/medicine/fatigue-program";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import {
  getFatigueAggregatesAction,
  getFatigueCheckinContextAction,
  getFatigueProgramAction,
  listFatigueCheckinsAction,
  listFatigueVersionsAction,
} from "@/shared/server/actions/medicine/fatigue-program";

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
jest.mock("@/shared/server/actions/medicine/fatigue-program", () => ({
  getFatigueProgramAction: jest.fn(),
  listFatigueVersionsAction: jest.fn(),
  getFatigueAggregatesAction: jest.fn(),
  getFatigueCheckinContextAction: jest.fn(),
  listFatigueCheckinsAction: jest.fn(),
  saveFatigueProgramAction: jest.fn(),
  createFatigueDraftAction: jest.fn(),
  replaceFatigueDraftAction: jest.fn(),
  deleteFatigueDraftAction: jest.fn(),
  publishFatigueVersionAction: jest.fn(),
  createFatigueCheckinAction: jest.fn(),
}));

const COMPANY = "c1111111-1111-4111-8111-111111111111";
const program = {
  id: "p1",
  companyId: COMPANY,
  enabled: true,
  objective: "Objetivo fictício",
  scope: "company",
  targetGesIds: [],
  periodStart: "2026-01-01",
  periodEnd: null,
  minGroupSize: 5,
  responsibleMedicoId: "m1",
  responsibleName: "Dra. Coordenadora Fictícia",
  updatedAt: "2026-02-01T12:00:00.000Z",
};

beforeEach(() => {
  jest.clearAllMocks();
  (getCompanyAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: { razaoSocial: "Empresa Fictícia" },
  });
  (listFatigueVersionsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
});

const renderProgram = async () =>
  render(
    await FatigueProgramPage({
      params: Promise.resolve({ id: COMPANY }),
      searchParams: Promise.resolve({}),
    }),
  );

describe("FatigueProgramPage", () => {
  it("sem programa: escritório vê a situação e a ajuda do questionário vazio, sem formulário", async () => {
    (getFatigueProgramAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { program: null, canConfigure: false, ges: [] },
    });
    (getFatigueAggregatesAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        program: null,
        months: [],
        month: null,
        minGroupSize: null,
        graceDays: 5,
        questions: [],
      },
    });
    await renderProgram();
    expect(screen.getByText(/Programa ainda não configurado/)).toBeInTheDocument();
    expect(screen.getByText(FATIGUE_EMPTY_QUESTIONNAIRE_HELP)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Salvar programa/ }),
    ).not.toBeInTheDocument();
  });

  it("agregados de mês fechado: números só das células visíveis, homogeneidade e grupos sem nome; coordenador configura", async () => {
    (getFatigueProgramAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { program, canConfigure: true, ges: [] },
    });
    (getFatigueAggregatesAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        program,
        months: ["2026-04", "2026-03"],
        month: "2026-04",
        minGroupSize: 5,
        graceDays: 5,
        questions: [
          {
            questionId: "q1",
            version: 1,
            position: 1,
            kind: "yes_no",
            text: "Pergunta fictícia",
            company: {
              group: "company",
              gesId: null,
              label: "Empresa (total)",
              status: "ok",
              workers: 8,
              stats: { kind: "yes_no", yes: 5, no: 3 },
            },
            breakdown: [
              {
                group: "ges",
                gesId: "g1",
                label: "GES Fictício",
                status: "withheld",
                workers: null,
                stats: null,
              },
              {
                group: "others",
                gesId: null,
                label: "Outros grupos (insuficiente)",
                status: "insufficient",
                workers: null,
                stats: null,
              },
            ],
          },
          {
            questionId: "q2",
            version: 1,
            position: 2,
            kind: "yes_no",
            text: "Outra pergunta fictícia",
            company: {
              group: "company",
              gesId: null,
              label: "Empresa (total)",
              status: "homogeneous",
              workers: 8,
              stats: null,
            },
            breakdown: [],
          },
        ],
      },
    });
    await renderProgram();
    expect(screen.getByText(/sim 5 · não 3/)).toBeInTheDocument();
    expect(screen.getByText(/Outros grupos \(insuficiente\)/)).toBeInTheDocument();
    expect(screen.getByText("grupo insuficiente")).toBeInTheDocument();
    expect(screen.getByText(/oculto para não permitir dedução/)).toBeInTheDocument();
    expect(screen.getByText(/respostas homogêneas — oculto/)).toBeInTheDocument();
    expect(screen.getByText(/registros fora do prazo não entram/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /março de 2026/ })).toHaveAttribute(
      "href",
      `/companies/${COMPANY}/fatigue-program?month=2026-03`,
    );
    expect(screen.getByRole("button", { name: /Salvar programa/ })).toBeInTheDocument();
    expect(screen.queryByText(/fatigad/i)).not.toBeInTheDocument();
  });
});

describe("FatigueCheckinsPage", () => {
  it("conta sem acesso clínico vê só a recusa do servidor", async () => {
    (getFatigueCheckinContextAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Só a equipe de saúde." },
    });
    render(await FatigueCheckinsPage({ params: Promise.resolve({ id: COMPANY }) }));
    expect(screen.getByRole("alert")).toHaveTextContent("Só a equipe de saúde.");
    expect(listFatigueCheckinsAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("equipe de saúde vê o formulário com as perguntas publicadas e os check-ins", async () => {
    (getFatigueCheckinContextAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        basis: "coordinator",
        program,
        version: {
          id: "v1",
          version: 1,
          status: "published",
          questions: [
            {
              id: "q1",
              position: 1,
              kind: "hours",
              text: "Horas fictícias",
              sourceNote: null,
            },
          ],
        },
        employees: [{ id: "e1", name: "Trabalhador Fictício", gesId: null }],
      },
    });
    (listFatigueCheckinsAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        basis: "coordinator",
        checkins: [
          {
            id: "c1",
            employeeId: "e1",
            employeeName: "Trabalhador Fictício",
            checkinDate: "2026-03-10",
            channel: "health_team",
            version: 1,
            versionId: "v1",
            supersedesId: null,
            supersededById: null,
            recordedByName: "Dra. Coordenadora Fictícia",
            recordedAt: "2026-03-10T15:00:00.000Z",
            answers: [
              {
                questionId: "q1",
                position: 1,
                kind: "hours",
                text: "Horas fictícias",
                value: 6.5,
              },
            ],
          },
        ],
      },
    });
    render(await FatigueCheckinsPage({ params: Promise.resolve({ id: COMPANY }) }));
    expect(
      screen.getByRole("button", { name: "Registrar check-in" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/1\. Horas fictícias: 6,5/)).toBeInTheDocument();
    expect(screen.getByText(/Equipe de saúde/)).toBeInTheDocument();
  });
});
