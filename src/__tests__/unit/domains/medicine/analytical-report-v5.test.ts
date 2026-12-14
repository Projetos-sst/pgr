/**
 * Relatório analítico v5 (NOB-110, F4; NR-7 7.6.2 a 7.6.6): contagem, percentuais com denominador,
 * efetivo, 7.6.6, dispensa nunca presumida, previstos sem número inventado, prontuários
 * transferidos, comparação só de células publicadas, hash estável e proteção nas seis amostras.
 * Tudo fictício.
 */
import { analyticalReportHash } from "@/shared/domains/medicine/analytical-report";
import {
  analyticalReportRevisionSchema,
  analyticalReportV5InputSchema,
  ANALYTICAL_REPORT_SCHEMA_VERSION,
  composeAnalyticalReportV5,
  exemptionConditions,
  forecastNextPeriod,
  formatPercentage,
  INSUFFICIENT,
  percentage,
  protectedSnapshotOf,
  simplificationEligibilityV5,
  transferredRecordsItem,
  workforceDivergences,
  workforceFigures,
  type AnalyticalReportV5Input,
  type V5ProcedureRow,
} from "@/shared/domains/medicine/analytical-report-v5";
import {
  headcountReconciliationProblems,
  pcmsoHeadcount,
} from "@/shared/domains/medicine/pcmso-definitive";
import { procedureLabel } from "@/shared/domains/medicine/interpretation-criteria";
import type { NominalSchedule } from "@/shared/domains/medicine/nominal-schedule";
import {
  ANALYTICAL_REPORT_SAMPLES,
  multiSectorFixture,
  smallGroupsFixture,
  withHistoryFixture,
} from "../../../fixtures/analytical-report-samples";

const compose = (input: AnalyticalReportV5Input) => composeAnalyticalReportV5(input);
type Content = ReturnType<typeof compose>;
type PartialC = Extract<Content["items"]["c"], { status: "partial" }>;
const itemC = (content: Content) => content.items.c as PartialC;

describe("relatório analítico v5 — conteúdo", () => {
  it("grava a versão 5 e os parâmetros da proteção", () => {
    const content = compose(multiSectorFixture());
    expect(content.schemaVersion).toBe(ANALYTICAL_REPORT_SCHEMA_VERSION);
    expect(ANALYTICAL_REPORT_SCHEMA_VERSION).toBe(5);
    expect(content.suppression).toMatchObject({
      ruleVersion: "v5-hierarchical",
      kCell: 3,
      kGroup: 5,
      revisionDiffThreshold: 3,
      dimension: "ges",
    });
  });

  it("aptidão nunca entra em anormais: o exame clínico não tem coluna de resultado", () => {
    const content = compose(multiSectorFixture());
    expect(content.items.a).not.toHaveProperty("altered");
    expect(JSON.stringify(content.items.a)).not.toMatch(/inapt|aptid[aã]o.*alterad/i);
    expect(content.items.a.criteria).toMatch(/Aptidão não é resultado/);
  });

  it("avulso entra em b e, em c, só como pendente ou sem interpretação; nunca em a", () => {
    const base = multiSectorFixture();
    const standalone: V5ProcedureRow[] = [
      {
        employeeId: "x1",
        procedureCode: "0583",
        otherDescription: null,
        resultStatus: "available",
        // Mesmo que viesse interpretação, o avulso não guarda e não conta como alterado.
        resultInterpretation: "altered",
        standalone: true,
        group: "GES 01 — Extrusão",
      },
      {
        employeeId: "x2",
        procedureCode: "0583",
        otherDescription: null,
        resultStatus: "pending",
        resultInterpretation: null,
        standalone: true,
        group: "GES 01 — Extrusão",
      },
    ];
    const content = compose({
      ...base,
      procedureRows: standalone,
      clinicalRows: [],
    });
    expect(content.items.a.total).toBe(0);
    expect(content.items.b.total).toBe(2);
    expect(content.items.b.standaloneTotal).toBe(2);
    const c = itemC(content);
    expect(c.byProcedure[0]).toMatchObject({ performed: 2 });
    // Dois realizados: "<3" (célula pequena), nunca "1 alterado".
    expect(c.byProcedure[0].altered).toBe("<3");
    const big = compose({
      ...base,
      clinicalRows: [],
      procedureRows: Array.from({ length: 6 }, (_, i) => ({
        ...standalone[i % 2],
        employeeId: `y${i}`,
      })),
    });
    expect(itemC(big).byProcedure[0]).toMatchObject({
      performed: 6,
      altered: 0,
      normal: 0,
      withoutInterpretation: 3,
      resultPending: 3,
    });
  });

  it("0295 lançado como complementar fica fora de b e c e é contado à parte", () => {
    const content = compose({ ...multiSectorFixture(), clinicalCodeIgnored: 4 });
    expect(content.items.b.clinicalCodeIgnored).toBe(4);
    expect(content.items.b.byProcedure.map((p) => p.procedureCode)).not.toContain("0295");
  });

  it("o conteúdo não guarda id, nome nem célula bruta de pessoa", () => {
    for (const make of Object.values(ANALYTICAL_REPORT_SAMPLES)) {
      const json = JSON.stringify(compose(make()));
      expect(json).not.toMatch(/"(employeeId|cpf|name_)"/);
      expect(json).not.toMatch(/"[a-z]\d{3}"/); // ids fictícios das fixtures (a001, b002…)
    }
  });
});

describe("percentuais com denominador explícito", () => {
  it("escreve numerador, denominador e o nome do denominador", () => {
    const p = percentage(3, 20, "resultados interpretados");
    expect(p).toMatchObject({ status: "published", percent: 15 });
    expect(formatPercentage(p)).toBe("15,0 % (3 ÷ 20, sobre resultados interpretados)");
  });

  it("célula protegida não tem percentual; denominador zero ou desconhecido → insuficiente", () => {
    expect(percentage("*", 20, "x").status).toBe("protected");
    expect(percentage(2, "<3", "x").status).toBe("protected");
    expect(formatPercentage(percentage(0, 0, "realizados"))).toMatch(INSUFFICIENT);
    expect(formatPercentage(percentage(3, null, "efetivo médio"))).toMatch(INSUFFICIENT);
  });

  it("% de alterados sobre interpretados, com a cobertura ao lado (D2)", () => {
    const c = itemC(compose(multiSectorFixture()));
    const hemo = c.byProcedure.find((p) => p.procedureCode === "0693")!;
    expect(formatPercentage(hemo.alteredPercent)).toBe(
      "15,0 % (3 ÷ 20, sobre resultados interpretados)",
    );
    expect(formatPercentage(hemo.interpretationCoverage)).toBe(
      "100,0 % (20 ÷ 20, sobre realizados)",
    );
    const audio = c.byProcedure.find((p) => p.procedureCode === "0281")!;
    expect(audio.altered).toBe("*");
    expect(audio.alteredPercent.status).toBe("protected");
  });
});

describe("efetivo", () => {
  const period = { start: "2025-11-01", end: "2026-10-31" };
  it("início, fim e médio pelas datas de admissão e desligamento", () => {
    const w = workforceFigures({
      employees: [
        {
          status: "active",
          admissionDate: "2020-01-01",
          dismissalDate: null,
          group: "G",
        },
        {
          status: "active",
          admissionDate: "2026-02-01",
          dismissalDate: null,
          group: "G",
        },
        {
          status: "dismissed",
          admissionDate: "2020-01-01",
          dismissalDate: "2026-01-15",
          group: "G",
        },
        {
          status: "on_leave",
          admissionDate: "2021-05-01",
          dismissalDate: null,
          group: "G",
        },
      ],
      period,
      generatedOn: "2026-11-20",
      plannedPgr: 4,
      evaluatedWorkers: 3,
    });
    expect(w.periodStart).toBe(3);
    expect(w.periodEnd).toBe(3);
    expect(w.mean).toBe(3);
    expect(w.atGeneration).toBe(3);
    expect(formatPercentage(w.coverage)).toBe(
      "100,0 % (3 ÷ 3, sobre efetivo médio do período)",
    );
  });

  it("sem data de admissão ou desligado sem data → informação insuficiente (nunca zero)", () => {
    const w = workforceFigures({
      employees: [
        { status: "active", admissionDate: null, dismissalDate: null, group: "G" },
        {
          status: "active",
          admissionDate: "2020-01-01",
          dismissalDate: null,
          group: "G",
        },
      ],
      period,
      generatedOn: "2026-11-20",
      plannedPgr: null,
      evaluatedWorkers: 1,
    });
    expect(w.mean).toBeNull();
    expect(w.coverage.status).toBe("insufficient");
    const mean = w.figures.find((f) => f.key === "mean")!;
    expect(mean.note).toMatch(INSUFFICIENT);
  });
});

describe("efetivo — divergências com fonte e data (mesma regra do PCMSO)", () => {
  const structure = {
    workUnits: [
      { name: "Unidade EXEMPLO", type: null, status: "active", city: null, state: null },
    ],
    ges: [{ id: "g1", name: "GES 01", workUnitName: "Unidade EXEMPLO" }],
    gesJobRoles: [
      { gesId: "g1", jobRoleTitle: "Operador", workerCount: 5, workSchedule: null },
    ],
    employees: [
      {
        status: "active" as const,
        gesName: "GES 01",
        jobRoleTitle: "Operador",
        workUnitName: "Unidade EXEMPLO",
      },
      {
        status: "active" as const,
        gesName: "GES 01",
        jobRoleTitle: "Operador",
        workUnitName: "Unidade EXEMPLO",
      },
      {
        status: "on_leave" as const,
        gesName: "GES 01",
        jobRoleTitle: "Operador",
        workUnitName: "Unidade EXEMPLO",
      },
    ],
  };

  it("previsto × cadastro e geração × fim do período, sem ajustar os números", () => {
    const headcount = pcmsoHeadcount({
      structure,
      scheduleEmployees: null,
      referenceDate: "2026-11-20",
    });
    // A reconciliação do PCMSO fecha (a divergência está sinalizada).
    expect(headcountReconciliationProblems(headcount)).toEqual([]);
    const divergences = workforceDivergences({
      headcount,
      generatedOn: "2026-11-20",
      atGeneration: 3,
      periodEnd: { date: "2026-10-31", value: 4 },
    });
    expect(divergences).toEqual([
      expect.stringMatching(
        /^Efetivo previsto na estrutura do PGR: 5; empregados no cadastro de trabalhadores: 3 .*data de referência: 2026-11-20/,
      ),
      expect.stringMatching(/^GES 01 · Operador: 5 previsto\(s\).*3 no cadastro/),
      expect.stringMatching(
        /3 ativo\(s\) e afastado\(s\) na data da geração \(2026-11-20\); 4 ativo\(s\) no fim do período \(2026-10-31\)/,
      ),
    ]);
  });

  it("sem divergência, lista vazia; fim do período desconhecido não é comparado", () => {
    const equal = {
      ...structure,
      gesJobRoles: [{ ...structure.gesJobRoles[0], workerCount: 3 }],
    };
    const headcount = pcmsoHeadcount({
      structure: equal,
      scheduleEmployees: null,
      referenceDate: "2026-11-20",
    });
    expect(
      workforceDivergences({
        headcount,
        generatedOn: "2026-11-20",
        atGeneration: 3,
        periodEnd: { date: "2026-10-31", value: null },
      }),
    ).toEqual([]);
  });

  it("a amostra multissetorial leva as divergências ao conteúdo", () => {
    const content = compose({
      ...multiSectorFixture(),
      headcount: { basis: "b", divergences: ["Divergência EXEMPLO."], plannedPgr: 30 },
    });
    expect(content.workforce.divergences).toEqual(["Divergência EXEMPLO."]);
  });
});

describe("7.6.6 e 7.7.4", () => {
  it("elegível só se todos os números conhecidos ficarem no limite (D6)", () => {
    expect(
      simplificationEligibilityV5(2, { atGeneration: 20, periodEnd: 20, plannedPgr: 20 })
        .eligible,
    ).toBe(true);
    expect(
      simplificationEligibilityV5(2, { atGeneration: 20, periodEnd: 26, plannedPgr: 20 })
        .eligible,
    ).toBe(false);
    expect(
      simplificationEligibilityV5(3, { atGeneration: 9, periodEnd: 9, plannedPgr: 11 })
        .eligible,
    ).toBe(false);
    const unknown = simplificationEligibilityV5(1, {
      atGeneration: 5,
      periodEnd: null,
      plannedPgr: 5,
    });
    expect(unknown.eligible).toBe(false);
    expect(unknown.basis).toMatch(/nada é presumido/);
    expect(
      simplificationEligibilityV5(null, { atGeneration: 1, periodEnd: 1, plannedPgr: 1 })
        .eligible,
    ).toBe(false);
  });

  it("dispensa: quatro condições listadas, nunca presumida (D7)", () => {
    const e = exemptionConditions(1, { hasValidatedSource: true, exposureRisks: 0 });
    expect(e.status).toBe("not_presumed");
    expect(e.conditions.map((c) => c.key)).toEqual([
      "size",
      "risk_grade",
      "digital_declaration",
      "exposures",
    ]);
    expect(e.conditions.find((c) => c.key === "size")!.state).toBe("não cadastrado");
    expect(e.conditions.find((c) => c.key === "exposures")!.favorable).toBeNull();
    expect(e.note).toMatch(/não é presumida/);
    const exposed = exemptionConditions(1, {
      hasValidatedSource: true,
      exposureRisks: 2,
    });
    expect(exposed.conditions.find((c) => c.key === "exposures")!.favorable).toBe(false);
  });

  it("simplificado: só a e b; c a f não exigidas", () => {
    const content = compose(ANALYTICAL_REPORT_SAMPLES.simplificado());
    expect(content.simplification.eligible).toBe(true);
    for (const item of ["c", "d", "e", "f"] as const)
      expect(content.items[item].status).toBe("not_required");
  });
});

describe("previstos para o próximo período", () => {
  const schedule = {
    cycle: { start: "2026-11-01", end: "2027-10-31" },
    today: "2026-11-20",
    warnings: [],
    summary: {} as NominalSchedule["summary"],
    rows: [
      {
        kind: "planned",
        status: "in_cycle",
        examTypes: ["periodic"],
        procedureCode: "0295",
        exam: "0295 Exame clínico",
        employeeId: "e1",
      },
      {
        kind: "planned",
        status: "in_cycle",
        examTypes: ["periodic"],
        procedureCode: "0281",
        exam: "0281 Audiometria",
        employeeId: "e1",
      },
      {
        kind: "planned",
        status: "overdue",
        examTypes: ["periodic"],
        procedureCode: "0281",
        exam: "0281 Audiometria",
        employeeId: "e2",
      },
      {
        kind: "planned",
        status: "out_of_cycle",
        examTypes: ["periodic"],
        procedureCode: "0281",
        exam: "0281 Audiometria",
        employeeId: "e3",
      },
      {
        kind: "to_define",
        status: "to_define",
        examTypes: [],
        procedureCode: null,
        exam: "a definir",
        employeeId: "e4",
      },
    ],
  } as unknown as NominalSchedule;

  it("conta só periódicos no ciclo; atrasados à parte; sob demanda é texto", () => {
    const f = forecastNextPeriod(schedule, () => "G");
    expect(f.status).toBe("available");
    expect(f.periodic).toMatchObject({ clinicalExams: 1, total: 2 });
    expect(f.periodic!.complementary).toEqual([
      { procedureCode: "0281", description: "Audiometria", count: 1 },
    ]);
    expect(f.overdue).toBe(1);
    expect(f.toDefineWorkers).toBe(1);
    expect(f.onDemand.map((o) => o.text)).toEqual(Array(4).fill("sob demanda"));
    expect(f.onDemand.every((o) => o.estimate === null)).toBe(true);
  });

  it("estimativa só se digitada pelo médico, rotulada", () => {
    const f = forecastNextPeriod(schedule, () => "G", [
      { examType: "dismissal", estimate: 3 },
    ]);
    expect(f.onDemand.find((o) => o.examType === "dismissal")!.estimate).toEqual({
      value: 3,
      note: null,
      label: "estimativa do médico",
    });
  });

  it("sem cronograma → informação insuficiente, nenhum número", () => {
    const f = forecastNextPeriod(null, () => "G");
    expect(f.status).toBe("insufficient");
    expect(f.periodic).toBeNull();
    expect(f.note).toMatch(INSUFFICIENT);
  });

  it("a entrada só aceita estimativa de exame sob demanda", () => {
    const base = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
    expect(
      analyticalReportV5InputSchema.safeParse({
        ...base,
        forecastEstimates: [{ examType: "periodic", estimate: 3 }],
      }).success,
    ).toBe(false);
    expect(
      analyticalReportV5InputSchema.safeParse({
        ...base,
        forecastEstimates: [{ examType: "admissional", estimate: 3 }],
      }).success,
    ).toBe(true);
  });
});

describe("prontuários transferidos (7.6.3, 7.6.4)", () => {
  it("sem troca: nada a declarar", () => {
    expect(transferredRecordsItem({ changed: false, basis: "b" }, null).status).toBe(
      "no_change",
    );
  });
  it.each(["received", "received_insufficient", "not_received"] as const)(
    "com troca, declaração %s",
    (status) => {
      const item = transferredRecordsItem(
        { changed: true, basis: "b" },
        { status, note: "nota" },
      );
      expect(item.status).toBe("declared");
      expect(item.declaration).toEqual({ status, note: "nota" });
    },
  );
  it("nota obrigatória quando não recebidos ou insuficientes", () => {
    const base = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
    expect(
      analyticalReportV5InputSchema.safeParse({
        ...base,
        transferredRecords: { status: "not_received" },
      }).success,
    ).toBe(false);
    expect(
      analyticalReportV5InputSchema.safeParse({
        ...base,
        transferredRecords: { status: "received" },
      }).success,
    ).toBe(true);
  });
});

describe("comparação (alínea f)", () => {
  it("percentual só comparado com as duas células publicadas; diferença em p.p.", () => {
    const f = compose(withHistoryFixture()).items.f;
    if (f.status !== "compared") throw new Error("esperava comparação");
    const hemo = f.percentComparisons.find((p) => p.indicator.includes("0693"))!;
    expect(hemo.difference).toBe("-7,2 p.p.");
    const audio = f.percentComparisons.find((p) => p.indicator.includes("0281"))!;
    expect(audio.difference).toMatch(/não comparável/);
    expect(f.criteriaNote).toMatch(/critério anterior à v5/);
    expect(f.scope).toMatch(/recortes não são comparados/);
  });
});

describe("retificação", () => {
  it("motivo obrigatório (10 a 2.000 caracteres)", () => {
    expect(
      analyticalReportRevisionSchema.safeParse({ revisionReason: "curto" }).success,
    ).toBe(false);
    expect(
      analyticalReportRevisionSchema.safeParse({
        revisionReason: "Exame lançado depois da versão 1.",
      }).success,
    ).toBe(true);
  });

  it("diferença de 1 alterado entre versões não sai publicada", () => {
    const content = compose(smallGroupsFixture());
    expect(content.revision).toMatchObject({ supersedesVersion: 1 });
    const c = itemC(content);
    const audio = c.byProcedure.find((p) => p.procedureCode === "0281")!;
    expect(audio.altered).toBe("*");
    expect(audio.normal).toBe("*");
  });

  it("o retrato protegido lê só células publicadas", () => {
    const snapshot = protectedSnapshotOf(compose(multiSectorFixture()));
    expect(Object.keys(snapshot.cells)).toContain("total");
    for (const cells of Object.values(snapshot.cells))
      for (const v of Object.values(cells))
        expect(typeof v === "number" || v === "*" || v === "<3").toBe(true);
  });
});

describe("hash", () => {
  it("estável para o mesmo conteúdo e indiferente à ordem das linhas de entrada", () => {
    const input = multiSectorFixture();
    const one = analyticalReportHash(compose(input));
    const two = analyticalReportHash(
      compose({
        ...input,
        procedureRows: [...input.procedureRows].reverse(),
        clinicalRows: [...input.clinicalRows].reverse(),
        employees: [...input.employees].reverse(),
      }),
    );
    expect(one).toBe(two);
    expect(one).toMatch(/^[0-9a-f]{64}$/);
  });
});

/**
 * Força bruta reduzida nas seis amostras: para cada procedimento, enumera todas as divisões
 * alterados/normais por grupo (realizados, sem interpretação e pendentes fixos) e agrupa as
 * variantes pela alínea c publicada. Nenhuma célula protegida de alterados ou normais (grupo,
 * procedimento ou total) pode ter valor único entre as variantes com a mesma saída da original;
 * zero deduzido (par escondido somando 0) equivale a publicar 0.
 */
describe("proteção nas amostras (força bruta reduzida)", () => {
  const OTHERS_9999 = "Outros procedimentos (9999)";
  const unitOf = (r: V5ProcedureRow) =>
    r.procedureCode === "9999"
      ? OTHERS_9999
      : `${r.procedureCode} ${procedureLabel(r.procedureCode, r.otherDescription)}`;
  const procOf = (r: V5ProcedureRow) =>
    `${r.procedureCode} ${procedureLabel(r.procedureCode, r.otherDescription)}`;

  const published = (content: Content) => {
    const c = itemC(content);
    const out = new Map<string, unknown>();
    const put = (key: string, row: Record<string, unknown>) => {
      for (const k of ["altered", "normal", "withoutInterpretation", "resultPending"])
        out.set(`${key}.${k}`, row[k]);
    };
    put("total", c as never);
    c.byProcedure.forEach((p) =>
      put(`p:${p.procedureCode} ${p.description}`, p as never),
    );
    c.byGroup.forEach((u) =>
      u.rows.forEach((r) => put(`g:${u.label}:${r.label}`, r as never)),
    );
    return out;
  };

  const raw = (rows: readonly V5ProcedureRow[], content: Content) => {
    const c = itemC(content);
    const members = new Map(
      c.byGroup.map((u) => [
        u.label,
        new Set(u.rows.filter((r) => !r.others).map((r) => r.label)),
      ]),
    );
    const out = new Map<string, number>();
    const add = (key: string, k: "altered" | "normal") =>
      out.set(`${key}.${k}`, (out.get(`${key}.${k}`) ?? 0) + 1);
    for (const r of rows) {
      if (r.standalone || r.resultStatus === "pending" || !r.resultInterpretation)
        continue;
      const k = r.resultInterpretation;
      add("total", k);
      add(`p:${procOf(r)}`, k);
      const unit = members.get(unitOf(r));
      if (unit) add(`g:${unitOf(r)}:${unit.has(r.group) ? r.group : "Demais grupos"}`, k);
    }
    return out;
  };

  function* assignments(sizes: number[]): Generator<number[]> {
    if (!sizes.length) {
      yield [];
      return;
    }
    const [head, ...tail] = sizes;
    for (let a = 0; a <= head; a += 1)
      for (const rest of assignments(tail)) yield [a, ...rest];
  }

  it.each(Object.keys(ANALYTICAL_REPORT_SAMPLES))("%s", (name) => {
    const input =
      ANALYTICAL_REPORT_SAMPLES[name as keyof typeof ANALYTICAL_REPORT_SAMPLES]();
    const original = compose(input);
    if (original.items.c.status !== "partial") return;
    const target = JSON.stringify([...published(original)]);
    const originalRaw = raw(input.procedureRows, original);
    const seen = new Map<string, Set<number>>();
    const interpreted = (r: V5ProcedureRow) =>
      !r.standalone && r.resultStatus !== "pending" && r.resultInterpretation !== null;
    for (const proc of new Set(input.procedureRows.map(procOf))) {
      const byGroup = new Map<string, number[]>();
      input.procedureRows.forEach((r, i) => {
        if (procOf(r) !== proc || !interpreted(r)) return;
        byGroup.set(r.group, [...(byGroup.get(r.group) ?? []), i]);
      });
      const groups = [...byGroup.values()];
      for (const split of assignments(groups.map((g) => g.length))) {
        const rows = input.procedureRows.map((r) => ({ ...r }));
        groups.forEach((idx, g) =>
          idx.forEach((i, n) => {
            rows[i].resultInterpretation = n < split[g] ? "altered" : "normal";
          }),
        );
        const variant = { ...input, procedureRows: rows };
        const content = compose(variant);
        if (JSON.stringify([...published(content)]) !== target) continue;
        for (const [key, value] of raw(rows, content)) {
          if (!seen.has(key)) seen.set(key, new Set());
          seen.get(key)!.add(value);
        }
        for (const key of originalRaw.keys()) {
          if (!seen.has(key)) seen.set(key, new Set());
          if (!raw(rows, content).has(key)) seen.get(key)!.add(0);
        }
      }
    }
    const problems: string[] = [];
    for (const [key, value] of published(original)) {
      if (typeof value === "number") continue;
      if (!key.endsWith(".altered") && !key.endsWith(".normal")) continue;
      const base = key.slice(0, key.lastIndexOf("."));
      const pair =
        (originalRaw.get(`${base}.altered`) ?? 0) +
        (originalRaw.get(`${base}.normal`) ?? 0);
      if (pair === 0) continue;
      if ((seen.get(key)?.size ?? 0) < 2) problems.push(key);
    }
    expect(problems).toEqual([]);
  });
});
