/**
 * Revisão P2-3 da P6, completada na P7: o cabeçalho do PGR nunca diz "Rascunho" por falta de
 * dado. Na P6 o editor não tinha os fatos da aprovação e ficava sem badge fora dos estados de
 * assinatura; na P7 a página carrega a aprovação e a conferência (as mesmas leituras do gate da
 * assinatura e do painel): assinatura e aprovação seguem a regra do hub; com pendência
 * de preenchimento o editor mostra "Em conferência" e o hub, sem a conferência, "Rascunho"
 * (diferença documentada, revisão P2-5). Leitura que falhou → "Não verificado", nunca
 * "Rascunho". Dados fictícios.
 */
import { render, screen } from "@testing-library/react";

import type { Pgr } from "@/shared/domains/pgr/pgr";
import type { PgrConsolidated } from "@/shared/domains/pgr/pgr-consolidated";
import type { PgrSignatureView } from "@/shared/domains/pgr/pgr-signature";
import type { PgrEmissionApproval } from "@/shared/domains/pgr/pgr-emission";
import type { PgrReadinessReport } from "@/shared/domains/pgr/pgr-readiness";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn() }),
  usePathname: () => "/pgr/x",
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
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-readiness-panel", () => ({
  PgrReadinessPanel: () => null,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-basic-info-tab", () => ({
  PgrBasicInfoTab: () => null,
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
import { PgrSignaturePanel } from "@/app/(protected)/pgr/[id]/_components/pgr-signature-panel";

const PGR_ID = "11111111-1111-4111-8111-111111111111";
const PGR: Pgr = {
  id: PGR_ID,
  orgId: "org_a",
  companyId: "22222222-2222-4222-8222-222222222222",
  workUnitId: null,
  responsible: null,
  registrationType: "crea",
  registrationNumber: null,
  publishedAt: null,
  createdBy: null,
  createdAt: new Date("2026-11-01T12:00:00Z"),
  updatedAt: new Date("2026-11-01T12:00:00Z"),
  issuedAt: "2026-11-01",
  validUntil: "2027-11-01",
};

const view = (state: PgrSignatureView["state"]): PgrSignatureView => ({
  state,
  requestId: null,
  signedAt: null,
  signerName: state === "signed" ? "Responsável Fictício" : null,
  expiresAt: null,
});

const READY: PgrReadinessReport = {
  ready: true,
  issues: [],
  blockingCount: 0,
  warningCount: 0,
  notice: "Conferência fictícia.",
  sourceSha256: "a".repeat(64),
};
const NOT_REQUIRED: PgrEmissionApproval = {
  status: "not_required",
  canAssign: false,
  canDecide: false,
  hasAuthor: true,
  isAuthor: false,
  currentIssueUpToDate: false,
};

function renderHeader(
  signature: PgrSignatureView | undefined,
  isPublished = false,
  approval: PgrEmissionApproval | null = null,
  readiness: PgrReadinessReport | null = READY,
) {
  return render(
    <PgrEditorTabs
      pgrId={PGR_ID}
      pgr={PGR}
      isPublished={isPublished}
      companyName="Acme"
      workUnitName={null}
      availableGes={[]}
      gesLinks={[]}
      revisions={[]}
      consolidated={{ ges: [] } as unknown as PgrConsolidated}
      linkedDocuments={[]}
      linkedDocumentsTotal={0}
      technicianDocuments={[]}
      technicianDocumentsTotal={0}
      nr18Checklist={null}
      epiRelation={[]}
      signature={signature}
      approval={approval}
      readiness={readiness}
      initialTab="basic"
    />,
  );
}

describe("cabeçalho do PGR", () => {
  it.each([undefined, view("none"), view("expired"), view("cancelled")])(
    "sem pedido em aberto (%p) e aprovação ilegível: Não verificado, nunca 'Rascunho'",
    (signature) => {
      renderHeader(signature);
      expect(screen.getByTestId("pgr-header-state")).toHaveTextContent("Não verificado");
      expect(screen.getByTestId("pgr-header-situation")).toHaveTextContent(
        "Não foi possível verificar a aprovação",
      );
      expect(screen.queryByText("Rascunho")).toBeNull();
    },
  );

  it("conferência ilegível: Não verificado, nunca 'Rascunho'", () => {
    renderHeader(view("none"), false, NOT_REQUIRED, null);
    expect(screen.getByTestId("pgr-header-state")).toHaveTextContent("Não verificado");
    expect(screen.queryByText("Rascunho")).toBeNull();
  });

  it("com os fatos (aprovação não exigida, conferência sem pendências): Rascunho", () => {
    renderHeader(view("none"), false, NOT_REQUIRED);
    expect(screen.getByTestId("pgr-header-state")).toHaveTextContent("Rascunho");
  });

  it("aprovação exigida sem revisor: Aguardando aprovação · administrador", () => {
    renderHeader(view("none"), false, { ...NOT_REQUIRED, status: "awaiting_reviewer" });
    expect(screen.getByTestId("pgr-header-state")).toHaveTextContent(
      "Aguardando aprovação · administrador do escritório",
    );
  });

  it.each([
    [view("pending"), false, "Aguardando assinatura"],
    [view("signed"), false, "Assinado"],
    [view("signed"), true, "Disponível"],
  ] as const)(
    "estado de assinatura %p, publicado %s → %s",
    (signature, published, text) => {
      renderHeader(signature, published);
      expect(screen.getByTestId("pgr-header-state")).toHaveTextContent(text);
    },
  );
});

describe("painel de assinatura do PGR", () => {
  it.each(["none", "expired", "cancelled"] as const)(
    "pedido %s: sem badge de estado, nunca 'Rascunho'",
    (state) => {
      render(<PgrSignaturePanel pgrId={PGR_ID} signature={view(state)} />);
      expect(screen.queryByTestId("pgr-signature-state")).toBeNull();
      expect(screen.queryByText("Rascunho")).toBeNull();
    },
  );
});
