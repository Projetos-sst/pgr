import { render, screen } from "@testing-library/react";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(async () => undefined),
}));

const mockScreen = jest.fn();
jest.mock("@/shared/server/actions/pgr/psychosocial-evaluation", () => ({
  getPsychosocialScreenAction: (pgrId: string, gesId: string) => mockScreen(pgrId, gesId),
  savePsychosocialEvaluationAction: jest.fn(),
  removePsychosocialEvaluationAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-exemption", () => ({
  declarePgrExemptionAction: jest.fn(),
  revokePgrExemptionAction: jest.fn(),
}));

import { PgrExemptionSection } from "@/app/(protected)/companies/[id]/pgr-exemption/exemption-section";
import PsychosocialEvaluationPage from "@/app/(protected)/pgr/[id]/ges/[gesId]/psychosocial/page";
import type { ExemptionCondition } from "@/shared/domains/exemption/exemption-common";
import type { PsychosocialEvaluationRecord } from "@/shared/domains/pgr/psychosocial-evaluation";
import type { PgrExemptionScreen } from "@/shared/server/pgr/pgr-exemption-core";

const PGR = "11111111-1111-4111-8111-111111111111";
const GES = "11111111-1111-4111-8111-1111111111a2";
const COMPANY = "11111111-1111-4111-8111-1111111111c1";

const record: PsychosocialEvaluationRecord = {
  outcome: "not_identified",
  justification: "Trabalhadores ouvidos em reunião, sem relato de fatores.",
  listeningMethod: "meeting",
  listeningDescription: null,
  campaignId: null,
  campaignName: null,
  confirmedBy: "Pessoa Fictícia, técnica de segurança",
  confirmedOn: "2026-03-10",
  recordedBy: "user_1",
  recordedAt: "2026-03-11T12:00:00.000Z",
};

type ScreenData = {
  risks: { id: string; description: string }[];
  record: PsychosocialEvaluationRecord | null;
  locked: boolean;
};

async function renderPage(data: ScreenData) {
  mockScreen.mockResolvedValue({
    ok: true,
    data: {
      gesId: GES,
      gesName: "GES Fictício",
      status: "missing",
      campaigns: [],
      recordedByName: data.record ? "Pessoa Fictícia" : null,
      ...data,
    },
  });
  const page = await PsychosocialEvaluationPage({
    params: Promise.resolve({ id: PGR, gesId: GES }),
    searchParams: Promise.resolve({}),
  });
  return render(page);
}

const RISK = {
  id: "11111111-1111-4111-8111-1111111111d1",
  description: "Pressão por metas",
};

describe("página da avaliação psicossocial", () => {
  it("sem risco no inventário pergunta se houve relato e oferece os dois caminhos", async () => {
    await renderPage({ risks: [], record: null, locked: false });
    expect(
      screen.getByRole("heading", {
        name: "Os trabalhadores relataram fatores psicossociais?",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Sim: cadastrar risco no inventário" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Não: registrar abaixo" })).toHaveAttribute(
      "href",
      "#nao-identificados",
    );
    expect(screen.getByRole("button", { name: /Salvar avaliação/ })).toBeInTheDocument();
  });

  it("com registro salvo não repete a pergunta e mantém o caminho do inventário", async () => {
    await renderPage({ risks: [], record, locked: false });
    expect(
      screen.queryByRole("heading", {
        name: "Os trabalhadores relataram fatores psicossociais?",
      }),
    ).toBeNull();
    expect(
      screen.getByRole("link", { name: "Cadastrar risco psicossocial neste GES" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Salvar avaliação/ })).toBeInTheDocument();
  });

  it("com risco psicossocial no inventário não oferece registrar 'não identificados'", async () => {
    await renderPage({ risks: [RISK], record: null, locked: false });
    expect(screen.getByText("Identificados no inventário")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Salvar avaliação/ })).toBeNull();
    expect(screen.queryByLabelText(/Justificativa/)).toBeNull();
  });

  it("registro antigo que contradiz o inventário aparece só para excluir", async () => {
    await renderPage({ risks: [RISK], record, locked: false });
    expect(screen.getByText(/contradiz os riscos do inventário/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Excluir o registro de fatores psicossociais não identificados",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Salvar avaliação/ })).toBeNull();
  });

  it("PGR travado avisa no topo e não oferece cadastrar risco, salvar nem excluir", async () => {
    await renderPage({ risks: [], record, locked: true });
    expect(screen.getAllByRole("status")[0]).toHaveTextContent(
      "PGR assinado ou publicado",
    );
    expect(screen.queryByRole("link", { name: /cadastrar risco/i })).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(record.justification)).toBeInTheDocument();
  });

  it("PGR travado sem registro diz que nada foi registrado antes da assinatura", async () => {
    await renderPage({ risks: [], record: null, locked: true });
    expect(
      screen.getByText("Nenhuma avaliação registrada antes da assinatura."),
    ).toBeInTheDocument();
  });

  it("falha de leitura mostra o erro da seção com tentar novamente", async () => {
    mockScreen.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "falhou" },
    });
    const page = await PsychosocialEvaluationPage({
      params: Promise.resolve({ id: PGR, gesId: GES }),
      searchParams: Promise.resolve({}),
    });
    render(page);
    expect(screen.getByRole("alert")).toHaveTextContent("Tentar novamente");
  });
});

const condition = (
  key: ExemptionCondition["key"],
  met: boolean,
  state: string,
): ExemptionCondition => ({ key, label: `Condição ${key}`, state, met });

function view(conditions: ExemptionCondition[]): PgrExemptionScreen {
  return {
    status: "none",
    label: "Sem declaração de dispensa do PGR",
    current: null,
    conditions,
    declared: false,
    reference: "NR-01 1.8.4",
    otherNormsNote: "A dispensa do PGR não afasta as demais normas.",
    riskGrade: 2,
    history: [
      {
        id: "11111111-1111-4111-8111-1111111111e1",
        kind: "revoked",
        companySize: null,
        sizeEvidence: null,
        digitalDeclarationOn: null,
        digitalDeclarationReference: null,
        riskGradeSnapshot: null,
        reason: "Empresa passou a ter grau de risco 3.",
        declaredBy: "user_1",
        declaredByName: "Pessoa Fictícia",
        declaredAt: "2026-03-11T12:00:00.000Z",
      },
    ],
  };
}

describe("seção da dispensa do PGR", () => {
  it("diferencia o que falta declarar do que a empresa não atende", () => {
    render(
      <PgrExemptionSection
        companyId={COMPANY}
        canManage
        result={{
          ok: true,
          data: view([
            condition("size", false, "não declarado"),
            condition("risk_grade", true, "grau de risco 2"),
            condition("exposures", false, "há risco físico no GES Fictício"),
          ]),
        }}
      />,
    );
    expect(screen.getByText("A declarar")).toBeInTheDocument();
    expect(screen.getByText("Não atendida")).toBeInTheDocument();
    expect(screen.getByText("Atendida")).toBeInTheDocument();
  });

  it("não oferece declarar quando a empresa já não se enquadra, e diz por quê", () => {
    render(
      <PgrExemptionSection
        companyId={COMPANY}
        canManage
        result={{
          ok: true,
          data: view([
            condition("size", false, "não declarado"),
            condition("exposures", false, "há risco físico no GES Fictício"),
          ]),
        }}
      />,
    );
    expect(screen.queryByText(/Declarar a dispensa do PGR/)).toBeNull();
    expect(screen.getByRole("note")).toHaveTextContent("há risco físico no GES Fictício");
    expect(screen.getByRole("link", { name: "Ver os GES da empresa" })).toHaveAttribute(
      "href",
      `/ges?companyId=${COMPANY}`,
    );
  });

  it("oferece declarar quando só faltam as condições declaradas pela empresa", () => {
    render(
      <PgrExemptionSection
        companyId={COMPANY}
        canManage
        result={{
          ok: true,
          data: view([
            condition("size", false, "não declarado"),
            condition("exposures", true, "nenhuma exposição"),
          ]),
        }}
      />,
    );
    expect(screen.getByText(/Declarar a dispensa do PGR/)).toBeInTheDocument();
  });

  it("histórico mostra o nome de quem registrou, nunca o id", () => {
    const { container } = render(
      <PgrExemptionSection
        companyId={COMPANY}
        canManage={false}
        result={{ ok: true, data: view([]) }}
      />,
    );
    expect(container).toHaveTextContent("por Pessoa Fictícia");
    expect(container).not.toHaveTextContent("user_1");
  });
});
