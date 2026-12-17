/**
 * Tela do prontuário (NOB-155): o médico autorizado vê as observações e os formulários; owner e
 * colaborador veem só o aviso de acesso restrito, sem conteúdo. Dados fictícios.
 */
import { render, screen } from "@testing-library/react";

import ClinicalRecordPage from "@/app/(protected)/health-exams/[id]/clinical-record/page";
import { getHealthExamAction } from "@/shared/server/actions/pgr/health-exams";
import {
  listWorkRestrictionsAction,
  readClinicalRecordAction,
} from "@/shared/server/actions/medicine/clinical-record";
import { listChronicConditionsAction } from "@/shared/server/actions/medicine/chronic-conditions";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn().mockResolvedValue({ role: "collaborator" }),
}));
jest.mock("@/shared/server/actions/pgr/health-exams", () => ({
  getHealthExamAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/medicine/clinical-record", () => ({
  readClinicalRecordAction: jest.fn(),
  listWorkRestrictionsAction: jest.fn(),
  addClinicalNoteAction: jest.fn(),
  recordWorkRestrictionAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/medicine/cat-notices", () => ({
  createCatNoticeAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/medicine/chronic-conditions", () => ({
  listChronicConditionsAction: jest.fn().mockResolvedValue({
    ok: true,
    data: { basis: "examiner", accessUntil: null, conditions: [] },
  }),
  createChronicConditionAction: jest.fn(),
  updateChronicConditionAction: jest.fn(),
  confirmChronicPeriodicityAction: jest.fn(),
}));

const EXAM = "e1111111-1111-4111-8111-111111111111";

beforeEach(() => {
  jest.clearAllMocks();
  (listChronicConditionsAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: { basis: "examiner", accessUntil: null, conditions: [] },
  });
  (getHealthExamAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: { id: EXAM, examType: "periodic", performedAt: "2026-10-20" },
  });
});

async function renderPage() {
  render(await ClinicalRecordPage({ params: Promise.resolve({ id: EXAM }) }));
}

describe("ClinicalRecordPage", () => {
  it("sem vínculo autorizado: aviso de acesso restrito e nenhum formulário", async () => {
    (readClinicalRecordAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "x" },
    });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Acesso restrito");
    expect(screen.queryByLabelText(/Nova observação clínica/)).not.toBeInTheDocument();
    expect(listWorkRestrictionsAction).not.toHaveBeenCalled();
    expect(listChronicConditionsAction).not.toHaveBeenCalled();
    expect(screen.queryByText("Condições crônicas")).not.toBeInTheDocument();
  });

  it("médico autorizado: observações com origem, restrição vigente e formulários", async () => {
    (readClinicalRecordAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        basis: "examiner",
        notes: [
          {
            id: "n2",
            origin: "clinician",
            content: "Observação fictícia do examinador.",
            authorName: "Dr. Examinador Fictício",
            authorRegistration: "70002",
            recordedAt: "2026-10-21T10:00:00.000Z",
          },
          {
            id: "n1",
            origin: "legacy_exam_notes",
            content: "Nota antiga fictícia.",
            authorName: null,
            authorRegistration: null,
            recordedAt: "2026-01-02T10:00:00.000Z",
          },
        ],
      },
    });
    (listWorkRestrictionsAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [
        {
          id: "r1",
          kind: "restriction",
          restriction: "Não levantar cargas acima de 10 kg.",
          authorName: "Dr. Examinador Fictício",
          recordedAt: "2026-10-21T10:00:00.000Z",
        },
      ],
    });
    await renderPage();
    expect(screen.getByRole("note")).toHaveTextContent("médico examinador");
    expect(screen.getByText("Observação fictícia do examinador.")).toBeInTheDocument();
    expect(screen.getByText(/Migrada das antigas observações/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Não levantar cargas acima de 10 kg.",
    );
    expect(screen.getByLabelText(/Nova observação clínica/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Restrição comunicada ao RH/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /restrições deixaram de valer/ }),
    ).toBeInTheDocument();
  });

  it("falha ao ler as restrições: avisa a falha, sem 'nenhuma restrição' nem formulário às cegas", async () => {
    (readClinicalRecordAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { basis: "examiner", notes: [] },
    });
    (listWorkRestrictionsAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "UNKNOWN", message: "Erro inesperado." },
    });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Não foi possível carregar as restrições comunicadas/,
    );
    expect(screen.queryByText("Nenhuma restrição comunicada.")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Restrição comunicada ao RH/)).not.toBeInTheDocument();
  });

  it("médico autorizado: condições crônicas com periodicidade sugerida ainda não confirmada", async () => {
    (readClinicalRecordAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { basis: "coordinator", notes: [] },
    });
    (listWorkRestrictionsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (listChronicConditionsAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        basis: "coordinator",
        accessUntil: null,
        conditions: [
          {
            id: "c1",
            description: "Condição crônica fictícia",
            icd10Code: "I10",
            diagnosedOn: "2020-05-10",
            status: "active",
            notes: null,
            followUpPeriodicity: {
              suggestedMonths: 6,
              confirmed: false,
              confirmedAt: null,
              confirmedByName: null,
              effectiveMonths: null,
            },
            createdByName: "Dra. Coordenadora Fictícia",
            createdAt: "2026-10-21T10:00:00.000Z",
            updatedByName: "Dra. Coordenadora Fictícia",
            updatedAt: "2026-10-21T10:00:00.000Z",
          },
        ],
      },
    });
    await renderPage();
    expect(listChronicConditionsAction).toHaveBeenCalledWith(EXAM);
    expect(
      screen.getByText(/Condição crônica fictícia · CID-10 I10/),
    ).toBeInTheDocument();
    expect(screen.getByText(/ainda sem confirmação médica/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Confirmar a periodicidade de 6 mes/ }),
    ).toBeInTheDocument();
  });

  it("F2b: examinador sem nota própria vê o pedido de registro; com nota, não", async () => {
    (listWorkRestrictionsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (readClinicalRecordAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { basis: "examiner", notes: [], examinerRecordAt: null },
    });
    await renderPage();
    expect(
      screen.getByText(/Registre o atendimento: o ASO não é assinado sem ele/),
    ).toBeInTheDocument();
  });

  it("F2b: com a nota do examinador ou acesso como coordenador, sem o pedido", async () => {
    (listWorkRestrictionsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (readClinicalRecordAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        basis: "examiner",
        notes: [],
        examinerRecordAt: "2026-10-20T12:00:00.000Z",
      },
    });
    await renderPage();
    expect(screen.queryByText(/Registre o atendimento/)).not.toBeInTheDocument();
  });

  it("F2b: coordenador não é cobrado pelo registro do examinador", async () => {
    (listWorkRestrictionsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (readClinicalRecordAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { basis: "coordinator", notes: [], examinerRecordAt: null },
    });
    await renderPage();
    expect(screen.queryByText(/Registre o atendimento/)).not.toBeInTheDocument();
  });

  it("F2c: examinador na janela vê até quando acessa as condições crônicas", async () => {
    (readClinicalRecordAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        basis: "examiner",
        notes: [],
        examinerRecordAt: "2026-10-20T12:00:00.000Z",
      },
    });
    (listWorkRestrictionsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (listChronicConditionsAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { basis: "examiner", accessUntil: "2026-11-19", conditions: [] },
    });
    await renderPage();
    expect(
      screen.getByText(/Seu acesso às condições crônicas termina em 19\/11\/2026/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Registrar condição" }),
    ).toBeInTheDocument();
  });

  it("F2c: coordenador sem aviso de prazo", async () => {
    (readClinicalRecordAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { basis: "coordinator", notes: [], examinerRecordAt: null },
    });
    (listWorkRestrictionsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (listChronicConditionsAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { basis: "coordinator", accessUntil: null, conditions: [] },
    });
    await renderPage();
    expect(
      screen.queryByText(/acesso às condições crônicas termina/),
    ).not.toBeInTheDocument();
  });

  it("F2c: examinador fora da janela vê só o aviso de acesso encerrado, sem lista, contagem nem formulário", async () => {
    (readClinicalRecordAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        basis: "examiner",
        notes: [],
        examinerRecordAt: "2026-10-20T12:00:00.000Z",
      },
    });
    (listWorkRestrictionsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (listChronicConditionsAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: {
        code: "FORBIDDEN",
        message:
          "Acesso às condições crônicas encerrado em 19/11/2026: o médico examinador acessa por 30 dias a partir do seu exame não anulado mais recente deste trabalhador nesta empresa. O coordenador do PCMSO em vigor mantém o acesso.",
      },
    });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Acesso às condições crônicas encerrado em 19\/11\/2026/,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/coordenador do PCMSO em vigor/);
    expect(
      screen.queryByText("Nenhuma condição crônica registrada."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Registrar condição" }),
    ).not.toBeInTheDocument();
  });
});
