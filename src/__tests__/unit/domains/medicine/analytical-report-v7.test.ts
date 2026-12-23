/**
 * §13, resíduos 9 e 12 (NOB-110): relatório analítico conteúdo v7 = v6 inteiro (mesma proteção
 * estatística, NOB-154) + a inscrição da empresa (CAEPF quando é a escolhida) + a referência aos
 * termos de transferência de prontuários do período (só existência, data e situação). Prova de que
 * a v6 arquivada não muda: conteúdo, HTML do PDF e cabeçalho com os SHA-256 gravados ANTES desta
 * mudança (HEAD 3d7526b5). Fictício (EXEMPLO).
 */
import { createHash } from "node:crypto";

import { analyticalScheduleAnnex } from "@/shared/domains/medicine/action-schedule-documents";
import { analyticalReportHash } from "@/shared/domains/medicine/analytical-report";
import {
  buildAnalyticalReportPdfHeaderHtml,
  buildAnalyticalReportPdfHtml,
} from "@/shared/domains/medicine/analytical-report-pdf-template";
import { composeAnalyticalReportV6 } from "@/shared/domains/medicine/analytical-report-v6";
import {
  ANALYTICAL_REPORT_V7_SCHEMA_VERSION,
  analyticalCustodyTransfers,
  analyticalRegistration,
  composeAnalyticalReportV7,
} from "@/shared/domains/medicine/analytical-report-v7";

import { ANALYTICAL_REPORT_SAMPLES } from "../../../fixtures/analytical-report-samples";

/** [conteúdo v6, HTML do PDF, cabeçalho], gerados pelo código antes da v7 (sem ciclo). */
const V6_HASHES: Record<string, [string, string, string]> = {
  "pequena-empresa": [
    "24794bb823aff87357d665ba7015f54c5b904e014705f8cee6154c839bd89a34",
    "e296c539e41a19f20a97d621ee936597c23d32ae8eed7a9e63ee50436fb53346",
    "e2c40b095c85cccb2f81aeb39a04db6a5bd7d237fd0359b5f9d3cab0523c45f5",
  ],
  multissetor: [
    "9517f037bf8ab90c56140c4402cfb1ce0fc8dab594232eaed5493077eca7eec2",
    "ba0650149121d6015838394d36f1e9c65bb39d39b60c781737b2c7b089281b34",
    "046195e85cf1d241d2da7b3139143cf0767440b60fa68355401b1f5017d8c6fd",
  ],
  "historico-comparativo": [
    "d7b333aa05c28a7ed88e5b485c25dfd37328c7ad524acafe25664436542e29e1",
    "a441f94cf7a176c773634ed5f7138d4a2d40426d0ccdd230da9d6c03ba9197ef",
    "046195e85cf1d241d2da7b3139143cf0767440b60fa68355401b1f5017d8c6fd",
  ],
  simplificado: [
    "5858c929d95c4ebe8e4fd8da70f4e85929809cb1ef2b715e4f5e8bccf1e07c0b",
    "fd83080ec5d3d3fc2dfe04338a65ca5912c3bb746564e31e0ef679e3d3cd8346",
    "ad0cb90ac59dc88671b282ae236825f63a3ef1a1b5b7dc708a027d55adead6a5",
  ],
  "dados-insuficientes": [
    "c55af0bea8129889ec355d508cca82998aeb427ea9150c957033992dded666b7",
    "90b82430f909234845d6b182ebd39bae6a50c879289d7b4cdf1db1f8f8cd830a",
    "046195e85cf1d241d2da7b3139143cf0767440b60fa68355401b1f5017d8c6fd",
  ],
  "grupos-pequenos": [
    "e7e8afe26e76068a9377d1fefbf553298db2ccbf59581e66a7a32bb4200d416e",
    "2eb9ee1f315fa1dc6101dbf25a7ac7d52b997041b4e6ae4147d918ee6e991a26",
    "046195e85cf1d241d2da7b3139143cf0767440b60fa68355401b1f5017d8c6fd",
  ],
};

const pdfOptions = {
  version: 1,
  contentSha256: "d".repeat(64),
  generatedAt: "2026-11-20T13:00:00.000Z",
  legacyNotice: null,
  finalizedAt: null,
  supersededBy: null,
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const PERIOD = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
const noCycle = () =>
  analyticalScheduleAnnex({
    period: PERIOD,
    referenceDate: "2026-10-31",
    views: [],
    draftCycles: [],
  });
const TERMS = [
  { transferOn: "2026-11-01", status: "accepted" as const },
  { transferOn: "2026-03-10", status: "accepted_with_reservations" as const },
  { transferOn: "2025-10-31", status: "pending_acceptance" as const },
  { transferOn: "2025-11-01", status: "cancelled" as const },
];
const cnpjCompany = { registrationType: "cnpj", cnpj: "12ABC34501DE35", caepf: null };
const caepfCompany = { registrationType: "caepf", cnpj: null, caepf: "12345678901234" };

describe("relatório analítico v7 (§13, resíduos 9 e 12)", () => {
  it("v6 arquivada: mesmo SHA-256 do conteúdo, do HTML do PDF e do cabeçalho (todas as amostras)", () => {
    for (const [name, fixture] of Object.entries(ANALYTICAL_REPORT_SAMPLES)) {
      const content = composeAnalyticalReportV6(fixture(), noCycle());
      expect(content.schemaVersion).toBe(6);
      expect([name, analyticalReportHash(content)]).toEqual([name, V6_HASHES[name][0]]);
      expect([name, sha(buildAnalyticalReportPdfHtml(content, pdfOptions))]).toEqual([
        name,
        V6_HASHES[name][1],
      ]);
      expect([
        name,
        sha(buildAnalyticalReportPdfHeaderHtml(content, pdfOptions)),
      ]).toEqual([name, V6_HASHES[name][2]]);
    }
  });

  it("v7 = v6 inteiro (mesma proteção dos agregados) + inscrição + termos do período", () => {
    expect(ANALYTICAL_REPORT_V7_SCHEMA_VERSION).toBe(7);
    const input = ANALYTICAL_REPORT_SAMPLES["grupos-pequenos"]();
    const schedule = noCycle();
    const v6 = composeAnalyticalReportV6(input, schedule);
    const v7 = composeAnalyticalReportV7(input, schedule, {
      registration: analyticalRegistration(cnpjCompany),
      custodyTransfers: analyticalCustodyTransfers(PERIOD, TERMS),
    });
    const { schemaVersion: a, registration, custodyTransfers, ...rest7 } = v7;
    const { schemaVersion: b, ...rest6 } = v6;
    expect([a, b]).toEqual([7, 6]);
    // Itens, recortes protegidos (grupos pequenos) e parâmetros da proteção: idênticos à v6.
    expect(rest7).toEqual(rest6);
    expect(registration).toEqual({
      type: "cnpj",
      label: "CNPJ",
      number: "12ABC34501DE35",
    });
    expect(custodyTransfers.status).toBe("included");
  });

  it("termos do período: só data e situação, em ordem; fora do período não entra", () => {
    const ref = analyticalCustodyTransfers(PERIOD, TERMS);
    expect(ref.items).toEqual([
      { transferOn: "2025-11-01", status: "cancelled", statusLabel: "Cancelado" },
      {
        transferOn: "2026-03-10",
        status: "accepted_with_reservations",
        statusLabel: "Aceito com ressalvas",
      },
    ]);
    expect(ref.reference).toBe("NR-7 7.6.1.2");
    // Nenhum nome, id, contagem ou nota: só as três chaves.
    for (const item of ref.items)
      expect(Object.keys(item).sort()).toEqual(["status", "statusLabel", "transferOn"]);
    const none = analyticalCustodyTransfers(PERIOD, []);
    expect(none.status).toBe("none");
    expect(none.items).toEqual([]);
  });

  it("CAEPF quando é a inscrição escolhida (só dígitos); CNPJ caso contrário", () => {
    expect(analyticalRegistration(caepfCompany)).toEqual({
      type: "caepf",
      label: "CAEPF",
      number: "12345678901234",
    });
    expect(
      analyticalRegistration({ registrationType: "cnpj", cnpj: null, caepf: null }),
    ).toEqual({ type: "cnpj", label: "CNPJ", number: null });
  });

  it("PDF v7: CAEPF na identificação e no cabeçalho; seção dos termos do período", () => {
    const input = ANALYTICAL_REPORT_SAMPLES.multissetor();
    const v7 = composeAnalyticalReportV7(input, noCycle(), {
      registration: analyticalRegistration(caepfCompany),
      custodyTransfers: analyticalCustodyTransfers(PERIOD, TERMS),
    });
    const html = buildAnalyticalReportPdfHtml(v7, pdfOptions);
    expect(html).toContain("<tr><td>CAEPF</td><td>12345678901234</td></tr>");
    expect(html).not.toContain("<tr><td>CNPJ</td>");
    expect(buildAnalyticalReportPdfHeaderHtml(v7, pdfOptions)).toContain(
      "CAEPF 12345678901234",
    );
    const section = html.slice(html.indexOf('id="transferencia-prontuarios"'));
    expect(section).toContain("Termos de transferência de prontuários no período");
    expect(section).toContain("01/11/2025");
    expect(section).toContain("Cancelado");
    expect(section).toContain("10/03/2026");
    expect(section).toContain("Aceito com ressalvas");
    expect(section).not.toContain("01/11/2026");
    expect(html).toContain("(conteúdo v7)");
  });

  it("PDF v7 com CNPJ alfanumérico formatado; sem termo, a seção diz que não houve", () => {
    const input = ANALYTICAL_REPORT_SAMPLES["pequena-empresa"]();
    const v7 = composeAnalyticalReportV7(input, noCycle(), {
      registration: analyticalRegistration(cnpjCompany),
      custodyTransfers: analyticalCustodyTransfers(PERIOD, []),
    });
    const html = buildAnalyticalReportPdfHtml(v7, pdfOptions);
    expect(html).toContain("<tr><td>CNPJ</td><td>12.ABC.345/01DE-35</td></tr>");
    expect(buildAnalyticalReportPdfHeaderHtml(v7, pdfOptions)).toContain(
      "CNPJ 12.ABC.345/01DE-35",
    );
    expect(html).toContain(
      "Nenhum termo de transferência de prontuários com data no período.",
    );
  });

  it('PDF v7 sem CNPJ cadastrado: "—", como na v6 (revisão F6, P3)', () => {
    const v7 = composeAnalyticalReportV7(
      ANALYTICAL_REPORT_SAMPLES["pequena-empresa"](),
      noCycle(),
      {
        registration: analyticalRegistration({
          registrationType: "cnpj",
          cnpj: null,
          caepf: null,
        }),
        custodyTransfers: analyticalCustodyTransfers(PERIOD, []),
      },
    );
    expect(buildAnalyticalReportPdfHtml(v7, pdfOptions)).toContain(
      "<tr><td>CNPJ</td><td>—</td></tr>",
    );
    expect(buildAnalyticalReportPdfHeaderHtml(v7, pdfOptions)).toContain("CNPJ — ·");
  });
});
