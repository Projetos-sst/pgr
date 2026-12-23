jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  listGesAction: jest.fn(),
}));
jest.mock("../_components/delete-ges", () => ({
  DeleteGes: () => null,
}));

import { render, screen, within } from "@testing-library/react";

import { toGesListItem } from "@/shared/domains/pgr/ges";
import { listGesAction } from "@/shared/server/actions/pgr/ges";

import GesPage from "../page";

const GES_ID = "33333333-3333-4333-8333-333333333333";

async function renderPage() {
  render(await GesPage({ searchParams: Promise.resolve({}) }));
}

describe("GesPage", () => {
  it("mostra Copiar GES ao lado de Novo GES e a ação de copiar por linha", async () => {
    jest.mocked(listGesAction).mockResolvedValue({
      ok: true,
      data: {
        rows: [
          toGesListItem(
            { id: GES_ID, name: "Soldagem Fictícia", processDescription: null },
            { total: 4 },
          ),
        ],
        total: 1,
        totalWorkers: 4,
      },
    });
    await renderPage();

    const copy = screen.getByRole("link", { name: "Copiar GES" });
    const create = screen.getByRole("link", { name: "Novo GES" });
    expect(copy).toHaveAttribute("href", "/ges/copy");
    expect(create).toHaveAttribute("href", "/ges/new");
    expect(copy.nextElementSibling).toBe(create);

    const row = screen.getByRole("link", { name: "Copiar GES Soldagem Fictícia" });
    expect(row).toHaveAttribute("href", `/ges/copy?from=${GES_ID}`);
  });

  it("marca o GES substituído por uma versão nova como Versão anterior", async () => {
    jest.mocked(listGesAction).mockResolvedValue({
      ok: true,
      data: {
        rows: [
          toGesListItem(
            {
              id: GES_ID,
              name: "Soldagem Fictícia",
              processDescription: null,
              isPreviousVersion: true,
            },
            { total: 4 },
          ),
          toGesListItem(
            {
              id: "44444444-4444-4444-8444-444444444444",
              name: "Pintura Fictícia",
              processDescription: null,
            },
            { total: 2 },
          ),
        ],
        total: 2,
        totalWorkers: 6,
      },
    });
    await renderPage();

    expect(screen.getAllByText("Versão anterior")).toHaveLength(1);
    expect(screen.getByText("Soldagem Fictícia").closest("span.flex")).toHaveTextContent(
      "Versão anterior",
    );
    expect(
      screen.getByText("Pintura Fictícia").closest("span.flex"),
    ).not.toHaveTextContent("Versão anterior");
  });

  it("no vazio oferece criar e copiar", async () => {
    jest.mocked(listGesAction).mockResolvedValue({
      ok: true,
      data: { rows: [], total: 0, totalWorkers: 0 },
    });
    await renderPage();

    const empty = screen.getByText("Nenhum GES cadastrado.").closest("div");
    expect(empty).not.toBeNull();
    if (!empty) return;
    expect(within(empty).getByRole("link", { name: "Novo GES" })).toHaveAttribute(
      "href",
      "/ges/new",
    );
    expect(within(empty).getByRole("link", { name: "Copiar GES" })).toHaveAttribute(
      "href",
      "/ges/copy",
    );
  });
});
