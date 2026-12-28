const mockRouter = { refresh: jest.fn(), push: jest.fn() };
let mockSearchParams = new URLSearchParams();

jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => mockSearchParams,
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: jest.fn(),
  removeGesFromPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  searchGesOptionsAction: jest.fn(),
}));
import { render, screen } from "@testing-library/react";

import type { PgrGesLinkItem } from "@/shared/domains/pgr/pgr-ges";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";

import { PgrGesTab } from "../pgr-ges-tab";

const PGR_ID = "11111111-1111-4111-8111-111111111111";
const COMPANY_ID = "22222222-2222-4222-8222-222222222222";

const LINKS: PgrGesLinkItem[] = [
  {
    id: "l1",
    gesId: "g1",
    gesName: "Soldagem Fictícia",
    isPreviousVersion: false,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  },
];

function renderTab(
  props: { links?: typeof LINKS; readOnly?: boolean; companyGesCount?: number } = {},
) {
  render(
    <PgrGesTab
      pgrId={PGR_ID}
      companyId={COMPANY_ID}
      links={props.links ?? []}
      companyGesCount={props.companyGesCount}
      readOnly={props.readOnly}
    />,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSearchParams = new URLSearchParams();
  jest.mocked(searchGesOptionsAction).mockResolvedValue({
    ok: true,
    data: { items: [], hasMore: false },
  });
});

describe("PgrGesTab", () => {
  it("empresa sem GES oferece criar e copiar, sem seletor nem vazio antigo", () => {
    renderTab({ companyGesCount: 0 });

    expect(screen.getByText("Esta empresa ainda não tem GES.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Criar GES" })).toHaveAttribute(
      "href",
      `/ges/new?companyId=${COMPANY_ID}&pgrId=${PGR_ID}`,
    );
    expect(
      screen.getByRole("link", { name: "Copiar GES de outro lugar" }),
    ).toHaveAttribute("href", `/ges/copy?pgrId=${PGR_ID}`);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByText("Nenhum GES vinculado")).not.toBeInTheDocument();
  });

  it("sem o total de GES (leitura falhou), não afirma que a empresa não tem GES e deixa vincular", () => {
    renderTab();

    expect(screen.queryByText("Esta empresa ainda não tem GES.")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Selecione o GES/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Vincular GES" })).toBeInTheDocument();
  });

  it("empresa com GES mantém seletor e vazio como hoje", () => {
    renderTab({ companyGesCount: 3 });

    expect(screen.getByRole("combobox")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Vincular GES" })).toBeInTheDocument();
    expect(screen.getByText("Nenhum GES vinculado")).toBeInTheDocument();
    expect(screen.queryByText("Esta empresa ainda não tem GES.")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Copiar GES de outro lugar" }),
    ).toHaveAttribute("href", `/ges/copy?pgrId=${PGR_ID}`);
    const create = screen.getByRole("link", { name: "Criar GES" });
    expect(create).toHaveAttribute(
      "href",
      `/ges/new?companyId=${COMPANY_ID}&pgrId=${PGR_ID}`,
    );
    expect(create).not.toHaveClass("btn-primary");
  });

  it("vínculo com GES substituído mostra Versão anterior só nele", () => {
    renderTab({
      links: [
        { ...LINKS[0], isPreviousVersion: true },
        { ...LINKS[0], id: "l2", gesId: "g2", gesName: "Pintura Fictícia" },
      ],
    });

    expect(screen.getAllByText("Versão anterior")).toHaveLength(1);
    const row = screen.getByRole("link", { name: "Soldagem Fictícia" }).closest("div");
    expect(row).toHaveTextContent("Versão anterior");
  });

  it("lista os vínculos com Desvincular quando editável", () => {
    renderTab({ links: LINKS, companyGesCount: 3 });

    expect(screen.getByText("Soldagem Fictícia")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Desvincular" })).toBeInTheDocument();
  });

  it("cada GES vinculado abre o GES com a volta à aba GES deste PGR", () => {
    renderTab({ links: LINKS, companyGesCount: 3 });

    expect(screen.getByRole("link", { name: "Soldagem Fictícia" })).toHaveAttribute(
      "href",
      `/ges/g1/edit?returnTo=${encodeURIComponent(`/pgr/${PGR_ID}?tab=ges`)}`,
    );
  });

  it("depois de copiar pelo PGR mostra o aviso com o link para revisar o GES novo", () => {
    mockSearchParams = new URLSearchParams("tab=ges&copied=g9&skippedEpis=2");
    renderTab({ links: LINKS, companyGesCount: 3 });

    expect(
      screen.getByText(
        "GES copiado. Avalie os riscos e informe responsável e prazo das medidas.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "2 EPIs não foram copiados porque são do catálogo de outra empresa.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Revisar o GES copiado" })).toHaveAttribute(
      "href",
      `/ges/g9/edit?returnTo=${encodeURIComponent(`/pgr/${PGR_ID}?tab=ges`)}#riscos`,
    );
  });

  it("somente leitura não mostra o link de copiar nem a oferta de criar", () => {
    renderTab({ links: LINKS, readOnly: true, companyGesCount: 0 });

    expect(screen.queryByText("Esta empresa ainda não tem GES.")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Copiar GES de outro lugar" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desvincular" })).not.toBeInTheDocument();
    expect(screen.getByText("Soldagem Fictícia")).toBeInTheDocument();
  });
});
