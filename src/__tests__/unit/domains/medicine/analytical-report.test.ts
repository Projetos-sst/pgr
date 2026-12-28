/**
 * Relatório analítico (NOB-154, NR-7 7.6.2 a 7.6.6): período anual a partir do último relatório,
 * simplificação do 7.6.6, contagens sem duplicidade, informação insuficiente ≠ zero, comparação
 * só de indicadores equivalentes e nenhum dado individual. Fictício.
 */
import {
  analyticalReportHash,
  analyticalReportInputSchema,
  composeAnalyticalReport,
  countCats,
  countClinicalExams,
  countProcedureResults,
  protectResultTable,
  suppressSmallCell,
  countProcedures,
  periodIssues,
  simplificationEligibility,
  type AnalyticalReportInput,
  type ProcedureRow,
} from "@/shared/domains/medicine/analytical-report";

const TODAY = "2026-11-02";

function input(overrides: Partial<AnalyticalReportInput> = {}): AnalyticalReportInput {
  return {
    period: { periodStart: "2025-11-01", periodEnd: "2026-10-31" },
    company: { razaoSocial: "Empresa Fictícia", cnpj: "11222333000181", riskGrade: 3 },
    employees: 40,
    author: { name: "Dra. Coordenadora", registration: "CRM 1/MA" },
    simplified: false,
    clinical: {
      ...countClinicalExams([
        { employeeId: "e1", examType: "periodic", performedAt: "2026-03-01" },
        { employeeId: "e1", examType: "periodic", performedAt: "2026-03-01" },
        { employeeId: "e2", examType: "admissional", performedAt: "2026-04-01" },
      ]),
      unverifiedOrigin: 1,
    },
    complementary: countProcedures([
      { procedureCode: "0281", otherDescription: null },
      { procedureCode: "0281", otherDescription: null },
      { procedureCode: "9999", otherDescription: "Exame fictício" },
    ]),
    complementaryResults: countProcedureResults([
      {
        procedureCode: "0281",
        otherDescription: null,
        resultStatus: "available",
        resultInterpretation: "altered",
      },
      {
        procedureCode: "0281",
        otherDescription: null,
        resultStatus: "available",
        resultInterpretation: null,
      },
      { procedureCode: "9999", otherDescription: "Exame fictício" },
    ]),
    cats: countCats([{ type: "typical" }, { type: "occupational_disease" }], 1),
    previous: null,
    variationDiscussion: null,
    insufficiencyNote: null,
    ...overrides,
  };
}

describe("periodIssues", () => {
  it("anual a partir do último relatório; fim não futuro e até 12 meses", () => {
    expect(
      periodIssues({ periodStart: "2025-11-01", periodEnd: "2026-10-31" }, null, TODAY),
    ).toEqual([]);
    expect(
      periodIssues(
        { periodStart: "2025-11-01", periodEnd: "2026-11-01" },
        null,
        TODAY,
      ).map((i) => i.message),
    ).toEqual([expect.stringMatching(/até 2026-10-31/)]);
    expect(
      periodIssues({ periodStart: "2026-01-01", periodEnd: "2026-12-31" }, null, TODAY)[0]
        .message,
    ).toMatch(/futuro/);
    expect(
      periodIssues({ periodStart: "2026-03-01", periodEnd: "2026-02-01" }, null, TODAY)[0]
        .message,
    ).toMatch(/anterior ao início/);
    // Com relatório anterior, o período começa no dia seguinte (não no ano civil).
    expect(
      periodIssues(
        { periodStart: "2026-01-01", periodEnd: "2026-10-31" },
        { periodEnd: "2025-10-31" },
        TODAY,
      ),
    ).toEqual([
      { field: "periodStart", message: expect.stringMatching(/começa em 2025-11-01/) },
    ]);
    expect(
      periodIssues(
        { periodStart: "2025-11-01", periodEnd: "2026-10-31" },
        { periodEnd: "2025-10-31" },
        TODAY,
      ),
    ).toEqual([]);
  });

  it("entrada estrita, com datas ISO", () => {
    const ok = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
    expect(analyticalReportInputSchema.parse(ok).simplified).toBe(false);
    expect(
      analyticalReportInputSchema.safeParse({ ...ok, periodStart: "01/11/2025" }).success,
    ).toBe(false);
    expect(
      analyticalReportInputSchema.safeParse({ ...ok, abnormalResults: 0 }).success,
    ).toBe(false);
  });
});

describe("simplificationEligibility (7.6.6)", () => {
  it("GR 1–2 até 25; GR 3–4 até 10; sem grau não verificável", () => {
    expect(simplificationEligibility(1, 25).eligible).toBe(true);
    expect(simplificationEligibility(2, 26).eligible).toBe(false);
    expect(simplificationEligibility(3, 10).eligible).toBe(true);
    expect(simplificationEligibility(4, 11).eligible).toBe(false);
    expect(simplificationEligibility(null, 1)).toMatchObject({
      eligible: false,
      basis: expect.stringMatching(/não cadastrado/),
    });
  });
});

describe("contagens", () => {
  it("exames clínicos distintos por funcionário, tipo e data; procedimentos e CAT por tipo", () => {
    expect(input().clinical).toMatchObject({ total: 2, duplicatesIgnored: 1 });
    expect(input().clinical.byType.map((t) => [t.examType, t.count])).toEqual([
      ["admissional", 1],
      ["periodic", 1],
    ]);
    expect(input().complementary).toEqual({
      total: 3,
      byProcedure: [
        { procedureCode: "0281", description: "Audiometria tonal ocupacional", count: 2 },
        { procedureCode: "9999", description: "Exame fictício", count: 1 },
      ],
    });
    expect(input().cats).toMatchObject({ total: 2, withoutIssueDate: 1 });
  });
});

describe("countProcedureResults (alínea c, v2/v3)", () => {
  it("alterado e normal só pela interpretação; sem interpretação e pendente à parte, por procedimento", () => {
    const result = countProcedureResults([
      {
        procedureCode: "0281",
        otherDescription: null,
        resultStatus: "available",
        resultInterpretation: "altered",
      },
      {
        procedureCode: "0281",
        otherDescription: null,
        resultStatus: "available",
        resultInterpretation: "altered",
      },
      {
        procedureCode: "0281",
        otherDescription: null,
        resultStatus: "available",
        resultInterpretation: "normal",
      },
      {
        procedureCode: "0281",
        otherDescription: null,
        resultStatus: "available",
        resultInterpretation: null,
      },
      {
        procedureCode: "0281",
        otherDescription: null,
        resultStatus: "pending",
        resultInterpretation: null,
      },
      {
        procedureCode: "0693",
        otherDescription: null,
        resultStatus: "available",
        resultInterpretation: "normal",
      },
      { procedureCode: "9999", otherDescription: "Exame fictício" },
    ]);
    // Célula pequena (decisão de produto, LGPD; ANAMT-RQ-18): procedimento com menos de 3
    // realizados tem as quatro células "<3"; alterados ou normais de 1 a 2 → alterados e normais
    // "*" (v4, auditoria C-06: conjunto fixo, sem depender dos valores; antes, os dois saíam "<3").
    // 0281: alterados + normais = 5 − 1 − 1 = 3, um deles de 1 a 2 → 1+2 ou 2+1, nada a deduzir.
    // Totais: toda coluna tem célula suprimida em algum procedimento → "*".
    expect(result).toEqual({
      altered: "*",
      normal: "*",
      withoutInterpretation: "*",
      resultPending: "*",
      byProcedure: [
        {
          procedureCode: "0281",
          description: "Audiometria tonal ocupacional",
          performed: 5,
          altered: "*",
          normal: "*",
          withoutInterpretation: 1,
          resultPending: 1,
        },
        expect.objectContaining({
          procedureCode: "0693",
          performed: 1,
          altered: "<3",
          normal: "<3",
          withoutInterpretation: "<3",
          resultPending: "<3",
        }),
        expect.objectContaining({
          procedureCode: "9999",
          description: "Exame fictício",
          performed: 1,
          withoutInterpretation: "<3",
        }),
      ],
    });
    expect(derivableCells(result)).toEqual([]);
    // Só agregados por procedimento: nada de trabalhador.
    expect(Object.keys(result.byProcedure[0]).sort()).toEqual([
      "altered",
      "description",
      "normal",
      "performed",
      "procedureCode",
      "resultPending",
      "withoutInterpretation",
    ]);
    expect(countProcedureResults([])).toEqual({
      altered: 0,
      normal: 0,
      withoutInterpretation: 0,
      resultPending: 0,
      byProcedure: [],
    });
  });

  it('supressão de célula pequena: 0 fica 0, 1–2 vira "<3", 3 ou mais aparece; total < 3 suprime', () => {
    expect([0, 1, 2, 3, 7].map((n) => suppressSmallCell(n, 10))).toEqual([
      0,
      "<3",
      "<3",
      3,
      7,
    ]);
    expect([0, 1, 2].map((n) => suppressSmallCell(n, 2))).toEqual(["<3", "<3", "<3"]);
    expect(suppressSmallCell(0, 0)).toBe(0);
    const row = (interpretation: "altered" | "normal") => ({
      procedureCode: "0281",
      otherDescription: null,
      resultStatus: "available" as const,
      resultInterpretation: interpretation,
    });
    // Empresa com 1 trabalhador: nada revela o resultado dele.
    expect(countProcedureResults([row("altered")])).toMatchObject({
      altered: "<3",
      normal: "<3",
      byProcedure: [{ performed: 1, altered: "<3", normal: "<3" }],
    });
    const many = countProcedureResults([
      row("altered"),
      row("altered"),
      row("altered"),
      row("normal"),
      row("normal"),
      row("normal"),
      row("normal"),
    ]);
    expect(many.byProcedure[0]).toMatchObject({ altered: 3, normal: 4 });
  });

  it("A4: o exemplo da revisão — 10 realizados, 8 normais, 2 alterados — não revela os alterados", () => {
    const rows = [
      ...Array.from({ length: 8 }, () => resultRow("0281", "normal")),
      resultRow("0281", "altered"),
      resultRow("0281", "altered"),
    ];
    const result = countProcedureResults(rows);
    expect(result.byProcedure[0]).toMatchObject({
      performed: 10,
      altered: "*",
      normal: "*",
      // Antes da A4: normal 8, sem interpretação 0, pendente 0 → alterados = 10 − 8 = 2.
    });
    const published = RESULT_KEYS.filter(
      (k) => typeof result.byProcedure[0][k] === "number",
    );
    expect(published.length).toBeLessThanOrEqual(2);
    expect(derivableCells(result)).toEqual([]);
  });

  it('C-06 (R-10): 10 realizados, 2 alterados, 4 normais, 4 sem interpretação — a posição do "*" não revela mais os alterados', () => {
    const rows = (altered: number, normal: number) => [
      ...Array.from({ length: altered }, () => resultRow("0281", "altered")),
      ...Array.from({ length: normal }, () => resultRow("0281", "normal")),
      ...Array.from({ length: 4 }, () => resultRow("0281", null)),
    ];
    const published = countProcedureResults(rows(2, 4));
    // Antes (v3): "<3", "*", 4, 0 — com (1, 5) o "*" cairia em "sem interpretação", logo alterados = 2.
    expect(published.byProcedure[0]).toMatchObject({
      altered: "*",
      normal: "*",
      withoutInterpretation: 4,
      resultPending: 0,
    });
    // A saída não depende de qual combinação compatível gerou a tabela.
    for (const [a, n] of [
      [1, 5],
      [5, 1],
      [4, 2],
    ])
      expect(countProcedureResults(rows(a, n))).toEqual(published);
    expect(derivableCells(published)).toEqual([]);
  });

  it("A4/C-06: nenhuma célula suprimida é dedutível por quem conhece o algoritmo (força bruta, agrupando pela saída)", () => {
    // Gerador determinístico (sem Math.random): tabelas pequenas de 1 a 3 procedimentos.
    let seed = 20261210;
    const next = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 8) % n;
    };
    const kinds = ["altered", "normal", null, "pending"] as const;
    let checked = 0;
    for (let t = 0; t < 400; t++) {
      const procedures = 1 + next(3);
      const rows = Array.from({ length: procedures }).flatMap((_, i) =>
        Array.from({ length: next(procedures === 3 ? 6 : 9) }, () =>
          resultRow(["0281", "0693", "0296"][i], kinds[next(4)]),
        ),
      );
      const result = countProcedureResults(rows);
      expect(derivableCells(result)).toEqual([]);
      checked += 1;
    }
    expect(checked).toBe(400);
  });
});

const RESULT_KEYS = [
  "altered",
  "normal",
  "withoutInterpretation",
  "resultPending",
] as const;

function resultRow(
  code: string,
  kind: "altered" | "normal" | "pending" | null,
): ProcedureRow {
  return {
    procedureCode: code,
    otherDescription: null,
    resultStatus: kind === "pending" ? "pending" : "available",
    resultInterpretation: kind === "pending" ? null : kind,
  };
}

/**
 * Verificador por força bruta que CONHECE o algoritmo (auditoria C-06): enumera todas as tabelas
 * compatíveis com os realizados por procedimento (alínea b, públicos), fica só com as que o
 * algoritmo publicaria exatamente como foi publicado (linha a linha e totais) e devolve as células
 * suprimidas que têm um único valor possível nesse grupo (dedutíveis). Modelar "*" como "qualquer
 * valor" sem a regra de escolha escondia a dedução pela posição do "*".
 */
function derivableCells(result: ReturnType<typeof countProcedureResults>): string[] {
  type Counts = { performed: number } & Record<(typeof RESULT_KEYS)[number], number>;
  const compositions = (performed: number): number[][] => {
    const out: number[][] = [];
    for (let a = 0; a <= performed; a++)
      for (let n = 0; a + n <= performed; n++)
        for (let w = 0; a + n + w <= performed; w++)
          out.push([a, n, w, performed - a - n - w]);
    return out;
  };
  const counts = (performed: number, v: number[]): Counts => ({
    performed,
    altered: v[0],
    normal: v[1],
    withoutInterpretation: v[2],
    resultPending: v[3],
  });
  const same = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    RESULT_KEYS.every((k) => a[k] === b[k]);
  // A marcação de cada linha só depende da própria linha: candidatas = composições que o algoritmo
  // publica igual à linha publicada.
  const procedures = result.byProcedure.map((p) => ({
    performed: p.performed,
    options: compositions(p.performed).filter((v) => {
      const row = counts(p.performed, v);
      return same(protectResultTable([row, row])[1], p);
    }),
  }));
  const totalPerformed = procedures.reduce((t, p) => t + p.performed, 0);
  const seen = new Map<string, Set<number>>();
  const note = (key: string, value: number) =>
    seen.set(key, (seen.get(key) ?? new Set()).add(value));
  const walk = (i: number, chosen: number[][]) => {
    if (i === procedures.length) {
      const sums = RESULT_KEYS.map((_, c) => chosen.reduce((t, row) => t + row[c], 0));
      const published = protectResultTable([
        counts(totalPerformed, sums),
        ...chosen.map((row, r) => counts(procedures[r].performed, row)),
      ]);
      if (!same(published[0], result)) return;
      chosen.forEach((row, r) => row.forEach((v, c) => note(`${r}:${c}`, v)));
      sums.forEach((v, c) => note(`total:${c}`, v));
      return;
    }
    for (const option of procedures[i].options) walk(i + 1, [...chosen, option]);
  };
  walk(0, []);
  const suppressed = [
    ...result.byProcedure.flatMap((p, r) =>
      RESULT_KEYS.map((k, c) => (typeof p[k] === "number" ? null : `${r}:${c}`)),
    ),
    ...RESULT_KEYS.map((k, c) => (typeof result[k] === "number" ? null : `total:${c}`)),
  ].filter((key): key is string => key !== null);
  return suppressed.filter((key) => (seen.get(key)?.size ?? 0) < 2);
}

describe("composeAnalyticalReport", () => {
  it("c parcial (v2) por procedimento; d informação insuficiente, nunca zero; dispensa do 7.7.4 não presumida", () => {
    const content = composeAnalyticalReport(input());
    expect(content.schemaVersion).toBe(4);
    // v3 (A4), mantido na v4 (C-06): procedimentos com menos de 3 realizados têm as quatro células "<3"; nos totais, toda
    // coluna com célula suprimida sai "*".
    expect(content.items.c).toMatchObject({
      status: "partial",
      altered: "*",
      normal: "*",
      withoutInterpretation: "*",
      resultPending: "*",
      note: expect.stringMatching(/não são contados como normais nem como alterados/),
      suppression: expect.stringContaining("ANAMT-RQ-18"),
      reference: "NR-7 7.6.2 c; 7.6.4",
    });
    expect(content.items.d).toMatchObject({ status: "insufficient" });
    expect(JSON.stringify(content.items.d)).not.toMatch(/"total"|"count"/);
    expect(content.items.e).toMatchObject({ status: "registered_only", total: 2 });
    expect(content.items.f).toMatchObject({ status: "no_previous" });
    expect(content.exemption).toMatchObject({ status: "not_verifiable" });
    expect(content.transferredRecords.status).toBe("not_recorded");
    expect(content.presentation.status).toBe("pending");
    expect(content.status).toBe("preview");
    expect(JSON.stringify(content)).not.toMatch(/e1|e2/);
  });

  it("simplificado (7.6.6): só a e b; c a f não exigidas", () => {
    const content = composeAnalyticalReport(input({ simplified: true }));
    for (const key of ["c", "d", "e", "f"] as const)
      expect(content.items[key]).toMatchObject({ status: "not_required" });
    expect(content.items.a.status).toBe("available");
  });

  it("f: compara indicadores equivalentes e guarda a discussão do coordenador", () => {
    const previous = composeAnalyticalReport(
      input({
        period: { periodStart: "2024-11-01", periodEnd: "2025-10-31" },
        clinical: {
          ...countClinicalExams([
            { employeeId: "e3", examType: "periodic", performedAt: "2025-03-01" },
          ]),
          unverifiedOrigin: 0,
        },
        cats: countCats([], 0),
      }),
    );
    const content = composeAnalyticalReport(
      input({
        previous: {
          id: "r1",
          version: 1,
          periodStart: "2024-11-01",
          periodEnd: "2025-10-31",
          content: previous,
        },
        variationDiscussion: "Discussão fictícia escrita pela coordenadora.",
      }),
    );
    expect(content.items.f.status).toBe("compared");
    if (content.items.f.status !== "compared") throw new Error();
    expect(content.items.f.comparisons).toEqual(
      expect.arrayContaining([
        {
          indicator: "Exames clínicos realizados",
          previous: 1,
          current: 2,
          difference: 1,
        },
        { indicator: "CAT registradas", previous: 0, current: 2, difference: 2 },
      ]),
    );
    expect(content.items.f.discussion).toBe(
      "Discussão fictícia escrita pela coordenadora.",
    );
    expect(content.period.basis).toMatch(/versão 1/);
    // Relatório anterior simplificado: CAT não é comparável.
    const simplifiedPrevious = composeAnalyticalReport(
      input({
        period: { periodStart: "2024-11-01", periodEnd: "2025-10-31" },
        simplified: true,
      }),
    );
    const vsSimplified = composeAnalyticalReport(
      input({
        previous: {
          id: "r1",
          version: 1,
          periodStart: "2024-11-01",
          periodEnd: "2025-10-31",
          content: simplifiedPrevious,
        },
        variationDiscussion: "Texto.",
      }),
    );
    if (vsSimplified.items.f.status !== "compared") throw new Error();
    expect(vsSimplified.items.f.comparisons.map((c) => c.indicator)).not.toContain(
      "CAT registradas",
    );
  });

  it("hash estável e sensível ao conteúdo", () => {
    const content = composeAnalyticalReport(input());
    expect(analyticalReportHash(content)).toBe(
      analyticalReportHash(JSON.parse(JSON.stringify(content))),
    );
    expect(
      analyticalReportHash(composeAnalyticalReport(input({ employees: 41 }))),
    ).not.toBe(analyticalReportHash(content));
  });
});
