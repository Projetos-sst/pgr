/**
 * Aba do editor do PGR na URL (G-18). A P3 adiantou o mínimo (abrir na aba de `?tab=`); a P7
 * completa: cada clique reescreve `?tab=` com `history.replaceState` (sem nova renderização no
 * servidor, sem rolar e sem empilhar entradas — o "voltar" sai do editor), e a aba acompanha
 * quando a URL muda por fora (link com `?tab=`, voltar/avançar). Só chaves da allowlist; chave
 * desconhecida ou aba ainda bloqueada cai na Identificação. Fictício.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";

import type { Pgr } from "@/shared/domains/pgr/pgr";
import type { PgrConsolidated } from "@/shared/domains/pgr/pgr-consolidated";
import type { PgrReadinessReport } from "@/shared/domains/pgr/pgr-readiness";
import { coverageFixLink } from "@/app/(protected)/pgr/[id]/_components/risk-actions";

let mockSearch = new URLSearchParams();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn() }),
  usePathname: () => "/pgr/11111111-1111-4111-8111-111111111111",
  useSearchParams: () => mockSearch,
}));
jest.mock("@/shared/server/actions/pgr/pgr", () => ({ publishPgrAction: jest.fn() }));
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
jest.mock("@/shared/server/actions/documents/pdf-batch", () => ({
  enqueuePgrPdfBatchAction: jest.fn(),
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-readiness-panel", () => ({
  PgrReadinessPanel: () => null,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-basic-info-tab", () => ({
  PgrBasicInfoTab: () => <div>aba identificação</div>,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-ges-tab", () => ({
  PgrGesTab: () => <div>aba ges</div>,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-revisions-tab", () => ({
  PgrRevisionsTab: () => <div>aba revisões</div>,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-consolidated-tab", () => ({
  ...jest.requireActual("@/app/(protected)/pgr/[id]/_components/pgr-consolidated-tab"),
  PgrConsolidatedTab: () => <div>aba inventário</div>,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-signature-panel", () => ({
  PgrSignaturePanel: () => null,
}));

import { PgrEditorTabs } from "@/app/(protected)/pgr/[id]/_components/pgr-editor-tabs";
import {
  parseOpenRiskId,
  parsePgrEditorTab,
} from "@/app/(protected)/pgr/[id]/_components/pgr-editor-tab";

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

const READY: PgrReadinessReport = {
  ready: true,
  issues: [],
  blockingCount: 0,
  warningCount: 0,
  notice: "Conferência fictícia.",
  sourceSha256: "a".repeat(64),
};

function editor(initialTab: ReturnType<typeof parsePgrEditorTab>, withGes: boolean) {
  return (
    <PgrEditorTabs
      pgrId={PGR_ID}
      pgr={PGR}
      isPublished={false}
      companyName="Acme"
      workUnitName={null}
      gesLinks={
        withGes
          ? [
              {
                id: "l1",
                gesId: "g1",
                gesName: "GES Fictício",
                isPreviousVersion: false,
                createdAt: new Date(),
              },
            ]
          : []
      }
      revisions={[]}
      consolidated={{ ges: [] } as unknown as PgrConsolidated}
      linkedDocuments={[]}
      linkedDocumentsTotal={0}
      technicianDocuments={[]}
      technicianDocumentsTotal={0}
      nr18Checklist={null}
      epiRelation={[]}
      approval={{
        status: "not_required",
        canAssign: false,
        canDecide: false,
        hasAuthor: true,
        isAuthor: false,
        currentIssueUpToDate: false,
      }}
      readiness={READY}
      initialTab={initialTab}
    />
  );
}

const renderEditor = (
  initialTab: ReturnType<typeof parsePgrEditorTab>,
  withGes: boolean,
) => render(editor(initialTab, withGes));

const stepButton = (name: RegExp) =>
  within(screen.getByRole("navigation", { name: /capítulos do PGR/ })).getByRole(
    "button",
    { name },
  );

beforeEach(() => {
  mockSearch = new URLSearchParams();
  window.history.replaceState(null, "", "/");
});

describe("parseOpenRiskId", () => {
  it("aceita só um id de risco válido vindo da URL", () => {
    expect(parseOpenRiskId("11111111-1111-1111-1111-1111111111d1")).toBe(
      "11111111-1111-1111-1111-1111111111d1",
    );
    expect(parseOpenRiskId("<script>")).toBeUndefined();
    expect(parseOpenRiskId(["11111111-1111-1111-1111-1111111111d1"])).toBeUndefined();
    expect(parseOpenRiskId(undefined)).toBeUndefined();
  });
});

describe("parsePgrEditorTab", () => {
  it.each(["basic", "ges", "consolidated", "revisions", "signature", "documents"])(
    "aceita %s",
    (tab) => {
      expect(parsePgrEditorTab(tab)).toBe(tab);
    },
  );

  it.each([undefined, "", "admin", "Consolidated", ["consolidated"], 3])(
    "recusa %p e cai em basic",
    (tab) => {
      expect(parsePgrEditorTab(tab)).toBe("basic");
    },
  );
});

describe("PgrEditorTabs × ?tab=", () => {
  it("abre no Inventário quando pedido e liberado", () => {
    renderEditor("consolidated", true);
    expect(screen.getByText("aba inventário")).toBeInTheDocument();
    expect(screen.queryByText("aba identificação")).toBeNull();
  });

  it("aba pedida ainda bloqueada (sem GES vinculado) cai na Identificação", () => {
    renderEditor("consolidated", false);
    expect(screen.getByText("aba identificação")).toBeInTheDocument();
    expect(screen.queryByText("aba inventário")).toBeNull();
  });

  it("sem ?tab=, continua abrindo na Identificação", () => {
    renderEditor("basic", true);
    expect(screen.getByText("aba identificação")).toBeInTheDocument();
  });

  it("o clique na aba troca o conteúdo e reescreve ?tab= sem empilhar histórico", () => {
    const replace = jest.spyOn(window.history, "replaceState");
    const push = jest.spyOn(window.history, "pushState");
    const before = window.history.length;
    renderEditor("basic", true);

    fireEvent.click(stepButton(/Vínculos de GES/));

    expect(screen.getByText("aba ges")).toBeInTheDocument();
    expect(window.location.pathname).toBe(`/pgr/${PGR_ID}`);
    expect(window.location.search).toBe("?tab=ges");
    expect(replace).toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(window.history.length).toBe(before);
    expect(stepButton(/Vínculos de GES/)).toHaveAttribute("aria-current", "step");

    // O rodapé "Próxima etapa" também passa pela URL.
    fireEvent.click(screen.getByRole("button", { name: /Próxima etapa: Inventário/ }));
    expect(screen.getByText("aba inventário")).toBeInTheDocument();
    expect(window.location.search).toBe("?tab=consolidated");
    replace.mockRestore();
    push.mockRestore();
  });

  it("aba bloqueada não muda a URL: explica o que falta", () => {
    renderEditor("basic", false);
    fireEvent.click(stepButton(/Inventário de Riscos/));
    expect(screen.getByRole("alert")).toHaveTextContent("Vincule ao menos um GES");
    expect(window.location.search).toBe("");
    expect(screen.getByText("aba identificação")).toBeInTheDocument();
  });

  it("a aba acompanha a URL quando ela muda por fora (voltar/avançar, link com ?tab=)", () => {
    const { rerender } = renderEditor("basic", true);
    expect(screen.getByText("aba identificação")).toBeInTheDocument();

    mockSearch = new URLSearchParams("tab=revisions");
    rerender(editor("basic", true));
    expect(screen.getByText("aba revisões")).toBeInTheDocument();

    mockSearch = new URLSearchParams("tab=desconhecida");
    rerender(editor("basic", true));
    expect(screen.getByText("aba identificação")).toBeInTheDocument();
  });

  it("URL sem ?tab= (ex.: link de pendência para /pgr/{id}) volta à Identificação (revisão P2-2)", () => {
    mockSearch = new URLSearchParams("tab=revisions");
    const { rerender } = renderEditor("revisions", true);
    expect(screen.getByText("aba revisões")).toBeInTheDocument();

    mockSearch = new URLSearchParams();
    rerender(editor("revisions", true));
    expect(screen.getByText("aba identificação")).toBeInTheDocument();
  });
});

describe("Inventário → nova medida", () => {
  it("o returnTo volta para a aba do Inventário", () => {
    const fix = coverageFixLink(
      { id: "r1", planCoverage: "no_measure" } as Parameters<typeof coverageFixLink>[0],
      PGR_ID,
    );
    expect(fix?.href).toBe(
      `/risks/r1/control-measures/new?returnTo=${encodeURIComponent(
        `/pgr/${PGR_ID}?tab=consolidated&risk=r1`,
      )}`,
    );
  });
});
