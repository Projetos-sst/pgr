/**
 * Auditoria final (29/12): na homologação, "Vincular GES" gravou no servidor, mas a lista
 * "Vínculos de GES" seguiu vazia até recarregar a página. A lista mostra o vínculo confirmado
 * pela Server Action na hora, sem depender da nova renderização do servidor; o que o servidor
 * recusou nunca aparece. Fictício.
 */
const mockRouter = { refresh: jest.fn(), push: jest.fn() };

jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: jest.fn(),
  removeGesFromPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  searchGesOptionsAction: jest.fn(),
}));
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { PgrGesLinkItem } from "@/shared/domains/pgr/pgr-ges";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";
import {
  addGesToPgrAction,
  removeGesFromPgrAction,
} from "@/shared/server/actions/pgr/pgr-ges";

import { mergeGesLinks, PgrGesTab } from "../pgr-ges-tab";

const PGR_ID = "11111111-1111-4111-8111-111111111111";
const COMPANY_ID = "22222222-2222-4222-8222-222222222222";

const link = (gesId: string, gesName: string): PgrGesLinkItem => ({
  id: `l-${gesId}`,
  gesId,
  gesName,
  isPreviousVersion: false,
  createdAt: new Date("2026-01-01T00:00:00Z"),
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(searchGesOptionsAction).mockResolvedValue({
    ok: true,
    data: {
      items: [{ value: "g2", label: "Pintura Fictícia", description: null }],
      hasMore: false,
    },
  });
});

async function pickAndLink() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: /Selecione o GES/ }));
  await user.click(await screen.findByRole("option", { name: /Pintura Fictícia/ }));
  await user.click(screen.getByRole("button", { name: "Vincular GES" }));
  return user;
}

describe("Vínculos de GES: a lista acompanha o que o servidor confirmou", () => {
  it("vincular: o GES aparece na lista sem recarregar (a renderização do servidor ainda não veio)", async () => {
    jest
      .mocked(addGesToPgrAction)
      .mockResolvedValue({ ok: true, data: { pgrId: PGR_ID, gesId: "g2" } });
    render(
      <PgrGesTab pgrId={PGR_ID} companyId={COMPANY_ID} links={[]} companyGesCount={2} />,
    );
    expect(screen.getByText("Nenhum GES vinculado")).toBeInTheDocument();

    await pickAndLink();

    expect(await screen.findByRole("link", { name: "Pintura Fictícia" })).toHaveAttribute(
      "href",
      `/ges/g2/edit?returnTo=${encodeURIComponent(`/pgr/${PGR_ID}?tab=ges`)}`,
    );
    expect(screen.queryByText("Nenhum GES vinculado")).toBeNull();
    expect(addGesToPgrAction).toHaveBeenCalledWith(PGR_ID, { gesId: "g2" });
    expect(mockRouter.refresh).toHaveBeenCalled();
  });

  it("vínculo recusado pelo servidor nunca aparece na lista", async () => {
    jest.mocked(addGesToPgrAction).mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "PGR emitido não recebe GES." },
    });
    render(
      <PgrGesTab pgrId={PGR_ID} companyId={COMPANY_ID} links={[]} companyGesCount={2} />,
    );
    await pickAndLink();
    expect(await screen.findByText("PGR emitido não recebe GES.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Pintura Fictícia" })).toBeNull();
    expect(screen.getByText("Nenhum GES vinculado")).toBeInTheDocument();
  });

  it("desvincular: o GES sai da lista na hora", async () => {
    jest
      .mocked(removeGesFromPgrAction)
      .mockResolvedValue({ ok: true, data: { gesId: "g1" } });
    const user = userEvent.setup();
    render(
      <PgrGesTab
        pgrId={PGR_ID}
        companyId={COMPANY_ID}
        links={[link("g1", "Soldagem Fictícia")]}
        companyGesCount={2}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Desvincular" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Desvincular" }));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Soldagem Fictícia" })).toBeNull(),
    );
  });
});

describe("mergeGesLinks", () => {
  it("a lista do servidor prevalece e nada duplica; removido some; ordem por nome", () => {
    const server = [link("g1", "Soldagem"), link("g3", "Alvenaria")];
    const merged = mergeGesLinks(server, {
      added: [link("g1", "Soldagem (local)"), link("g2", "Pintura")],
      removed: ["g3"],
    });
    expect(merged.map((l) => [l.gesId, l.gesName])).toEqual([
      ["g2", "Pintura"],
      ["g1", "Soldagem"],
    ]);
  });
});
