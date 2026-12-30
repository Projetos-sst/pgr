/**
 * Emissão do PGR sem ambiguidade (F8 · P7, U-15/G-19) no editor: um CTA primário por estado,
 * só para quem pode executá-lo, e um só na tela (na aba do CTA, o botão do painel é o
 * primário); prévias com selo; histórico das emissões sem ação; progresso pela mesma
 * conferência do painel. Substitui o teste do atalho "Gerar PDF do PGR" (NOB-173), que
 * levava a uma prévia como se fosse o caminho principal. Dados fictícios.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";

import type { Pgr } from "@/shared/domains/pgr/pgr";
import type {
  ConsolidatedRisk,
  PgrConsolidated,
} from "@/shared/domains/pgr/pgr-consolidated";
import type { PgrSignatureView } from "@/shared/domains/pgr/pgr-signature";
import type { PgrEmissionApproval } from "@/shared/domains/pgr/pgr-emission";
import type { PgrReadinessReport } from "@/shared/domains/pgr/pgr-readiness";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn() }),
  usePathname: () => "/pgr/11111111-1111-4111-8111-111111111111",
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("@/shared/server/actions/pgr/pgr", () => ({ publishPgrAction: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/pgr-signature", () => ({
  createPgrSignatureRequestAction: jest.fn(),
  getPgrSignatureViewAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/documents/pdf-batch", () => ({
  enqueuePgrPdfBatchAction: jest.fn(),
}));
jest.mock("@/shared/ui/signature/QrCode", () => ({ QrCode: () => null }));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-basic-info-tab", () => ({
  PgrBasicInfoTab: () => <div>aba identificação</div>,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-ges-tab", () => ({
  PgrGesTab: () => null,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-revisions-tab", () => ({
  PgrRevisionsTab: () => null,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-consolidated-tab", () => ({
  PgrConsolidatedTab: () => null,
}));

import { PgrEditorTabs } from "@/app/(protected)/pgr/[id]/_components/pgr-editor-tabs";
import type { PgrFinalIssueItem } from "@/app/(protected)/pgr/[id]/_components/pgr-documents-tab";

const PGR_ID = "11111111-1111-4111-8111-111111111111";
const REVIEWS = `/pgr/${PGR_ID}/reviews`;

const PGR: Pgr = {
  id: PGR_ID,
  orgId: "org_a",
  companyId: "22222222-2222-4222-8222-222222222222",
  workUnitId: null,
  responsible: "Responsável Fictício",
  registrationType: "not_applicable",
  registrationNumber: null,
  publishedAt: null,
  createdBy: null,
  createdAt: new Date("2026-11-01T12:00:00Z"),
  updatedAt: new Date("2026-11-01T12:00:00Z"),
  issuedAt: "2026-11-01",
  validUntil: "2027-11-01",
};

const READY: PgrReadinessReport = {
  ready: true,
  issues: [],
  blockingCount: 0,
  warningCount: 0,
  notice: "Conferência fictícia.",
  sourceSha256: "a".repeat(64),
};
const BLOCKED: PgrReadinessReport = {
  ...READY,
  ready: false,
  blockingCount: 1,
  issues: [
    {
      code: "responsible",
      severity: "blocking",
      message: "Informe o responsável pelo documento.",
      href: `/pgr/${PGR_ID}`,
      context: "Identificação",
      linkLabel: "Conferir cadastro",
    },
  ],
};

const approval = (over: Partial<PgrEmissionApproval> = {}): PgrEmissionApproval => ({
  status: "not_required",
  canAssign: false,
  canDecide: false,
  hasAuthor: true,
  isAuthor: false,
  currentIssueUpToDate: false,
  ...over,
});

const signature = (state: PgrSignatureView["state"]): PgrSignatureView => ({
  state,
  requestId: null,
  signedAt: null,
  signerName: state === "signed" ? "Responsável Fictício" : null,
  expiresAt: null,
});

type Options = {
  approval?: PgrEmissionApproval | null;
  readiness?: PgrReadinessReport | null;
  signature?: PgrSignatureView;
  isPublished?: boolean;
  finalIssues?: PgrFinalIssueItem[];
  initialTab?: "basic" | "documents" | "signature";
  consolidated?: PgrConsolidated;
};

function renderEditor(options: Options = {}) {
  return render(
    <PgrEditorTabs
      pgrId={PGR_ID}
      pgr={PGR}
      isPublished={options.isPublished ?? false}
      companyName="Acme"
      workUnitName={null}
      gesLinks={[
        {
          id: "l1",
          gesId: "g1",
          gesName: "GES Fictício",
          isPreviousVersion: false,
          createdAt: new Date(),
        },
      ]}
      revisions={[]}
      consolidated={options.consolidated ?? ({ ges: [] } as unknown as PgrConsolidated)}
      signature={options.signature}
      linkedDocuments={[]}
      linkedDocumentsTotal={0}
      technicianDocuments={[]}
      technicianDocumentsTotal={0}
      nr18Checklist={null}
      epiRelation={[]}
      approval={options.approval === undefined ? approval() : options.approval}
      readiness={options.readiness === undefined ? READY : options.readiness}
      finalIssues={options.finalIssues}
      initialTab={options.initialTab ?? "basic"}
    />,
  );
}

const headerCta = () => screen.queryByTestId("pgr-primary-cta");
const primaries = (container: HTMLElement) => container.querySelectorAll(".btn-primary");

beforeEach(() => window.history.replaceState(null, "", "/"));

describe("CTA primário do cabeçalho por estado", () => {
  it.each<[string, Options, string | null]>([
    ["rascunho conferido", {}, "Solicitar assinatura"],
    ["rascunho com pendências", { readiness: BLOCKED }, "Corrigir as pendências"],
    [
      "aprovado sem emissão conferida",
      { approval: approval({ status: "approved" }) },
      "Gerar emissão conferida",
    ],
    [
      "aprovado com emissão conferida",
      { approval: approval({ status: "approved", currentIssueUpToDate: true }) },
      "Solicitar assinatura",
    ],
    ["aguardando assinatura", { signature: signature("pending") }, null],
    ["assinado", { signature: signature("signed") }, "Publicar o PGR"],
    ["publicado", { signature: signature("signed"), isPublished: true }, null],
  ])("%s → %s", (_state, options, label) => {
    const { container } = renderEditor(options);
    if (label) {
      expect(headerCta()).toHaveTextContent(label);
      expect(primaries(container)).toHaveLength(1);
    } else {
      expect(headerCta()).toBeNull();
      expect(primaries(container)).toHaveLength(0);
    }
  });

  it("nunca há o antigo atalho de prévia como CTA primário", () => {
    renderEditor();
    expect(screen.queryByRole("button", { name: "Gerar PDF do PGR" })).toBeNull();
  });
});

describe("aguardando aprovação: o CTA só aparece para quem pode agir", () => {
  it("administrador, sem revisor designado → Designar revisor", () => {
    renderEditor({
      approval: approval({ status: "awaiting_reviewer", canAssign: true }),
    });
    expect(screen.getByRole("link", { name: "Designar revisor" })).toHaveAttribute(
      "href",
      REVIEWS,
    );
  });

  it("revisor designado → Registrar parecer", () => {
    renderEditor({ approval: approval({ status: "awaiting_review", canDecide: true }) });
    expect(screen.getByRole("link", { name: "Registrar parecer" })).toHaveAttribute(
      "href",
      REVIEWS,
    );
  });

  it("colaborador sem papel na aprovação → nenhum CTA, com quem age escrito", () => {
    const { container } = renderEditor({
      approval: approval({ status: "awaiting_review" }),
    });
    expect(headerCta()).toBeNull();
    expect(primaries(container)).toHaveLength(0);
    expect(screen.getByTestId("pgr-header-state")).toHaveTextContent(
      "Aguardando aprovação · revisor designado",
    );
  });

  it("na aba Assinatura, pedir assinatura some e o motivo aparece", () => {
    renderEditor({
      approval: approval({ status: "awaiting_review" }),
      initialTab: "signature",
    });
    expect(screen.queryByRole("button", { name: /Gerar link de assinatura/ })).toBeNull();
    expect(screen.getByTestId("pgr-signature-block")).toHaveTextContent(
      "a assinatura e a emissão conferida esperam o parecer favorável",
    );
  });
});

describe("pedido de assinatura aberto com aprovação desatualizada (revisão P2-1)", () => {
  it("o botão de novo link some e o motivo aparece", () => {
    renderEditor({
      signature: signature("pending"),
      approval: approval({ status: "stale" }),
      initialTab: "signature",
    });
    expect(screen.queryByRole("button", { name: /novo link de assinatura/ })).toBeNull();
    expect(screen.getByTestId("pgr-signature-block")).toHaveTextContent(
      "esperam o parecer favorável",
    );
  });
});

describe("um primário por vez na tela", () => {
  it("rascunho conferido: na aba Assinatura o primário é o botão do painel", () => {
    const { container } = renderEditor({ initialTab: "signature" });
    expect(headerCta()).toBeNull();
    expect(primaries(container)).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Gerar link de assinatura" }).className,
    ).toMatch(/btn-primary/);
  });

  it("o CTA do cabeçalho leva à aba e atualiza ?tab=", () => {
    renderEditor();
    fireEvent.click(screen.getByTestId("pgr-primary-cta"));
    expect(window.location.search).toBe("?tab=signature");
    expect(
      screen.getByRole("button", { name: "Gerar link de assinatura" }),
    ).toBeVisible();
  });

  it("pendências: na aba de conferência, Conferir novamente é o primário", () => {
    const { container } = renderEditor({ readiness: BLOCKED, initialTab: "documents" });
    expect(headerCta()).toBeNull();
    expect(primaries(container)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Conferir novamente" }).className).toMatch(
      /btn-primary/,
    );
    // Com pendência, a geração conferida não aparece; a prévia segue secundária.
    expect(screen.queryByRole("button", { name: /conferid/ })).toBeNull();
    expect(screen.getByTestId("pgr-preview-seal")).toBeInTheDocument();
  });

  it("aprovado: a geração conferida registra a emissão final e é o primário", () => {
    const { container } = renderEditor({
      approval: approval({ status: "approved" }),
      initialTab: "documents",
    });
    expect(primaries(container)).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Gerar emissão conferida (DOCX)" }).className,
    ).toMatch(/btn-primary/);
    expect(
      screen.getByRole("button", { name: "Gerar emissão conferida (PDF)" }).className,
    ).not.toMatch(/btn-primary/);
  });

  it("rascunho sem aprovação exigida: a geração conferida existe, mas é secundária", () => {
    renderEditor({ initialTab: "documents" });
    expect(
      screen.getByRole("button", { name: "Gerar DOCX conferido" }).className,
    ).not.toMatch(/btn-primary/);
  });
});

describe("histórico das emissões conferidas", () => {
  it("substituída e cancelada aparecem com o estado e sem nenhuma ação", () => {
    renderEditor({
      approval: approval({ status: "approved", currentIssueUpToDate: true }),
      initialTab: "documents",
      finalIssues: [
        { id: "i3", status: "current", issuedAt: new Date("2026-12-03T12:00:00Z") },
        { id: "i2", status: "superseded", issuedAt: new Date("2026-12-02T12:00:00Z") },
        { id: "i1", status: "cancelled", issuedAt: new Date("2026-12-01T12:00:00Z") },
      ],
    });
    const timeline = screen.getByRole("list", { name: "Emissões conferidas deste PGR" });
    const items = within(timeline).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Emissão conferida atual");
    expect(items[1]).toHaveTextContent("Substituído");
    expect(items[2]).toHaveTextContent("Histórico · cancelado");
    expect(within(timeline).queryAllByRole("button")).toHaveLength(0);
    expect(within(timeline).queryAllByRole("link")).toHaveLength(0);
  });
});

describe("progresso coerente com a conferência (G-19)", () => {
  const stepper = () => screen.getByRole("navigation", { name: /capítulos do PGR/ });

  it("conta só as etapas obrigatórias que a tela mostra; Revisões é opcional", () => {
    renderEditor({ signature: signature("signed"), isPublished: true });
    expect(screen.getByTestId("pgr-progress")).toHaveTextContent(
      "5 de 5 etapas obrigatórias",
    );
    expect(screen.getByTestId("pgr-progress")).toHaveTextContent("100%");
    expect(within(stepper()).getByRole("button", { name: /Revisões/ })).toHaveTextContent(
      "Opcional",
    );
  });

  it("pendência da Identificação: a etapa e a conferência não ficam concluídas", () => {
    renderEditor({ readiness: BLOCKED });
    // Identificação (pendência) e Conferência (bloqueada) e Assinatura (não publicada) faltam.
    expect(screen.getByTestId("pgr-progress")).toHaveTextContent(
      "2 de 5 etapas obrigatórias",
    );
    expect(
      within(stepper()).getByRole("button", { name: /Conferência e documentos/ }),
    ).toHaveTextContent("1 pendência de preenchimento");
  });

  it("conferência ilegível: nada concluído por ela e o erro aparece", () => {
    renderEditor({ readiness: null });
    expect(screen.getByTestId("pgr-progress")).toHaveTextContent(
      "0 de 5 etapas obrigatórias",
    );
    expect(
      within(screen.getByTestId("pgr-progress")).getByRole("alert"),
    ).toHaveTextContent("Não foi possível conferir o preenchimento agora");
  });
});

describe("contadores de nível de risco", () => {
  // A classe vem da avaliação vigente (`result`), nunca de limite fixo de nível (auditoria
  // final, 29/12): o risco classificado da fixture traz a classe gravada.
  const risk = (
    id: string,
    riskLevel: number | null,
    result: ConsolidatedRisk["result"] = null,
  ): ConsolidatedRisk => ({
    id,
    agentType: "physical",
    description: "Risco fictício",
    hazard: null,
    sources: null,
    propagation: null,
    exposureTime: null,
    possibleInjuries: null,
    noxiousAgentCode: null,
    measurementUnit: null,
    concentrationIntensity: null,
    riskLevel,
    result,
    assessment: null,
    measures: [],
    planCoverage: "not_assessed",
    epis: [],
  });
  const withRisks = (risks: ConsolidatedRisk[]): PgrConsolidated => ({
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
    ges: [{ id: "g1", name: "GES Fictício", risks }],
  });

  it("avisa quantos riscos ficaram fora dos contadores por não ter classificação", () => {
    renderEditor({
      consolidated: withRisks([
        risk("r1", 16, "substantial"),
        risk("r2", null),
        risk("r3", null),
      ]),
    });
    expect(screen.getByText("2 riscos sem classificação")).toBeInTheDocument();
  });

  it("não mostra o aviso quando todos os riscos estão classificados", () => {
    renderEditor({ consolidated: withRisks([risk("r1", 16, "substantial")]) });
    expect(screen.queryByText(/sem classificação/)).toBeNull();
  });
});
