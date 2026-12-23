/**
 * F8 · P11, revisão (P2-1, P2-2, P2-3): três telas cujo seletor vinha da página e, quando a
 * leitura falhava, ficava vazio ou dizia "nenhum". Agora dizem que a leitura falhou
 * (erro ≠ vazio): avaliação ergonômica (campanhas vinculáveis), edição da campanha
 * psicossocial (empresas, unidades, riscos derivados e GES) e revisores do PGR (equipe,
 * com aviso de lista truncada). Dados fictícios.
 */
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { render, screen } from "@testing-library/react";

import NewErgonomicEvaluationPage from "@/app/(protected)/risks/[id]/ergonomic-evaluations/new/page";
import EditErgonomicEvaluationPage from "@/app/(protected)/risks/[id]/ergonomic-evaluations/[evaluationId]/edit/page";
import CampanhaEditorPage from "@/app/(protected)/psychosocial/campaigns/[id]/page";
import ReviewSamplesPage from "@/app/(protected)/pgr/[id]/reviews/page";
import {
  getErgonomicEvaluationAction,
  listLinkableCampaignsAction,
} from "@/shared/server/actions/pgr/ergonomic-evaluations";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import {
  getCampaignAction,
  listCampaignGesOptionsAction,
  listCampaignOptionsAction,
  listDerivedRisksAction,
  listWorkUnitOptionsAction,
} from "@/shared/server/actions/psychosocial/campaigns";
import { listReviewSamplesAction } from "@/shared/server/actions/pgr/document-reviews";
import { getDocumentApprovalAction } from "@/shared/server/actions/pgr/document-approval";
import { listTeamMembers } from "@/shared/server/actions/platform/team";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  notFound: () => {
    throw new Error("notFound");
  },
}));
jest.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "localhost:3000" }),
}));
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/ergonomic-evaluations", () => ({
  getErgonomicEvaluationAction: jest.fn(),
  listLinkableCampaignsAction: jest.fn(),
  createErgonomicEvaluationAction: jest.fn(),
  updateErgonomicEvaluationAction: jest.fn(),
  confirmErgonomicEvaluationAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risk-assessments", () => ({
  confirmRiskAssessmentAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-ergonomic-evaluation-fill", () => ({
  fillErgonomicEvaluationAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({ getRiskAction: jest.fn() }));
jest.mock("@/shared/server/actions/psychosocial/campaigns", () => ({
  getCampaignAction: jest.fn(),
  getCampaignStatsAction: jest.fn(),
  listCampaignGesOptionsAction: jest.fn(),
  listCampaignOptionsAction: jest.fn(),
  listDerivedRisksAction: jest.fn(),
  listWorkUnitOptionsAction: jest.fn(),
  deriveRisksAction: jest.fn(),
  registerRiskInPgrAction: jest.fn(),
}));
jest.mock("@/app/(protected)/psychosocial/campaigns/_components/campaign-form", () => ({
  CampaignForm: () => <form aria-label="Formulário da campanha" />,
}));
jest.mock(
  "@/app/(protected)/psychosocial/campaigns/_components/campaign-controls",
  () => ({
    CampaignControls: () => null,
  }),
);
jest.mock(
  "@/app/(protected)/psychosocial/campaigns/_components/questions-editor",
  () => ({
    QuestionsEditor: () => null,
  }),
);
jest.mock("@/app/(protected)/psychosocial/campaigns/_components/conclude-button", () => ({
  ConcludeButton: () => null,
}));
jest.mock("@/shared/server/actions/pgr/document-reviews", () => ({
  listReviewSamplesAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/document-approval", () => ({
  getDocumentApprovalAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/platform/team", () => ({
  listTeamMembers: jest.fn(),
}));
jest.mock("@/app/(protected)/pgr/[id]/reviews/document-approval-panel", () => ({
  DocumentApprovalPanel: ({ members }: { members: { label: string }[] }) => (
    <ul aria-label="Revisores">
      {members.map((m) => (
        <li key={m.label}>{m.label}</li>
      ))}
    </ul>
  ),
}));
jest.mock("@/app/(protected)/pgr/[id]/reviews/forms", () => ({
  NewSampleForm: () => null,
}));
jest.mock("@/app/(protected)/documents/_components/download-document-button", () => ({
  DownloadDocumentButton: () => null,
}));

const RISK_ID = "a1111111-1111-4111-8111-111111111111";
const EVALUATION_ID = "b2222222-2222-4222-8222-222222222222";
const CAMPAIGN_ID = "c3333333-3333-4333-8333-333333333333";
const LINKED = "d4444444-4444-4444-8444-444444444444";
const failed = { ok: false, error: { code: "INTERNAL", message: "x" } } as const;
const ok = <T,>(data: T) => ({ ok: true, data }) as const;
const params = <T,>(value: T) => Promise.resolve(value);

/** As abas da campanha são Server Components assíncronos aninhados: resolve-os antes do render. */
async function resolveAsync(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolveAsync));
  if (!isValidElement(node)) return node;
  const element = node as ReactElement<{ children?: ReactNode }>;
  if (
    typeof element.type === "function" &&
    element.type.constructor.name === "AsyncFunction"
  ) {
    const component = element.type as (props: unknown) => Promise<ReactNode>;
    return resolveAsync(await component(element.props));
  }
  if (element.props?.children === undefined) return element;
  return cloneElement(element, undefined, await resolveAsync(element.props.children));
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getRiskAction)
    .mockResolvedValue(ok({ id: RISK_ID, description: "Ruído fictício" }) as never);
});

describe("P2-1 — avaliação ergonômica: campanhas vinculáveis", () => {
  it("nova: falha na leitura avisa e não diz que não há campanha encerrada", async () => {
    jest.mocked(listLinkableCampaignsAction).mockResolvedValue(failed as never);
    render(await NewErgonomicEvaluationPage({ params: params({ id: RISK_ID }) }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar as campanhas psicossociais",
    );
    expect(screen.queryByText(/Nenhuma campanha psicossocial encerrada/)).toBeNull();
  });

  it("nova: lista vazia de verdade continua dizendo que não há campanha", async () => {
    jest.mocked(listLinkableCampaignsAction).mockResolvedValue(ok([]) as never);
    render(await NewErgonomicEvaluationPage({ params: params({ id: RISK_ID }) }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByText(/Nenhuma campanha psicossocial encerrada/),
    ).toBeInTheDocument();
  });

  it("edição: com a falha, salvar não desfaz o vínculo já gravado", async () => {
    jest.mocked(listLinkableCampaignsAction).mockResolvedValue(failed as never);
    jest.mocked(getErgonomicEvaluationAction).mockResolvedValue(
      ok({
        id: EVALUATION_ID,
        riskId: RISK_ID,
        assessedAt: "2026-12-01",
        psychosocialCampaignId: LINKED,
      }) as never,
    );
    render(
      await EditErgonomicEvaluationPage({
        params: params({ id: RISK_ID, evaluationId: EVALUATION_ID }),
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar as campanhas psicossociais",
    );
    expect(screen.queryByText(/Nenhuma campanha psicossocial encerrada/)).toBeNull();
    const form = screen.getByLabelText(/^Campanha psicossocial/).closest("form")!;
    expect(new FormData(form).get("psychosocialCampaignId")).toBe(LINKED);
  });
});

describe("P2-2 — edição da campanha psicossocial", () => {
  beforeEach(() => {
    jest.mocked(getCampaignAction).mockResolvedValue(
      ok({
        campaign: {
          id: CAMPAIGN_ID,
          name: "Campanha fictícia",
          status: "draft",
          companyId: null,
          workUnitId: null,
          publicToken: "t",
        },
        questions: [],
      }) as never,
    );
  });

  const renderTab = async (tab: string) =>
    render(
      await resolveAsync(
        await CampanhaEditorPage({
          params: params({ id: CAMPAIGN_ID }),
          searchParams: params({ tab }),
        }),
      ),
    );

  it("Informações: empresas e unidades que falharam são avisadas", async () => {
    jest.mocked(listCampaignOptionsAction).mockResolvedValue(failed as never);
    jest.mocked(listWorkUnitOptionsAction).mockResolvedValue(failed as never);
    await renderTab("informacoes");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar as empresas e as unidades",
    );
  });

  it("Informações: com as listas carregadas, nenhum aviso", async () => {
    jest
      .mocked(listCampaignOptionsAction)
      .mockResolvedValue(ok({ companies: [] }) as never);
    jest.mocked(listWorkUnitOptionsAction).mockResolvedValue(ok([]) as never);
    await renderTab("informacoes");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Riscos: falha nos riscos derivados não vira 'nenhum risco'; falha nos GES é avisada", async () => {
    jest.mocked(listDerivedRisksAction).mockResolvedValue(failed as never);
    jest.mocked(listCampaignGesOptionsAction).mockResolvedValue(failed as never);
    await renderTab("riscos");
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent);
    expect(alerts).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Não foi possível carregar os riscos derivados"),
        expect.stringContaining("Não foi possível carregar os GES"),
      ]),
    );
    expect(screen.queryByText(/Nenhum risco derivado ainda/)).toBeNull();
  });
});

describe("P2-3 — revisores do PGR", () => {
  beforeEach(() => {
    jest
      .mocked(listReviewSamplesAction)
      .mockResolvedValue(ok({ rows: [], total: 0 }) as never);
    jest.mocked(getDocumentApprovalAction).mockResolvedValue(ok({}) as never);
  });

  const renderPage = async () =>
    render(
      await ReviewSamplesPage({
        params: params({ id: RISK_ID }),
        searchParams: params({}),
      }),
    );

  it("falha na leitura da equipe avisa, em vez de lista de revisores vazia em silêncio", async () => {
    jest.mocked(listTeamMembers).mockResolvedValue(failed as never);
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar os membros da equipe",
    );
  });

  it("mais de 100 membros: avisa que a lista de revisores foi truncada", async () => {
    const rows = Array.from({ length: 100 }, (_, n) => ({
      userId: `u${n}`,
      name: `Pessoa ${n}`,
      role: "collaborator",
    }));
    jest.mocked(listTeamMembers).mockResolvedValue(ok({ rows, total: 130 }) as never);
    await renderPage();
    expect(screen.getByRole("status")).toHaveTextContent(
      "A lista de revisores mostra os 100 primeiros membros da equipe, de 130.",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("equipe completa: nenhum aviso", async () => {
    jest.mocked(listTeamMembers).mockResolvedValue(
      ok({
        rows: [{ userId: "u1", name: "Pessoa", role: "owner" }],
        total: 1,
      }) as never,
    );
    await renderPage();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Pessoa")).toBeInTheDocument();
  });
});
