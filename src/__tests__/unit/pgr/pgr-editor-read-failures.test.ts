import { pgrEditorReadFailures } from "@/app/(protected)/pgr/[id]/_components/pgr-editor-read-failures";

const allOk = {
  gesLinks: true,
  revisions: true,
  linkedDocuments: true,
  technicianDocuments: true,
};

describe("pgrEditorReadFailures (erro ≠ vazio no editor do PGR)", () => {
  it("tudo carregado: sem aviso", () => {
    expect(pgrEditorReadFailures(allOk)).toBeNull();
  });

  it("falha dos GES vinculados vira aviso, não lista vazia silenciosa", () => {
    expect(pgrEditorReadFailures({ ...allOk, gesLinks: false })).toBe(
      "os GES vinculados",
    );
  });

  it("várias falhas são listadas juntas", () => {
    expect(
      pgrEditorReadFailures({
        ...allOk,
        gesLinks: false,
        revisions: false,
        technicianDocuments: false,
      }),
    ).toBe("os GES vinculados, as revisões e os documentos do responsável técnico");
  });
});
