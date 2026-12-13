/**
 * Visualização protegida das versões antigas do relatório analítico (NOB-110, F4 §4.5): v2 e v3
 * recebem a proteção atual na visualização; v1, v4 e v5 saem como estão; o arquivo (JSON e hash)
 * nunca muda. Fictício.
 */
import { analyticalReportHash } from "@/shared/domains/medicine/analytical-report";
import { analyticalReportView } from "@/shared/domains/medicine/analytical-report-legacy-view";
import { composeAnalyticalReportV5 } from "@/shared/domains/medicine/analytical-report-v5";
import {
  multiSectorFixture,
  previousV4Content,
} from "../../../fixtures/analytical-report-samples";

const row = (
  code: string,
  performed: number,
  altered: unknown,
  normal: unknown,
  withoutInterpretation: unknown = 0,
  resultPending: unknown = 0,
) => ({
  procedureCode: code,
  description: `Procedimento ${code}`,
  performed,
  altered,
  normal,
  withoutInterpretation,
  resultPending,
});

/** v2 arquivada: só "<3" e totais brutos (a soma reabria a célula). */
const v2 = () => ({
  schemaVersion: 2,
  items: {
    a: { status: "available", total: 10, byType: [] },
    b: { status: "available", total: 15, byProcedure: [] },
    c: {
      status: "partial",
      altered: 3,
      normal: 10,
      withoutInterpretation: 2,
      resultPending: 0,
      byProcedure: [
        row("0281", 10, "<3", 8),
        row("0693", 3, 1, 2),
        row("0583", 2, "<3", "<3", "<3", "<3"),
      ],
    },
  },
});

/** v3 arquivada: a posição do "*" revelava a ordem (C-06). */
const v3 = () => ({
  schemaVersion: 3,
  items: {
    c: {
      status: "partial",
      altered: "*",
      normal: 12,
      withoutInterpretation: 4,
      resultPending: 0,
      byProcedure: [row("0281", 10, "<3", "*", 4), row("0693", 8, 0, 8)],
    },
  },
});

describe("visualização de legado", () => {
  it("v2: par alterados/normais protegido, linha pequena toda '<3' e totais '*'", () => {
    const original = v2();
    const hash = analyticalReportHash(original);
    const view = analyticalReportView(original);
    expect(view.schemaVersion).toBe(2);
    expect(view.legacyNotice).toMatch(/regra de proteção anterior \(v2\)/);
    const c = (view.content as ReturnType<typeof v2>).items.c;
    expect(c.byProcedure[0]).toMatchObject({ altered: "*", normal: "*" });
    // Valor numérico entre 1 e 2 arquivado na v2 (sem supressão) também é protegido.
    expect(c.byProcedure[1]).toMatchObject({ altered: "*", normal: "*" });
    expect(c.byProcedure[2]).toMatchObject({
      altered: "<3",
      normal: "<3",
      withoutInterpretation: "<3",
      resultPending: "<3",
    });
    expect(c).toMatchObject({
      altered: "*",
      normal: "*",
      withoutInterpretation: "*",
      resultPending: "*",
    });
    // O arquivo não muda: mesmo objeto, mesmo hash.
    expect(original).toEqual(v2());
    expect(analyticalReportHash(original)).toBe(hash);
  });

  it("v3: o '*' isolado vira o par; a ordem entre as células não aparece", () => {
    const view = analyticalReportView(v3());
    const c = (view.content as ReturnType<typeof v3>).items.c;
    expect(c.byProcedure[0]).toMatchObject({
      altered: "*",
      normal: "*",
      withoutInterpretation: 4,
    });
    expect(c.byProcedure[1]).toMatchObject({ altered: 0, normal: 8 });
    expect(c).toMatchObject({ altered: "*", normal: "*", withoutInterpretation: 4 });
    expect(view.legacyNotice).toMatch(/v3/);
  });

  it("v1 (sem schemaVersion), v4 e v5 saem como estão, sem aviso", () => {
    const v1 = { items: { c: { status: "insufficient" } } };
    expect(analyticalReportView(v1)).toEqual({
      schemaVersion: 1,
      content: v1,
      legacyNotice: null,
    });
    const v4 = previousV4Content();
    expect(analyticalReportView(v4).content).toBe(v4);
    expect(analyticalReportView(v4).legacyNotice).toBeNull();
    const v5 = composeAnalyticalReportV5(multiSectorFixture());
    expect(analyticalReportView(v5).content).toBe(v5);
  });
});
