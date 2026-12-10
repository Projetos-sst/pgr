/**
 * Programa de fadiga (NOB-142): regras puras — validação (zod), imutabilidade da versão publicada,
 * respostas do check-in, matemática dos agregados e supressão (primária e complementar).
 */
import {
  bucketCounts,
  buildFatigueAggregates,
  cellStats,
  checkinChannelError,
  checkinDateError,
  classifyFatigueCells,
  currentPublishedVersion,
  FATIGUE_VERSION_IMMUTABLE,
  fatigueCheckinInputSchema,
  fatigueProgramInputSchema,
  fatigueQuestionnaireDraftSchema,
  mean,
  median,
  newDraftError,
  nextVersionNumber,
  normalizeCheckinAnswers,
  publishVersionError,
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

describe("matemática dos agregados", () => {
  it("média e mediana (par e ímpar), arredondadas a duas casas", () => {
    expect(mean([])).toBeNull();
    expect(median([])).toBeNull();
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(mean([1, 1, 2])).toBe(1.33);
    expect(median([9, 1, 5])).toBe(5);
    expect(median([8, 1, 3, 4])).toBe(3.5);
  });

  it("faixas fixas: limite inferior inclusivo, superior exclusivo, última fechada", () => {
    expect(bucketCounts("scale_0_10", [0, 2, 3, 6, 9, 10]).map((b) => b.count)).toEqual([
      2, 1, 1, 0, 2,
    ]);
    expect(bucketCounts("hours", [3.99, 4, 7.5, 8, 12, 24]).map((b) => b.count)).toEqual([
      1, 1, 1, 1, 0, 2,
    ]);
  });

  it("sim/não conta respostas; escala e horas têm média, mediana e faixas", () => {
    expect(cellStats("yes_no", [1, 0, 1, 1, 0])).toEqual({
      kind: "yes_no",
      yes: 3,
      no: 2,
    });
    expect(cellStats("scale_0_10", [2, 4, 6, 8, 10])).toMatchObject({
      kind: "scale_0_10",
      mean: 6,
      median: 6,
    });
  });
});

describe("supressão", () => {
  const cell = (
    group: "company" | "ges" | "no_ges",
    gesId: string | null,
    workers: number,
    questionId = Q1,
  ) => ({ group, gesId, questionId, workers });

  it("primária: grupo com menos trabalhadores distintos que o mínimo é insuficiente", () => {
    const out = classifyFatigueCells(
      [cell("company", null, 4), cell("ges", GES_A, 4)],
      5,
    );
    expect(out.map((c) => c.status)).toEqual(["insufficient", "insufficient"]);
  });

  it("complementar: um GES insuficiente oculta todo o detalhamento da pergunta, não o total", () => {
    const out = classifyFatigueCells(
      [
        cell("company", null, 12),
        cell("ges", GES_A, 9),
        cell("ges", GES_B, 3),
        cell("company", null, 12, Q2),
        cell("ges", GES_A, 6, Q2),
        cell("ges", GES_B, 6, Q2),
      ],
      5,
    );
    expect(out.map((c) => c.status)).toEqual([
      "ok",
      "withheld",
      "insufficient",
      "ok",
      "ok",
      "ok",
    ]);
  });

  it("'sem GES' conta como grupo do detalhamento (evita total − GES = sem GES)", () => {
    const out = classifyFatigueCells(
      [cell("company", null, 8), cell("ges", GES_A, 6), cell("no_ges", null, 2)],
      5,
    );
    expect(out.map((c) => c.status)).toEqual(["ok", "withheld", "insufficient"]);
  });

  it("agregados: só números das células ok; o banco já suprimido prevalece; texto livre fora", () => {
    const values = (n: number, v: number) => Array.from({ length: n }, () => v);
    const cells: FatigueRawCell[] = [
      {
        group: "company",
        gesId: null,
        questionId: Q1,
        status: "ok",
        workers: 6,
        answers: 6,
        values: [1, 2, 3, 4, 5, 6],
      },
      {
        group: "ges",
        gesId: GES_A,
        questionId: Q1,
        status: "ok",
        workers: 6,
        answers: 6,
        values: [1, 2, 3, 4, 5, 6],
      },
      {
        group: "company",
        gesId: null,
        questionId: Q2,
        status: "ok",
        workers: 6,
        answers: 6,
        values: [...values(4, 1), ...values(2, 0)],
      },
      {
        group: "ges",
        gesId: GES_A,
        questionId: Q2,
        status: "withheld",
        workers: null,
        answers: null,
        values: null,
      },
      {
        group: "ges",
        gesId: GES_B,
        questionId: Q2,
        status: "insufficient",
        workers: null,
        answers: null,
        values: null,
      },
    ];
    const out = buildFatigueAggregates({
      questions: [
        { id: Q1, position: 1, kind: "scale_0_10", text: "Sonolência" },
        { id: Q2, position: 2, kind: "yes_no", text: "Dormiu antes do turno?" },
        { id: Q4, position: 3, kind: "free_text", text: "Comentário" },
      ],
      cells,
      minGroupSize: 5,
      gesNames: new Map([
        [GES_A, "Motoristas"],
        [GES_B, "Pátio"],
      ]),
    });
    expect(out.map((q) => q.questionId)).toEqual([Q1, Q2]);
    expect(out[0].company).toMatchObject({
      status: "ok",
      n: 6,
      workers: 6,
      stats: { mean: 3.5, median: 3.5 },
    });
    expect(out[0].breakdown[0]).toMatchObject({ label: "Motoristas", status: "ok" });
    expect(out[1].company?.stats).toEqual({ kind: "yes_no", yes: 4, no: 2 });
    expect(out[1].breakdown.map((c) => [c.label, c.status, c.stats])).toEqual([
      ["Motoristas", "withheld", null],
      ["Pátio", "insufficient", null],
    ]);
  });

  it("célula ok no banco abaixo do mínimo no app vira insuficiente (o app só restringe)", () => {
    const out = buildFatigueAggregates({
      questions: [{ id: Q1, position: 1, kind: "hours", text: "Horas de sono" }],
      cells: [
        {
          group: "company",
          gesId: null,
          questionId: Q1,
          status: "ok",
          workers: 4,
          answers: 4,
          values: [5, 6, 7, 8],
        },
      ],
      minGroupSize: 5,
      gesNames: new Map(),
    });
    expect(out[0].company).toMatchObject({
      status: "insufficient",
      n: null,
      stats: null,
    });
  });
});
