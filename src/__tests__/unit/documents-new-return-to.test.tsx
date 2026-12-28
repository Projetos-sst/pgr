/**
 * `/documents/new?returnTo=` — o retorno do upload vem da URL e não pode virar open
 * redirect (o Next decodifica `/%5Cevil.com` para `/\evil.com`, que o navegador lê como
 * `//evil.com`). A página usa o `safeReturnTo` compartilhado; os destinos que as telas
 * montam hoje continuam aceitos. Fictício.
 */
import { render, screen } from "@testing-library/react";

import NewDocumentPage from "@/app/(protected)/documents/new/page";

jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/documents/folders", () => ({
  listFolderTreeAction: jest.fn().mockResolvedValue({ ok: true, data: { folders: [] } }),
}));
jest.mock("@/app/(protected)/documents/_components/document-upload-form", () => ({
  DocumentUploadForm: ({ returnTo }: { returnTo: string | null }) => (
    <output aria-label="returnTo">{returnTo ?? "(nenhum)"}</output>
  ),
}));

const ID = "a0000000-0000-4000-8000-000000000001";
const MACHINE = "b0000000-0000-4000-8000-000000000002";

async function returnToFor(returnTo: string) {
  render(await NewDocumentPage({ searchParams: Promise.resolve({ returnTo }) }));
  return screen.getByLabelText("returnTo").textContent;
}

describe("documents/new — returnTo", () => {
  it.each(["/\\evil.com", "/%5Cevil.com", "//evil.com", "https://evil.com"])(
    "recusa %s",
    async (value) => {
      expect(await returnToFor(value)).toBe("(nenhum)");
    },
  );

  // Todos os chamadores atuais de /documents/new que montam returnTo.
  it.each([
    [`/pgr/${ID}`, "PGR: Documentos, anexos e responsável técnico"],
    [`/risks/${ID}`, "detalhe do risco"],
    [`/risks/${ID}/ergonomic-evaluations`, "AET da NR-17"],
    [`/ges/${ID}/edit`, "documentos do GES"],
    [`/companies/${ID}/machines/${MACHINE}`, "máquina instalada"],
  ])("aceita %s (%s)", async (value) => {
    expect(await returnToFor(value)).toBe(value);
  });
});

describe("documents/new — seta de voltar", () => {
  it("anexar documento no GES aberto pelo PGR volta ao GES com a volta ao PGR, não ao GED", async () => {
    const back = `/ges/${ID}/edit?returnTo=${encodeURIComponent(`/pgr/${MACHINE}?tab=ges`)}`;
    render(
      await NewDocumentPage({
        searchParams: Promise.resolve({ returnTo: back, returnLabel: "Carpintaria" }),
      }),
    );
    expect(screen.getByRole("link", { name: "Voltar ao GES" })).toHaveAttribute(
      "href",
      back,
    );
  });

  it("sem returnTo a seta volta ao GED", async () => {
    render(await NewDocumentPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("link", { name: /Voltar/ })).toHaveAttribute(
      "href",
      "/documents",
    );
  });
});
