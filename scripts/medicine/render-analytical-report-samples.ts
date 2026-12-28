/**
 * Amostras do PDF do relatório analítico do PCMSO, conteúdo v5 (NOB-110, F4), para conferência
 * visual do leiaute. Dados 100% fictícios, marcados "EXEMPLO"; nada é lido do banco. O conteúdo
 * passa pelo mesmo `composeAnalyticalReportV5` do app (com os fixtures dos testes) e pelo mesmo
 * template (`buildAnalyticalReportPdfHtml` + cabeçalho + rodapé); só a conversão HTML → PDF é feita
 * aqui direto no Gotenberg local (sem token).
 *
 *   node --conditions=react-server --import tsx scripts/medicine/render-analytical-report-samples.ts <pasta-de-saída> [gotenbergUrl]
 *
 * gotenbergUrl padrão: http://localhost:3001. Saída: relatorio-analitico-<caso>.pdf para os seis
 * casos (pequena-empresa, multissetor, historico-comparativo, simplificado, dados-insuficientes,
 * grupos-pequenos). As amostras não são versionadas.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { ANALYTICAL_REPORT_SAMPLES } from "../../src/__tests__/fixtures/analytical-report-samples";
import { analyticalReportHash } from "../../src/shared/domains/medicine/analytical-report";
import {
  ANALYTICAL_REPORT_PDF_PAGE,
  buildAnalyticalReportPdfFooterHtml,
  buildAnalyticalReportPdfHeaderHtml,
  buildAnalyticalReportPdfHtml,
  type AnalyticalReportPdfOptions,
} from "../../src/shared/domains/medicine/analytical-report-pdf-template";
import { composeAnalyticalReportV5 } from "../../src/shared/domains/medicine/analytical-report-v5";

async function convert(
  gotenberg: string,
  content: unknown,
  options: AnalyticalReportPdfOptions,
) {
  const form = new FormData();
  const file = (html: string, name: string) =>
    form.append("files", new Blob([html], { type: "text/html" }), name);
  file(buildAnalyticalReportPdfHtml(content, options), "index.html");
  file(buildAnalyticalReportPdfHeaderHtml(content, options), "header.html");
  file(buildAnalyticalReportPdfFooterHtml(options), "footer.html");
  for (const [key, value] of Object.entries(ANALYTICAL_REPORT_PDF_PAGE))
    form.append(key, String(value));
  form.append("generateDocumentOutline", "true");
  const response = await fetch(`${gotenberg}/forms/chromium/convert/html`, {
    method: "POST",
    body: form,
  });
  if (!response.ok) throw new Error(`Gotenberg ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main() {
  const [outDir, gotenberg = "http://localhost:3001"] = process.argv.slice(2);
  if (!outDir) throw new Error("Informe a pasta de saída.");
  mkdirSync(outDir, { recursive: true });
  for (const [name, fixture] of Object.entries(ANALYTICAL_REPORT_SAMPLES)) {
    const content = composeAnalyticalReportV5(fixture());
    // O histórico comparativo sai finalizado (versão 2 da empresa); a retificação (grupos
    // pequenos) é a versão 2 do mesmo período; os demais, prévia não finalizada (versão 1).
    const finalized = name === "historico-comparativo";
    const isRevision = Boolean(content.revision);
    const options: AnalyticalReportPdfOptions = {
      version: finalized || isRevision ? 2 : 1,
      contentSha256: analyticalReportHash(content),
      generatedAt: "2026-11-20T13:00:00.000Z",
      legacyNotice: null,
      finalizedAt: finalized ? "2026-11-25T14:00:00.000Z" : null,
      supersededBy: null,
    };
    const target = resolve(outDir, `relatorio-analitico-${name}.pdf`);
    writeFileSync(target, await convert(gotenberg, content, options));
    console.log(target);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
