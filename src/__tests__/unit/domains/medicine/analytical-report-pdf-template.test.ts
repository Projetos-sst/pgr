/**
 * Template do PDF do relatório analítico (NOB-110, F4): faixa de prévia, finalização, aviso de
 * legado, denominadores escritos, rótulos em texto (não só cor) e nada de dado bruto. Fictício.
 */
import {
  ANALYTICAL_PDF_PREVIEW_BANNER,
  buildAnalyticalReportPdfFooterHtml,
  buildAnalyticalReportPdfHeaderHtml,
  buildAnalyticalReportPdfHtml,
} from "@/shared/domains/medicine/analytical-report-pdf-template";
import { analyticalReportView } from "@/shared/domains/medicine/analytical-report-legacy-view";
import { composeAnalyticalReportV5 } from "@/shared/domains/medicine/analytical-report-v5";
import { ANALYTICAL_REPORT_SAMPLES } from "../../../fixtures/analytical-report-samples";

const options = {
  version: 2,
  contentSha256: "a".repeat(64),
  generatedAt: "2026-11-20T12:00:00.000Z",
  legacyNotice: null,
  finalizedAt: null,
  supersededBy: null,
};

describe("PDF do relatório analítico", () => {
  it("faixa de prévia, não finalizado, hash e identificação", () => {
    const content = composeAnalyticalReportV5(ANALYTICAL_REPORT_SAMPLES.multissetor());
    const html = buildAnalyticalReportPdfHtml(content, options);
    expect(html).toContain(ANALYTICAL_PDF_PREVIEW_BANNER);
    expect(html).toContain("NÃO finalizado pelo médico responsável");
    expect(html).toContain("a".repeat(64));
    expect(html).toContain("11.222.333/0001-81");
    expect(html).toMatch(/Versão 2 \(conteúdo v5\)/);
  });

  it("finalizado e substituído aparecem por extenso", () => {
    const content = composeAnalyticalReportV5(ANALYTICAL_REPORT_SAMPLES.multissetor());
    const html = buildAnalyticalReportPdfHtml(content, {
      ...options,
      finalizedAt: "2026-11-25T10:00:00.000Z",
      supersededBy: { version: 3 },
    });
    expect(html).toContain("finalizado pelo médico responsável em 25/11/2026");
    expect(html).toContain("SUBSTITUÍDO pela versão 3");
  });

  it("denominadores escritos, legenda das células protegidas e insuficiência em texto", () => {
    const html = buildAnalyticalReportPdfHtml(
      composeAnalyticalReportV5(ANALYTICAL_REPORT_SAMPLES.multissetor()),
      options,
    );
    expect(html).toContain("15,0 % (3 ÷ 20, sobre resultados interpretados)");
    expect(html).toContain("célula protegida");
    expect(html).toContain("Demais grupos (soma de grupos abaixo do mínimo)");
    const insufficient = buildAnalyticalReportPdfHtml(
      composeAnalyticalReportV5(ANALYTICAL_REPORT_SAMPLES["dados-insuficientes"]()),
      options,
    );
    expect(insufficient).toContain("informação insuficiente");
    expect(insufficient).toContain("Prontuários não recebidos");
  });

  it("aviso de legado numa versão v3", () => {
    const v3 = {
      schemaVersion: 3,
      period: { start: "2024-11-01", end: "2025-10-31" },
      company: { razaoSocial: "EXEMPLO Ltda", cnpj: "11222333000181" },
      items: {
        c: {
          status: "partial",
          altered: "*",
          normal: 9,
          withoutInterpretation: 0,
          resultPending: 0,
          byProcedure: [
            {
              procedureCode: "0281",
              description: "Audiometria",
              performed: 10,
              altered: "<3",
              normal: "*",
              withoutInterpretation: 0,
              resultPending: 0,
            },
          ],
        },
      },
    };
    const view = analyticalReportView(v3);
    const html = buildAnalyticalReportPdfHtml(view.content, {
      ...options,
      legacyNotice: view.legacyNotice,
    });
    expect(html).toContain("regra de proteção anterior (v3)");
    expect(html).not.toMatch(/<td>9<\/td>/);
  });

  it("cabeçalho com paginação e rodapé com a faixa", () => {
    const content = composeAnalyticalReportV5(ANALYTICAL_REPORT_SAMPLES.simplificado());
    expect(buildAnalyticalReportPdfHeaderHtml(content, options)).toContain("pageNumber");
    expect(buildAnalyticalReportPdfFooterHtml(options)).toContain(
      ANALYTICAL_PDF_PREVIEW_BANNER,
    );
  });

  it("escapa texto livre do médico", () => {
    const html = buildAnalyticalReportPdfHtml(
      composeAnalyticalReportV5({
        ...ANALYTICAL_REPORT_SAMPLES.multissetor(),
        insufficiencyNote: "<script>alert(1)</script>",
      }),
      options,
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
