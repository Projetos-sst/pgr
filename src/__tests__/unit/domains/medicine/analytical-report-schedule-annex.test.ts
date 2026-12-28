/**
 * NOB-110, F5b §8.2: relatório analítico conteúdo v6 com o anexo programado × realizado (Anexo IV
 * do modelo anual). Recorte ao período, um bloco por ciclo, `not_registered`/`not_baselined`, só
 * agregado. Prova de que a v5 não muda: para cada amostra da F4, o conteúdo v5 e o HTML do PDF têm
 * os mesmos SHA-256 gravados ANTES da F5b (HEAD 7d9639a2). Fictício (EXEMPLO).
 */
import { createHash } from "node:crypto";

import { buildActionScheduleView } from "@/shared/domains/medicine/action-schedule";
import {
  analyticalScheduleAnnex,
  ANNEX_NOT_BASELINED_NOTE,
  ANNEX_NOT_REGISTERED_NOTE,
} from "@/shared/domains/medicine/action-schedule-documents";
import { analyticalReportHash } from "@/shared/domains/medicine/analytical-report";
import { buildAnalyticalReportPdfHtml } from "@/shared/domains/medicine/analytical-report-pdf-template";
import { composeAnalyticalReportV5 } from "@/shared/domains/medicine/analytical-report-v5";
import {
  ANALYTICAL_REPORT_SCHEMA_VERSION,
  composeAnalyticalReportV6,
} from "@/shared/domains/medicine/analytical-report-v6";

import { cycleScenario } from "../../../fixtures/action-schedule-documents";
import { ANALYTICAL_REPORT_SAMPLES } from "../../../fixtures/analytical-report-samples";

/** [SHA-256 do conteúdo v5, SHA-256 do HTML do PDF], gerados pelo código antes da F5b. */
const V5_HASHES: Record<string, [string, string]> = {
  "pequena-empresa": [
    "80c575cc7f17eb160b8e8ee38b5bf3d32607a9162134ca5bf01bf28507a82cc8",
    "b6505b5347dccd71587789728059bcf74f6e99f6b931be4d242ea3f14f2a790b",
  ],
  multissetor: [
    "872c609ec9ae94a886284661e1df92eda5137044f22ec2aaba03afb8dbfc2785",
    "206bcb3fbd950012c383f1f773e8f2f910ce523f50e4aef9631c497b11f84bfe",
  ],
  "historico-comparativo": [
    "5e6db3fbb2b0d9766d17cec5d5d30c5f4659c5977ef5ebbe11bae7df1463f38e",
    "705864b1ec79b5be149b31621e8887a6f5098dc19f0838d782ef85ed83abe1d8",
  ],
  simplificado: [
    "2e8e7ab00c34a78ae63a93d7c74b2eb688bf96230569f784e39f7f85697431ff",
    "d08036d8221147299261811de063be1d00f021e1633f41aafd22e07d85271641",
  ],
  "dados-insuficientes": [
    "5c62b1af657029b3989387cfdafca7a9c002593f5a9f5ded6b0119edda056964",
    "073649ecc21016ef9636254a94123abf59b746b36520d278c3bee1bd6dd5b15a",
  ],
  "grupos-pequenos": [
    "5ad8f9706279147adb1e56d917dd13b2921810389d7a1f9cd23fbd968e6c701e",
    "7469b2a4a5bcfe5a13880d87606cbd3d028688d694b9216b655f5d4921304212",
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

/** Período das amostras da F4 (nov/2025 a out/2026) cruzando dois ciclos de julho. */
const PERIOD = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
const REFERENCE = "2026-10-31";

function view(start: string) {
  const s = cycleScenario(start);
  return buildActionScheduleView({ ...s, asOf: REFERENCE });
}

function twoCycles() {
  return analyticalScheduleAnnex({
    period: PERIOD,
    referenceDate: REFERENCE,
    views: [view("2026-07"), view("2025-07")],
    draftCycles: [],
  });
}

describe("relatório analítico v6: anexo do cronograma anual (F5b §8.2)", () => {
  it("v5 arquivada: mesmo SHA-256 do conteúdo e mesmo HTML de antes da F5b (todas as amostras)", () => {
    for (const [name, fixture] of Object.entries(ANALYTICAL_REPORT_SAMPLES)) {
      const content = composeAnalyticalReportV5(fixture());
      expect(content.schemaVersion).toBe(5);
      expect(content.schedule.status).toBe("not_included");
      expect([name, analyticalReportHash(content)]).toEqual([name, V5_HASHES[name][0]]);
      const html = buildAnalyticalReportPdfHtml(content, pdfOptions);
      expect([name, sha(html)]).toEqual([name, V5_HASHES[name][1]]);
      expect(html).not.toContain("Anexo — Cronograma anual");
    }
  });

  it("v6 = conteúdo v5 inteiro (mesma proteção) + o anexo no campo `schedule`", () => {
    expect(ANALYTICAL_REPORT_SCHEMA_VERSION).toBe(6);
    const input = ANALYTICAL_REPORT_SAMPLES["grupos-pequenos"]();
    const v5 = composeAnalyticalReportV5(input);
    const annex = twoCycles();
    const v6 = composeAnalyticalReportV6(input, annex);
    expect(v6.schemaVersion).toBe(6);
    expect(v6.schedule).toBe(annex);
    const { schemaVersion: a, schedule: b, ...rest6 } = v6;
    const { schemaVersion: c, schedule: d, ...rest5 } = v5;
    expect([a, c, b.status, d.status]).toEqual([6, 5, "included", "not_included"]);
    // Itens, recortes protegidos e parâmetros da proteção: idênticos à v5.
    expect(rest6).toEqual(rest5);
  });

  it("dois ciclos de julho: um bloco por ciclo, meses recortados ao período", () => {
    const annex = twoCycles();
    if (annex.status !== "included") throw new Error("esperado anexo");
    expect(annex.cycles.map((c) => c.startMonth)).toEqual(["2025-07", "2026-07"]);
    expect(annex.cycles[0].months.map((m) => m.label)).toEqual([
      "11/25",
      "12/25",
      "01/26",
      "02/26",
      "03/26",
      "04/26",
      "05/26",
      "06/26",
    ]);
    expect(annex.cycles[1].months.map((m) => m.label)).toEqual([
      "07/26",
      "08/26",
      "09/26",
      "10/26",
    ]);
    // Cada linha leva programado e realizado só dos meses recortados.
    for (const cy of annex.cycles)
      for (const r of cy.rows) {
        expect(r.programmed).toHaveLength(cy.months.length);
        expect(r.realizedCells).toHaveLength(cy.months.length);
      }
    // 2º ciclo (jul/2026), campanha maio→junho do roteiro = set→out/2026 no recorte.
    const campaign = annex.cycles[1].rows.find((r) => r.item === 7)!;
    expect(campaign.programmed).toEqual(["", "", "→10/26", "P*"]);
    expect(campaign.reschedules).toEqual([
      {
        from: "09/26",
        to: "10/26",
        reason: "Fornecedor EXEMPLO remarcou o material da campanha.",
      },
    ]);
    // Indicadores do ciclo até a referência, com o denominador escrito.
    const i1 = annex.cycles[1].indicators.find((i) => i.key === "I1")!;
    expect(i1.text).toMatch(/^\d+,\d % \(\d+ ÷ \d+, sobre ações da programação original/);
    expect(annex.cycles[0].referenceMonth).toBe("2026-06");
    expect(annex.cycles[1].referenceMonth).toBe("2026-10");
  });

  it("sem ciclo: not_registered; só rascunho: not_baselined; rascunho ao lado de aprovado: nota", () => {
    expect(
      analyticalScheduleAnnex({
        period: PERIOD,
        referenceDate: REFERENCE,
        views: [],
        draftCycles: [],
      }),
    ).toMatchObject({ status: "not_registered", note: ANNEX_NOT_REGISTERED_NOTE });
    const draft = analyticalScheduleAnnex({
      period: PERIOD,
      referenceDate: REFERENCE,
      views: [],
      draftCycles: ["2026-07-01"],
    });
    expect(draft.status).toBe("not_baselined");
    expect(draft.note).toContain(ANNEX_NOT_BASELINED_NOTE);
    expect(draft.note).toContain("07/2026");
    const mixed = analyticalScheduleAnnex({
      period: PERIOD,
      referenceDate: REFERENCE,
      views: [view("2025-07")],
      draftCycles: ["2026-07-01"],
    });
    expect(mixed).toMatchObject({ status: "included" });
    if (mixed.status === "included") {
      expect(mixed.cycles).toHaveLength(1);
      expect(mixed.draftNote).toContain("07/2026");
    }
  });

  it("só agregado: nenhum id de trabalhador, de meta, de evento ou de campanha no anexo", () => {
    const json = JSON.stringify(twoCycles());
    expect(json).not.toMatch(/emp-\d/);
    expect(json).not.toMatch(/-t\d|-e\d{3}|-camp\d|-a\d/);
    expect(json).not.toMatch(/employeeId|targetId|eventId|responsibleUserId/);
    // Nada por grupo (GES, função, unidade).
    expect(json).not.toMatch(/byGroup|"ges"|jobRole|workUnit/);
  });

  it("PDF v6: anexo no formato do Anexo IV (duas linhas por ação), legenda em texto", () => {
    const input = ANALYTICAL_REPORT_SAMPLES.multissetor();
    const v6 = composeAnalyticalReportV6(input, twoCycles());
    const html = buildAnalyticalReportPdfHtml(v6, pdfOptions);
    const annex = html.slice(html.indexOf('id="anexo-cronograma"'));
    expect(annex).toContain("Anexo — Cronograma anual: programado × realizado");
    expect(annex).toContain("Ciclo 07/2025 a 06/2026");
    expect(annex).toContain("Ciclo 07/2026 a 06/2027");
    expect(annex).toContain("<td>Programado</td>");
    expect(annex).toContain("<td>Realizado</td>");
    expect(annex).toContain("Observação de adiamentos");
    expect(annex).toContain("Legenda (texto, nunca só cor)");
    expect(annex).toContain("Data de referência: <strong>31/10/2026</strong>");
    expect(annex).not.toMatch(/emp-\d/);
    // O anexo vem depois da apresentação; as seções da v5 continuam iguais antes dele.
    const v5Html = buildAnalyticalReportPdfHtml(
      composeAnalyticalReportV5(input),
      pdfOptions,
    );
    const v5Like = v5Html.replace("(conteúdo v5)", "(conteúdo v6)");
    expect(html.slice(0, html.indexOf("<style>\nh2.annex"))).toBe(
      v5Like.slice(0, v5Like.indexOf("\n</body>")),
    );
  });

  it("PDF v6 sem ciclo: seção do anexo com a situação em texto", () => {
    const input = ANALYTICAL_REPORT_SAMPLES["pequena-empresa"]();
    const html = buildAnalyticalReportPdfHtml(
      composeAnalyticalReportV6(
        input,
        analyticalScheduleAnnex({
          period: PERIOD,
          referenceDate: REFERENCE,
          views: [],
          draftCycles: [],
        }),
      ),
      pdfOptions,
    );
    expect(html).toContain("Situação: <strong>ciclo não cadastrado</strong>");
    expect(html).toContain(ANNEX_NOT_REGISTERED_NOTE);
  });
});
