/**
 * Amostras dos documentos do cronograma anual do PCMSO (NOB-110, F5b) para conferência visual.
 * Dados 100% fictícios, marcados "EXEMPLO"; nada é lido do banco. O conteúdo passa pelas mesmas
 * funções do app (`buildActionScheduleView`, `composePcmso`, `composeAnalyticalReportV6`) e pelos
 * mesmos templates (corpo + cabeçalho + rodapé); só a conversão HTML → PDF é feita aqui direto no
 * Gotenberg local (sem token).
 *
 *   node --conditions=react-server --import tsx scripts/medicine/render-action-schedule-samples.ts <pasta-de-saída> [gotenbergUrl]
 *
 * gotenbergUrl padrão: http://localhost:3001. Saída (não versionada):
 * - `cronograma-anual-exemplo-2027-03.pdf`: PDF de acompanhamento de um ciclo de março/2027 a
 *   fevereiro/2028 (fora de janeiro), referência 15/10/2027 (números esperados no fixture
 *   `cycleScenario`);
 * - `pcmso-v8-exemplo-cronograma.pdf`: PCMSO conteúdo v8 com o cronograma do mesmo ciclo e o plano
 *   5W1H;
 * - `relatorio-analitico-v6-exemplo-anexo.pdf`: relatório analítico v6 (amostra multissetor da F4)
 *   com o anexo programado × realizado de dois ciclos de julho recortados ao período
 *   (11/2025 a 10/2026).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  cycleScenario,
  pcmsoCycleSource,
  samplePcmsoInput,
} from "../../src/__tests__/fixtures/action-schedule-documents";
import { ANALYTICAL_REPORT_SAMPLES } from "../../src/__tests__/fixtures/analytical-report-samples";
import {
  buildActionScheduleView,
  buildPending,
  matchExamTargets,
} from "../../src/shared/domains/medicine/action-schedule";
import {
  aggregatePending,
  analyticalScheduleAnnex,
} from "../../src/shared/domains/medicine/action-schedule-documents";
import {
  ACTION_SCHEDULE_PDF_PAGE,
  buildActionSchedulePdfFooterHtml,
  buildActionSchedulePdfHeaderHtml,
  buildActionSchedulePdfHtml,
} from "../../src/shared/domains/medicine/action-schedule-pdf-template";
import { analyticalReportHash } from "../../src/shared/domains/medicine/analytical-report";
import {
  ANALYTICAL_REPORT_PDF_PAGE,
  buildAnalyticalReportPdfFooterHtml,
  buildAnalyticalReportPdfHeaderHtml,
  buildAnalyticalReportPdfHtml,
} from "../../src/shared/domains/medicine/analytical-report-pdf-template";
import { composeAnalyticalReportV6 } from "../../src/shared/domains/medicine/analytical-report-v6";
import {
  composePcmso,
  pcmsoContentHash,
} from "../../src/shared/domains/medicine/pcmso-composition";
import {
  buildPcmsoPdfFooterHtml,
  buildPcmsoPdfHeaderHtml,
  buildPcmsoPdfHtml,
  pcmsoPdfPage,
  type ArchivedPcmsoContent,
} from "../../src/shared/domains/medicine/pcmso-pdf-template";

async function convert(
  gotenberg: string,
  files: { html: string; header?: string | null; footer?: string | null },
  page: Record<string, string | number | boolean>,
) {
  const form = new FormData();
  const file = (html: string, name: string) =>
    form.append("files", new Blob([html], { type: "text/html" }), name);
  file(files.html, "index.html");
  if (files.header) file(files.header, "header.html");
  if (files.footer) file(files.footer, "footer.html");
  for (const [key, value] of Object.entries(page)) form.append(key, String(value));
  form.append("generateDocumentOutline", "true");
  const response = await fetch(`${gotenberg}/forms/chromium/convert/html`, {
    method: "POST",
    body: form,
  });
  if (!response.ok) throw new Error(`Gotenberg ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

const COMPANY = { razaoSocial: "Metalúrgica EXEMPLO Ltda.", cnpj: "00000000000000" };

function followUpInput() {
  const s = cycleScenario("2027-03");
  const view = buildActionScheduleView(s);
  const items = buildPending({
    view,
    targets: s.targets,
    match: matchExamTargets(s.targets, s.facts, s.asOf),
    employees: s.facts.employees,
    people: {},
    onDemand: [
      {
        kind: "return_to_work",
        employeeId: "emp-03",
        deadline: "2027-10-20",
        detail: "EXEMPLO",
      },
      { kind: "dismissal", employeeId: "emp-09", deadline: null, detail: "EXEMPLO" },
    ],
  });
  return {
    view,
    company: COMPANY,
    generatedOn: s.asOf,
    pending: aggregatePending(items),
  };
}

async function main() {
  const [outDir, gotenberg = "http://localhost:3001"] = process.argv.slice(2);
  if (!outDir) throw new Error("Informe a pasta de saída.");
  const dir = resolve(outDir);
  mkdirSync(dir, { recursive: true });

  const input = followUpInput();
  const followUp = resolve(dir, "cronograma-anual-exemplo-2027-03.pdf");
  writeFileSync(
    followUp,
    await convert(
      gotenberg,
      {
        html: buildActionSchedulePdfHtml(input),
        header: buildActionSchedulePdfHeaderHtml(input),
        footer: buildActionSchedulePdfFooterHtml(),
      },
      ACTION_SCHEDULE_PDF_PAGE,
    ),
  );
  console.log(followUp);

  const pcmso = composePcmso(
    samplePcmsoInput({ actionCycle: pcmsoCycleSource(cycleScenario("2027-03")) }),
  ) as unknown as ArchivedPcmsoContent;
  const pcmsoOptions = {
    version: 1,
    contentSha256: pcmsoContentHash(pcmso as never),
    generatedAt: "2027-02-20T13:00:00.000Z",
  };
  const pcmsoPath = resolve(dir, "pcmso-v8-exemplo-cronograma.pdf");
  writeFileSync(
    pcmsoPath,
    await convert(
      gotenberg,
      {
        html: buildPcmsoPdfHtml(pcmso, pcmsoOptions),
        header: buildPcmsoPdfHeaderHtml(pcmso, pcmsoOptions),
        footer: buildPcmsoPdfFooterHtml(pcmso, pcmsoOptions),
      },
      pcmsoPdfPage(pcmso),
    ),
  );
  console.log(pcmsoPath);

  const period = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
  const annex = analyticalScheduleAnnex({
    period,
    referenceDate: period.periodEnd,
    views: ["2025-07", "2026-07"].map((start) =>
      buildActionScheduleView({ ...cycleScenario(start), asOf: period.periodEnd }),
    ),
    draftCycles: [],
  });
  const report = composeAnalyticalReportV6(
    ANALYTICAL_REPORT_SAMPLES.multissetor(),
    annex,
  );
  const reportOptions = {
    version: 1,
    contentSha256: analyticalReportHash(report),
    generatedAt: "2026-11-20T13:00:00.000Z",
    legacyNotice: null,
    finalizedAt: null,
    supersededBy: null,
  };
  const reportPath = resolve(dir, "relatorio-analitico-v6-exemplo-anexo.pdf");
  writeFileSync(
    reportPath,
    await convert(
      gotenberg,
      {
        html: buildAnalyticalReportPdfHtml(report, reportOptions),
        header: buildAnalyticalReportPdfHeaderHtml(report, reportOptions),
        footer: buildAnalyticalReportPdfFooterHtml(reportOptions),
      },
      ANALYTICAL_REPORT_PDF_PAGE,
    ),
  );
  console.log(reportPath);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
