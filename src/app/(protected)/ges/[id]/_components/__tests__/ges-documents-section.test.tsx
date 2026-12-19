import type { ReactElement } from "react";

import { GesDocumentsSection } from "../ges-documents-section";

jest.mock("@/shared/server/actions/documents/documents", () => ({
  listDocumentsAction: jest.fn(),
}));

function attachHrefOf(element: ReactElement<{ attachHref: string }>): URL {
  return new URL(element.props.attachHref, "http://localhost");
}

describe("GesDocumentsSection — Anexar Documento", () => {
  it("sem returnTo do GES, volta para a edição do GES sem parâmetro extra", () => {
    const element = GesDocumentsSection({ gesId: "g1", gesName: "GES 1" });

    expect(attachHrefOf(element).searchParams.get("returnTo")).toBe("/ges/g1/edit");
  });

  it("preserva o returnTo do GES (ex.: aba GES do PGR) na volta do anexo", () => {
    const element = GesDocumentsSection({
      gesId: "g1",
      gesName: "GES 1",
      returnTo: "/pgr/p1?tab=ges",
    });

    const href = attachHrefOf(element);
    expect(href.searchParams.get("returnTo")).toBe(
      "/ges/g1/edit?returnTo=%2Fpgr%2Fp1%3Ftab%3Dges",
    );
    expect(href.searchParams.get("relatedEntityId")).toBe("g1");
  });
});
