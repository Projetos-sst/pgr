/**
 * F8 · P10, revisão (P2-2): o resumo de erro do registro de revisão do PGR fica dentro
 * do `<form>`, para que os links levem o foco ao campo e `#revisedAt` exista.
 */
// Primeiro import: as fábricas de `jest.mock` abaixo usam `mockActionModule`.
import { actionMock, mockActionModule, resetActionMocks } from "./_helpers/action-mocks";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PgrRevisionsTab } from "@/app/(protected)/pgr/[id]/_components/pgr-revisions-tab";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/pgr-revisions", () => mockActionModule());

const ACTIONS = "@/shared/server/actions/pgr/pgr-revisions";
const PGR_ID = "a1111111-1111-4111-8111-111111111111";

beforeEach(() => resetActionMocks());

describe("Registro de revisão do PGR — resumo de erro no formulário", () => {
  it("o link do erro leva o foco ao campo Data da revisão", async () => {
    actionMock(ACTIONS, "createPgrRevisionAction").mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Dados inválidos.",
        fields: { revisedAt: "Data da revisão inválida" },
      },
    });
    const user = userEvent.setup();
    const { container } = render(<PgrRevisionsTab pgrId={PGR_ID} revisions={[]} />);

    await user.click(screen.getByRole("button", { name: "Registrar revisão" }));

    const link = await screen.findByRole("link", { name: "Data da revisão inválida" });
    const form = container.querySelector("form")!;
    expect(form).toContainElement(link);
    expect(container.querySelector("#revisedAt")).toBe(
      form.elements.namedItem("revisedAt"),
    );

    await waitFor(() => expect(link.closest("[tabindex]")).toHaveFocus());
    await user.click(link);
    expect(form.elements.namedItem("revisedAt")).toHaveFocus();
  });

  it("erro ao arquivar (fora do formulário) continua anunciado", async () => {
    actionMock(ACTIONS, "archivePgrRevisionAction").mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Sem permissão para arquivar." },
    });
    const user = userEvent.setup();
    render(
      <PgrRevisionsTab
        pgrId={PGR_ID}
        revisions={[
          {
            id: "b2222222-2222-4222-8222-222222222222",
            revisionNumber: 1,
            revisedAt: "2026-12-01",
            notes: null,
            archivedAt: null,
          } as never,
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Arquivar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Sem permissão para arquivar.",
    );
  });
});
