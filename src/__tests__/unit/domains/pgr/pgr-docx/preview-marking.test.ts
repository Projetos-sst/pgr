import { buildPgrDocxData } from "@/shared/domains/pgr/pgr-docx/build-data";
import { PGR_DOCX_EXAMPLE_CONTENT as EXAMPLE_CONTENT } from "@/shared/domains/pgr/pgr-docx/example-content";
import {
  markPreviewOnEveryPage,
  PGR_PREVIEW_PAGE_MARK,
} from "@/shared/domains/pgr/pgr-docx/preview-marking";

describe("marca da prévia em todas as páginas do PGR (D9)", () => {
  const data = buildPgrDocxData(EXAMPLE_CONTENT);
  const marked = markPreviewOnEveryPage(data);

  it("marca a capa, o cabeçalho das páginas e o do inventário", () => {
    for (const key of [
      "documentSubtitle",
      "headerTitle",
      "inventoryHeaderTitle",
    ] as const) {
      expect(marked.labels[key]).toContain(PGR_PREVIEW_PAGE_MARK);
      expect(marked.labels[key]).toContain(data.labels[key]);
    }
  });

  it("marca o rodapé (impresso em toda página) sem perder a data", () => {
    expect(marked.emittedAt).toContain(data.emittedAt);
    expect(marked.emittedAt).toContain(PGR_PREVIEW_PAGE_MARK);
  });

  it("não mexe no resto do documento nem no objeto original", () => {
    const { labels: _l, emittedAt: _e, ...rest } = marked;
    const { labels: _ol, emittedAt: _oe, ...originalRest } = data;
    expect(rest).toEqual(originalRest);
    expect(data.labels.headerTitle).not.toContain(PGR_PREVIEW_PAGE_MARK);
  });
});
