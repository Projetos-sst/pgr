/**
 * @jest-environment node
 *
 * Leitura das páginas dos destinos nomeados (sumário numerado do PCMSO definitivo). PDF mínimo
 * sintético no formato que o Chromium emite: catálogo com /Dests, árvore de páginas aninhada.
 */
import { pdfNamedDestinationPages } from "@/shared/integrations/pdf/named-destinations";

const pdf = (body: string) => new TextEncoder().encode(`%PDF-1.4\n${body}\n%%EOF`);

const CHROMIUM_LIKE = `1 0 obj
<</Type /Page
/Parent 10 0 R>>
endobj
2 0 obj
<</Type /Page
/Parent 10 0 R>>
endobj
3 0 obj
<</Type /Page
/Parent 11 0 R>>
endobj
10 0 obj
<</Type /Pages
/Count 2
/Kids [2 0 R 1 0 R]
/Parent 12 0 R>>
endobj
11 0 obj
<</Type /Pages
/Count 1
/Kids [3 0 R]
/Parent 12 0 R>>
endobj
12 0 obj
<</Type /Pages
/Count 3
/Kids [10 0 R 11 0 R]>>
endobj
13 0 obj
<</introducao [2 0 R /XYZ .75 832.38 0]
/acoes-preventivas [1 0 R /XYZ .75 362.13 0]
/anexo-1 [3 0 R /XYZ .75 500 0]
/a#e7#e3o [3 0 R /XYZ .75 400 0]>>
endobj
14 0 obj
<</Type /Catalog
/Pages 12 0 R
/Dests 13 0 R>>
endobj`;

describe("pdfNamedDestinationPages", () => {
  it("mapeia cada destino para a página na ordem da árvore (Kids aninhados)", () => {
    expect(pdfNamedDestinationPages(pdf(CHROMIUM_LIKE))).toEqual({
      introducao: 1,
      "acoes-preventivas": 2,
      "anexo-1": 3,
      ação: 3,
    });
  });

  it("formato inesperado devolve vazio (sumário fica sem número, nunca errado)", () => {
    expect(pdfNamedDestinationPages(pdf(""))).toEqual({});
    expect(
      pdfNamedDestinationPages(pdf(CHROMIUM_LIKE.replace("/Dests 13 0 R", ""))),
    ).toEqual({});
    expect(pdfNamedDestinationPages(new Uint8Array([0, 1, 2]))).toEqual({});
  });
});
