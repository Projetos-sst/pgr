/**
 * Editor do PGR abre na aba pedida por `?tab=` (mínimo da P7, adiantado pela P3 para o
 * G-17: a medida criada a partir do Inventário volta ao Inventário). Só chaves da
 * allowlist; chave desconhecida ou aba ainda bloqueada cai na Identificação. Fictício.
 */
import { render, screen } from "@testing-library/react";

import type { Pgr } from "@/shared/domains/pgr/pgr";
import type { PgrConsolidated } from "@/shared/domains/pgr/pgr-consolidated";
import { coverageFixLink } from "@/app/(protected)/pgr/[id]/_components/pgr-consolidated-tab";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/pgr", () => ({ publishPgrAction: jest.fn() }));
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
  PgrRevisionsTab: () => null,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-consolidated-tab", () => ({
  ...jest.requireActual("@/app/(protected)/pgr/[id]/_components/pgr-consolidated-tab"),
  PgrConsolidatedTab: () => <div>aba inventário</div>,
}));
jest.mock("@/app/(protected)/pgr/[id]/_components/pgr-signature-panel", () => ({
  PgrSignaturePanel: () => null,
}));

import { PgrEditorTabs } from "@/app/(protected)/pgr/[id]/_components/pgr-editor-tabs";
import { parsePgrEditorTab } from "@/app/(protected)/pgr/[id]/_components/pgr-editor-tab";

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

function renderEditor(
  initialTab: ReturnType<typeof parsePgrEditorTab>,
  withGes: boolean,
) {
  return render(
    <PgrEditorTabs
      pgrId={PGR_ID}
      pgr={PGR}
      isPublished={false}
      companyName="Acme"
      workUnitName={null}
      availableGes={[]}
      gesLinks={
        withGes
          ? [{ id: "l1", gesId: "g1", gesName: "GES Fictício", createdAt: new Date() }]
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
      initialTab={initialTab}
    />,
  );
}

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
});

describe("Inventário → nova medida", () => {
  it("o returnTo volta para a aba do Inventário", () => {
    const fix = coverageFixLink(
      { id: "r1", planCoverage: "no_measure" } as Parameters<typeof coverageFixLink>[0],
      PGR_ID,
    );
    expect(fix?.href).toBe(
      `/risks/r1/control-measures/new?returnTo=${encodeURIComponent(
        `/pgr/${PGR_ID}?tab=consolidated`,
      )}`,
    );
  });
});
