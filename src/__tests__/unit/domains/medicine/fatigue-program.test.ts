/**
 * Programa de fadiga (NOB-142): regras puras — validação (zod), imutabilidade da versão publicada,
 * respostas do check-in, meses fechados e supressão dos agregados (primária, homogeneidade,
 * complementar e grupos sem nome).
 */
import {
  buildFatigueAggregates,
  checkinChannelError,
  checkinDateError,
  closedFatigueMonths,
  currentPublishedVersion,
  FATIGUE_LATE_GRACE_DAYS,
  FATIGUE_OTHER_GROUPS_LABEL,
  FATIGUE_VERSION_IMMUTABLE,
  fatigueCheckinInputSchema,
  FATIGUE_PUBLISHED_MONTH_CHECKIN_MESSAGE,
  FATIGUE_PUBLISHED_WINDOW_MESSAGE,
  fatigueMonthWindow,
  fatiguePublishedMonthCheckinError,
  fatiguePublishedWindowChangeError,
  fatigueMonthDeadline,
  fatigueMonthEnd,
  fatigueMonthSchema,
  fatigueProgramInputSchema,
  fatigueQuestionnaireDraftSchema,
  isFatigueMonthClosed,
  newDraftError,
  nextVersionNumber,
  normalizeCheckinAnswers,
  publishVersionError,
  restrictFatigueCells,
  versionChangeError,
  WORKER_PORTAL_UNAVAILABLE,
  type FatigueRawCell,
} from "@/shared/domains/medicine/fatigue-program";

const GES_A = "11111111-1111-4111-8111-1111111111a2";
const GES_B = "11111111-1111-4111-8111-1111111111b2";
const Q1 = "aaaaaaaa-0000-4000-8000-000000000001";
const Q2 = "aaaaaaaa-0000-4000-8000-000000000002";
const Q3 = "aaaaaaaa-0000-4000-8000-000000000003";
const Q4 = "aaaaaaaa-0000-4000-8000-000000000004";
const EMP = "bbbbbbbb-0000-4000-8000-000000000001";

describe("fatigueProgramInputSchema", () => {
  const base = {
    objective: "Acompanhar sono e jornada dos motoristas.",
    scope: "company",
    periodStart: "2026-01-01",
  };

  it("aplica os padrões (ativo, grupo mínimo 5) e limpa a lista de GES da empresa inteira", () => {
    const parsed = fatigueProgramInputSchema.parse({ ...base, targetGesIds: [GES_A] });
    expect(parsed).toMatchObject({
      enabled: true,
      minGroupSize: 5,
      periodEnd: null,
      targetGesIds: [],
    });
  });

  it("grupo mínimo nunca abaixo de 3", () => {
    expect(
      fatigueProgramInputSchema.safeParse({ ...base, minGroupSize: 2 }).success,
    ).toBe(false);
    expect(
      fatigueProgramInputSchema.parse({ ...base, minGroupSize: "3" }).minGroupSize,
    ).toBe(3);
  });

  it("GES selecionados exige ao menos um GES e remove repetição", () => {
    const missing = fatigueProgramInputSchema.safeParse({ ...base, scope: "ges" });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0].path).toEqual(["targetGesIds"]);
    expect(
      fatigueProgramInputSchema.parse({
        ...base,
        scope: "ges",
        targetGesIds: [GES_A, GES_A, GES_B],
      }).targetGesIds,
    ).toEqual([GES_A, GES_B]);
  });

  it("período: fim não antes do início; objetivo obrigatório; ativo por checkbox", () => {
    expect(
      fatigueProgramInputSchema.safeParse({ ...base, periodEnd: "2025-12-31" }).success,
    ).toBe(false);
    expect(
      fatigueProgramInputSchema.safeParse({ ...base, objective: "  " }).success,
    ).toBe(false);
    expect(fatigueProgramInputSchema.parse({ ...base, enabled: "false" }).enabled).toBe(
      false,
    );
    expect(fatigueProgramInputSchema.parse({ ...base, enabled: "on" }).enabled).toBe(
      true,
    );
  });
});

describe("questionário", () => {
  it("rascunho exige perguntas com tipo conhecido e texto; fonte é opcional", () => {
    expect(fatigueQuestionnaireDraftSchema.safeParse({ questions: [] }).success).toBe(
      false,
    );
    expect(
      fatigueQuestionnaireDraftSchema.safeParse({
        questions: [{ kind: "karolinska", text: "x" }],
      }).success,
    ).toBe(false);
    const parsed = fatigueQuestionnaireDraftSchema.parse({
      questions: [
        { kind: "hours", text: " Horas dormidas na última noite " },
        {
          kind: "scale_0_10",
          text: "Sonolência agora",
          sourceNote: "Instrumento X, licença Y",
        },
      ],
    });
    expect(parsed.questions[0]).toEqual({
      kind: "hours",
      text: "Horas dormidas na última noite",
      sourceNote: null,
    });
    expect(parsed.questions[1].sourceNote).toBe("Instrumento X, licença Y");
  });

  it("versão publicada é imutável: não muda, não sai, não republica", () => {
    expect(versionChangeError("draft")).toBeNull();
    expect(versionChangeError("published")).toBe(FATIGUE_VERSION_IMMUTABLE);
    expect(publishVersionError({ status: "published", questionCount: 3 })).toBe(
      FATIGUE_VERSION_IMMUTABLE,
    );
    expect(publishVersionError({ status: "draft", questionCount: 0 })).toMatch(
      /ao menos uma pergunta/,
    );
    expect(publishVersionError({ status: "draft", questionCount: 1 })).toBeNull();
  });

  it("um rascunho por programa; número sequencial; vigente = publicada mais recente", () => {
    expect(newDraftError([{ status: "published" }])).toBeNull();
    expect(newDraftError([{ status: "published" }, { status: "draft" }])).toMatch(
      /rascunho/,
    );
    expect(nextVersionNumber([])).toBe(1);
    expect(nextVersionNumber([{ version: 1 }, { version: 3 }])).toBe(4);
    const versions = [
      { id: "a", status: "published" as const, version: 1 },
      { id: "b", status: "published" as const, version: 2 },
      { id: "c", status: "draft" as const, version: 3 },
    ];
    expect(currentPublishedVersion(versions)?.id).toBe("b");
    expect(currentPublishedVersion([versions[2]])).toBeNull();
  });
});

describe("check-in", () => {
  const input = { employeeId: EMP, checkinDate: "2026-03-10", answers: [] };

  it("canal padrão é a equipe de saúde; o portal do trabalhador é recusado", () => {
    const parsed = fatigueCheckinInputSchema.parse(input);
    expect(parsed.channel).toBe("health_team");
    expect(checkinChannelError(parsed.channel)).toBeNull();
    const portal = fatigueCheckinInputSchema.parse({
      ...input,
      channel: "worker_portal",
    });
    expect(checkinChannelError(portal.channel)).toBe(WORKER_PORTAL_UNAVAILABLE);
    expect(WORKER_PORTAL_UNAVAILABLE).toBe(
      "Portal do trabalhador indisponível (NOB-122/123).",
    );
    expect(
      fatigueCheckinInputSchema.safeParse({ ...input, channel: "sms" }).success,
    ).toBe(false);
  });

  it("data no futuro é recusada", () => {
    expect(
      fatigueCheckinInputSchema.safeParse({ ...input, checkinDate: "2999-01-01" })
        .success,
    ).toBe(false);
  });

  it("data dentro do período do programa", () => {
    const program = { periodStart: "2026-01-01", periodEnd: "2026-06-30" };
    expect(checkinDateError(program, "2026-03-01", "2026-12-10")).toBeNull();
    expect(checkinDateError(program, "2025-12-31", "2026-12-10")).toMatch(
      /fora do período/,
    );
    expect(checkinDateError(program, "2026-07-01", "2026-12-10")).toMatch(
      /fora do período/,
    );
    expect(
      checkinDateError(
        { periodStart: "2026-01-01", periodEnd: null },
        "2026-12-11",
        "2026-12-10",
      ),
    ).toMatch(/futuro/);
  });

  const questions = [
    { id: Q1, kind: "scale_0_10" as const, position: 1 },
    { id: Q2, kind: "yes_no" as const, position: 2 },
    { id: Q3, kind: "hours" as const, position: 3 },
    { id: Q4, kind: "free_text" as const, position: 4 },
  ];

  it("normaliza respostas por tipo; texto livre é opcional", () => {
    const result = normalizeCheckinAnswers(questions, [
      { questionId: Q1, value: "7" },
      { questionId: Q2, value: false },
      { questionId: Q3, value: "6,5" },
    ]);
    expect(result).toEqual({
      ok: true,
      answers: [
        { questionId: Q1, valueNumber: 7, valueBool: null, valueText: null },
        { questionId: Q2, valueNumber: null, valueBool: false, valueText: null },
        { questionId: Q3, valueNumber: 6.5, valueBool: null, valueText: null },
      ],
    });
  });

  it("recusa faltas, valores fora do tipo, pergunta alheia e repetição", () => {
    const result = normalizeCheckinAnswers(questions, [
      { questionId: Q1, value: 7.5 },
      { questionId: Q3, value: 25 },
      { questionId: Q4, value: 12 },
      { questionId: EMP, value: 1 },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.fields).toMatchObject({
      "answers.1": expect.stringMatching(/0 a 10/),
      "answers.2": "Responda esta pergunta.",
      "answers.3": expect.stringMatching(/0 a 24/),
      "answers.4": expect.any(String),
      answers: expect.stringMatching(/não é da versão/),
    });
    const dup = normalizeCheckinAnswers(questions, [
      { questionId: Q1, value: 1 },
      { questionId: Q1, value: 2 },
      { questionId: Q2, value: true },
      { questionId: Q3, value: 8 },
    ]);
    expect(dup.ok).toBe(false);
  });
});

describe("meses fechados", () => {
  it("o mês fecha só depois do prazo de registro (fim do mês + 5 dias)", () => {
    expect(FATIGUE_LATE_GRACE_DAYS).toBe(5);
    expect(fatigueMonthEnd("2026-02")).toBe("2026-02-28");
    expect(fatigueMonthEnd("2028-02")).toBe("2028-02-29");
    expect(fatigueMonthDeadline("2026-12")).toBe("2027-01-05");
    expect(isFatigueMonthClosed("2026-03", "2026-04-05")).toBe(false);
    expect(isFatigueMonthClosed("2026-03", "2026-04-06")).toBe(true);
    expect(isFatigueMonthClosed("2026-04", "2026-04-30")).toBe(false);
  });

  it("lista só meses fechados dentro do período, do mais recente ao mais antigo", () => {
    expect(
      closedFatigueMonths({ periodStart: "2026-01-20", periodEnd: null }, "2026-04-03"),
    ).toEqual(["2026-02", "2026-01"]);
    expect(
      closedFatigueMonths({ periodStart: "2026-01-20", periodEnd: null }, "2026-04-06"),
    ).toEqual(["2026-03", "2026-02", "2026-01"]);
    expect(
      closedFatigueMonths(
        { periodStart: "2025-11-01", periodEnd: "2026-01-10" },
        "2026-12-10",
      ),
    ).toEqual(["2026-01", "2025-12", "2025-11"]);
    expect(
      closedFatigueMonths({ periodStart: "2026-12-01", periodEnd: null }, "2026-12-10"),
    ).toEqual([]);
  });

  it("mês no formato AAAA-MM", () => {
    expect(fatigueMonthSchema.safeParse("2026-03").success).toBe(true);
    for (const bad of ["2026-13", "2026-3", "2026-03-01", ""])
      expect(fatigueMonthSchema.safeParse(bad).success).toBe(false);
  });
});

describe("supressão (segunda barreira do app)", () => {
  const cell = (
    group: FatigueRawCell["group"],
    gesId: string | null,
    overrides: Partial<FatigueRawCell> = {},
  ): FatigueRawCell => ({
    group,
    gesId,
    questionId: Q1,
    status: "ok",
    workers: 6,
    yes: null,
    no: null,
    mean: 5,
    median: 5,
    buckets: [1, 2, 3, 0, 0],
    ...overrides,
  });
  const statuses = (cells: FatigueRawCell[]) => cells.map((c) => [c.group, c.status]);

  it("primária: célula com menos trabalhadores que o mínimo é insuficiente, sem números", () => {
    const [company] = restrictFatigueCells([cell("company", null, { workers: 4 })], 5);
    expect(company).toMatchObject({
      status: "insufficient",
      workers: null,
      buckets: null,
    });
  });

  it("complementar: um GES insuficiente some (sem nome) e oculta o resto do detalhamento", () => {
    const out = restrictFatigueCells(
      [
        cell("company", null, { workers: 12 }),
        cell("ges", GES_A, { workers: 9 }),
        cell("ges", GES_B, { workers: 3 }),
      ],
      5,
    );
    expect(statuses(out)).toEqual([
      ["company", "ok"],
      ["ges", "withheld"],
    ]);
    expect(out.some((c) => c.gesId === GES_B)).toBe(false);
  });

  it("dois ou mais grupos insuficientes viram uma linha 'Outros grupos', sem GES", () => {
    const out = restrictFatigueCells(
      [
        cell("company", null, { workers: 12 }),
        cell("ges", GES_A, { workers: 8 }),
        cell("ges", GES_B, { workers: 2 }),
        cell("no_ges", null, { workers: 2 }),
      ],
      5,
    );
    expect(statuses(out)).toEqual([
      ["company", "ok"],
      ["ges", "withheld"],
      ["others", "insufficient"],
    ]);
    expect(out[2].gesId).toBeNull();
  });

  it("homogeneidade: sim/não todos iguais → só o n; no detalhamento, oculta tudo", () => {
    const out = restrictFatigueCells(
      [
        cell("company", null, { yes: 6, no: 0, workers: 6 }),
        cell("ges", GES_A, { yes: 6, no: 0, workers: 6 }),
      ],
      5,
    );
    expect(out.map((c) => [c.status, c.workers])).toEqual([
      ["homogeneous", 6],
      ["withheld", null],
    ]);
  });

  it("faixas somem quando uma faixa concentra todas as respostas (no detalhamento, em todas)", () => {
    const out = restrictFatigueCells(
      [
        cell("company", null, { workers: 12, buckets: [0, 0, 12, 0, 0] }),
        cell("ges", GES_A, { buckets: [0, 0, 6, 0, 0] }),
        cell("ges", GES_B, { buckets: [1, 0, 5, 0, 0] }),
      ],
      5,
    );
    expect(out.map((c) => [c.status, c.buckets])).toEqual([
      ["ok", null],
      ["ok", null],
      ["ok", null],
    ]);
    expect(out[0].mean).toBe(5);
  });

  it("agregados: números só das células ok, rótulos, versão e texto livre fora", () => {
    const out = buildFatigueAggregates({
      questions: [
        { id: Q1, version: 1, position: 1, kind: "scale_0_10", text: "Sonolência" },
        {
          id: Q2,
          version: 1,
          position: 2,
          kind: "yes_no",
          text: "Dormiu antes do turno?",
        },
        { id: Q3, version: 1, position: 3, kind: "hours", text: "Sem respostas no mês" },
        { id: Q4, version: 1, position: 4, kind: "free_text", text: "Comentário" },
      ],
      cells: [
        cell("company", null, { mean: 3.5, median: 3.5, buckets: [2, 2, 2, 0, 0] }),
        cell("ges", GES_A, { buckets: [2, 2, 2, 0, 0] }),
        cell("company", null, {
          questionId: Q2,
          yes: 4,
          no: 2,
          mean: null,
          median: null,
          buckets: null,
        }),
        cell("ges", GES_A, { questionId: Q2, status: "withheld", workers: null }),
        cell("others", null, { questionId: Q2, status: "insufficient", workers: null }),
        cell("company", null, { questionId: Q4 }),
      ],
      minGroupSize: 5,
      gesNames: new Map([
        [GES_A, "Motoristas"],
        [GES_B, "Pátio"],
      ]),
    });
    expect(out.map((q) => q.questionId)).toEqual([Q1, Q2]);
    expect(out[0].company).toMatchObject({
      status: "ok",
      workers: 6,
      stats: {
        mean: 3.5,
        median: 3.5,
        buckets: [
          { label: "0–2", count: 2 },
          { label: "3–4", count: 2 },
          { label: "5–6", count: 2 },
          { label: "7–8", count: 0 },
          { label: "9–10", count: 0 },
        ],
      },
    });
    expect(out[0].breakdown[0]).toMatchObject({ label: "Motoristas", status: "ok" });
    expect(out[1].company?.stats).toEqual({ kind: "yes_no", yes: 4, no: 2 });
    expect(out[1].breakdown.map((c) => [c.label, c.status, c.gesId, c.stats])).toEqual([
      ["Motoristas", "withheld", GES_A, null],
      [FATIGUE_OTHER_GROUPS_LABEL, "insufficient", null, null],
    ]);
    expect(JSON.stringify(out)).not.toContain("Pátio");
  });
});

describe("agregado publicado (NOB-110, auditoria C-05)", () => {
  const published = [
    { month: "2026-09", windowStart: "2026-09-01", windowEnd: "2026-09-30" },
  ];

  it("janela do mês = mês ∩ período", () => {
    expect(
      fatigueMonthWindow("2026-09", { periodStart: "2026-09-02", periodEnd: null }),
    ).toEqual({
      windowStart: "2026-09-02",
      windowEnd: "2026-09-30",
    });
    expect(
      fatigueMonthWindow("2026-09", {
        periodStart: "2026-01-01",
        periodEnd: "2026-09-15",
      }),
    ).toEqual({ windowStart: "2026-09-01", windowEnd: "2026-09-15" });
    expect(
      fatigueMonthWindow("2026-09", { periodStart: "2026-10-01", periodEnd: null }),
    ).toBeNull();
  });

  it("recusa período que muda a janela de mês publicado (R-04: início no dia 2)", () => {
    expect(
      fatiguePublishedWindowChangeError(published, {
        periodStart: "2026-09-02",
        periodEnd: null,
      }),
    ).toBe(FATIGUE_PUBLISHED_WINDOW_MESSAGE);
    expect(
      fatiguePublishedWindowChangeError(published, {
        periodStart: "2026-01-01",
        periodEnd: "2026-09-29",
      }),
    ).toBe(FATIGUE_PUBLISHED_WINDOW_MESSAGE);
    expect(
      fatiguePublishedWindowChangeError(published, {
        periodStart: "2026-10-01",
        periodEnd: null,
      }),
    ).toBe(FATIGUE_PUBLISHED_WINDOW_MESSAGE);
  });

  it("aceita período que não toca mês publicado (controle)", () => {
    expect(
      fatiguePublishedWindowChangeError(published, {
        periodStart: "2026-08-15",
        periodEnd: null,
      }),
    ).toBeNull();
    expect(
      fatiguePublishedWindowChangeError(published, {
        periodStart: "2026-01-01",
        periodEnd: "2027-03-31",
      }),
    ).toBeNull();
    expect(
      fatiguePublishedWindowChangeError([], {
        periodStart: "2026-09-02",
        periodEnd: null,
      }),
    ).toBeNull();
  });

  it("check-in ou correção com data em mês publicado é recusado", () => {
    expect(fatiguePublishedMonthCheckinError(["2026-09"], ["2026-09-10", null])).toBe(
      FATIGUE_PUBLISHED_MONTH_CHECKIN_MESSAGE,
    );
    expect(
      fatiguePublishedMonthCheckinError(["2026-09"], ["2026-10-02", "2026-09-30"]),
    ).toBe(FATIGUE_PUBLISHED_MONTH_CHECKIN_MESSAGE);
    expect(
      fatiguePublishedMonthCheckinError(["2026-09"], ["2026-10-02", undefined]),
    ).toBeNull();
  });
});
