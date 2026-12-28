/**
 * Afastamentos (NOB-139): exame de retorno (NR-7 7.5.9: 29 dias não, 30 sim), afastamento em
 * andamento, outro motivo, retorno não confirmado, sinalização da NR-7 7.5.19.5 c só no contexto
 * relacionado ao trabalho, sobreposição de períodos e validação. Fictício.
 */
import {
  absenceClinicalNoteSchema,
  absenceInputSchema,
  absenceListFilterSchema,
  absenceReturnExamSchema,
  assessAbsence,
  assessReturnExamLink,
  checkReturnExamLink,
  matchesReturnExamFilter,
  periodsOverlap,
  returnExamLinkWindow,
  RETURN_EXAM_LINK_WINDOW_DAYS,
} from "@/shared/domains/medicine/absences";

const EMP = "11111111-1111-4111-8111-111111111111";
const base = {
  cause: "illness" as const,
  workRelation: "not_determined" as const,
  startsOn: "2026-01-01",
  endsOn: null as string | null,
  returnedOn: null as string | null,
  cancelledAt: null,
};
const TODAY = "2026-06-01";

describe("assessAbsence — exame de retorno (NR-7 7.5.9)", () => {
  it("29 dias: não exigido; 30 dias: sugerido; mais de 30: mantém", () => {
    expect(
      assessAbsence({ ...base, endsOn: "2026-01-29" }, [], TODAY).returnExam.state,
    ).toBe("not_required");
    const thirty = assessAbsence({ ...base, endsOn: "2026-01-30" }, [], TODAY).returnExam;
    expect(thirty).toMatchObject({
      state: "required",
      mustBeDoneBefore: "2026-01-31",
      requiresMedicalConfirmation: true,
      reference: "NR-7 7.5.9",
    });
    expect(
      assessAbsence({ ...base, endsOn: "2026-03-10" }, [], TODAY).returnExam.state,
    ).toBe("required");
  });

  it("retorno confirmado usa a véspera como último dia", () => {
    const a = assessAbsence(
      { ...base, endsOn: "2026-01-29", returnedOn: "2026-01-30" },
      [],
      TODAY,
    );
    expect(a.status).toBe("returned");
    expect(a.knownDays).toBe(29);
    expect(a.returnExam.state).toBe("not_required");
  });

  it("em andamento sem fim: acompanha abaixo de 30 e sugere a partir de 30, sem presumir data final", () => {
    const early = assessAbsence(base, [], "2026-01-29");
    expect(early).toMatchObject({ status: "ongoing", elapsedDays: 29, knownDays: null });
    expect(early.returnExam.state).toBe("monitor");
    const late = assessAbsence(base, [], "2026-01-30");
    expect(late.elapsedDays).toBe(30);
    expect(late.returnExam).toMatchObject({ state: "required", mustBeDoneBefore: null });
  });

  it("fim informado mas retorno não confirmado: continua em andamento", () => {
    const a = assessAbsence({ ...base, endsOn: "2026-02-15" }, [], "2026-01-10");
    expect(a.status).toBe("ongoing");
    expect(a.returnExam.state).toBe("required");
    expect(a.returnExam.reason).toContain("o retorno ainda não foi confirmado");
  });

  it("outro motivo: a regra de doença/acidente não se aplica automaticamente", () => {
    const a = assessAbsence({ ...base, cause: "other", endsOn: "2026-03-01" }, [], TODAY);
    expect(a.returnExam.state).toBe("not_applicable");
    expect(a.socialSecurityReferral).toBeNull();
  });

  it("exame de retorno registrado a partir do início é reconhecido; anterior não conta", () => {
    const a = assessAbsence(
      { ...base, endsOn: "2026-02-15" },
      ["2025-12-01", "2026-02-16"],
      TODAY,
    );
    expect(a.returnExam.recordedOn).toBe("2026-02-16");
    expect(
      assessAbsence({ ...base, endsOn: "2026-02-15" }, ["2025-12-01"], TODAY).returnExam
        .recordedOn,
    ).toBeNull();
  });
});

describe("assessAbsence — NR-7 7.5.19.5 c (sinalização informativa)", () => {
  it("só sinaliza doença/acidente informado como relacionado ao trabalho e acima de 15 dias", () => {
    const occ = { ...base, workRelation: "occupational" as const };
    expect(
      assessAbsence({ ...occ, endsOn: "2026-01-15" }, [], TODAY).socialSecurityReferral,
    ).toMatchObject({
      flagged: false,
    });
    const flagged = assessAbsence(
      { ...occ, endsOn: "2026-01-16" },
      [],
      TODAY,
    ).socialSecurityReferral;
    expect(flagged?.flagged).toBe(true);
    expect(flagged?.reason).toContain("não decide nexo");
    expect(flagged?.reason).toContain("não registra o encaminhamento como feito");
    expect(
      assessAbsence(
        { ...base, workRelation: "non_occupational", endsOn: "2026-03-01" },
        [],
        TODAY,
      ).socialSecurityReferral,
    ).toMatchObject({ flagged: false });
    expect(
      assessAbsence({ ...base, endsOn: "2026-03-01" }, [], TODAY).socialSecurityReferral
        ?.flagged,
    ).toBe(false);
  });

  it("cancelado não sinaliza", () => {
    expect(
      assessAbsence(
        {
          ...base,
          workRelation: "occupational",
          endsOn: "2026-03-01",
          cancelledAt: "2026-01-02T00:00:00Z",
        },
        [],
        TODAY,
      ).socialSecurityReferral,
    ).toBeNull();
  });
});

describe("periodsOverlap", () => {
  const p = (
    startsOn: string,
    endsOn: string | null,
    returnedOn: string | null = null,
  ) => ({
    startsOn,
    endsOn,
    returnedOn,
  });
  it("detecta cruzamento, inclusive com fim em aberto", () => {
    expect(
      periodsOverlap(p("2026-01-01", "2026-01-10"), p("2026-01-10", "2026-01-20")),
    ).toBe(true);
    expect(periodsOverlap(p("2026-01-01", "2026-01-10"), p("2026-01-11", null))).toBe(
      false,
    );
    expect(periodsOverlap(p("2026-01-01", null), p("2026-05-01", "2026-05-02"))).toBe(
      true,
    );
    expect(
      periodsOverlap(p("2026-01-01", "2026-01-09", "2026-01-10"), p("2026-01-10", null)),
    ).toBe(false);
  });
});

describe("schemas", () => {
  it("valida datas, causa e relação; outro motivo não aceita relação", () => {
    expect(
      absenceInputSchema.parse({
        employeeId: EMP,
        cause: "illness",
        startsOn: "2026-01-01",
      }),
    ).toMatchObject({ workRelation: "not_determined" });
    expect(
      absenceInputSchema.safeParse({
        employeeId: EMP,
        cause: "illness",
        startsOn: "2026-01-10",
        endsOn: "2026-01-09",
      }).success,
    ).toBe(false);
    expect(
      absenceInputSchema.safeParse({
        employeeId: EMP,
        cause: "other",
        workRelation: "occupational",
        startsOn: "2026-01-10",
      }).success,
    ).toBe(false);
    expect(
      absenceInputSchema.safeParse({
        employeeId: EMP,
        cause: "illness",
        startsOn: "2026-02-30",
      }).success,
    ).toBe(false);
    expect(
      absenceInputSchema.safeParse({
        employeeId: EMP,
        cause: "illness",
        startsOn: "2026-01-01",
        cid: "M54.5",
      }).success,
    ).toBe(false);
  });

  it("área clínica: CID exige autorização do trabalhador; formato CID-10", () => {
    expect(absenceClinicalNoteSchema.safeParse({ cid: "M54.5" }).success).toBe(false);
    expect(
      absenceClinicalNoteSchema.parse({
        cid: "m54.5",
        workerAuthorization: "Termo fictício 01",
      }),
    ).toMatchObject({ cid: "M54.5" });
    expect(
      absenceClinicalNoteSchema.safeParse({ cid: "XX", workerAuthorization: "Termo" })
        .success,
    ).toBe(false);
    expect(absenceClinicalNoteSchema.safeParse({}).success).toBe(false);
    expect(
      absenceClinicalNoteSchema.parse({ content: "Atestado fictício de 10 dias." }),
    ).toBeTruthy();
  });
});

describe("vínculo do exame de retorno (NOB-139, NR-7 7.5.9)", () => {
  const ABS = "22222222-2222-4222-8222-222222222222";
  const EXAM = "33333333-3333-4333-8333-333333333333";
  const OTHER_EMP = "44444444-4444-4444-8444-444444444444";
  const returned = {
    ...base,
    id: ABS,
    employeeId: EMP,
    endsOn: "2026-02-14" as string | null,
    returnedOn: "2026-02-15" as string | null, // 45 dias de ausência
    returnExamId: null as string | null,
  };
  const exam = (
    performedAt: string,
    extra: Partial<{ employeeId: string; examType: string }> = {},
  ) => ({
    employeeId: EMP,
    examType: "return_to_work",
    performedAt,
    ...extra,
  });
  const linkOf = (
    absence: typeof returned,
    exams: { id: string; performedAt: string; linkedAbsenceId: string | null }[] = [],
  ) =>
    assessReturnExamLink(
      absence,
      assessAbsence(
        absence,
        exams.map((e) => e.performedAt),
        TODAY,
      ),
      exams,
    );

  it("janela fechada: do retorno até 15 dias antes, nunca antes do início", () => {
    expect(RETURN_EXAM_LINK_WINDOW_DAYS).toBe(15);
    expect(returnExamLinkWindow(returned)).toEqual({
      from: "2026-01-31",
      to: "2026-02-15",
    });
    expect(
      returnExamLinkWindow({ startsOn: "2026-02-10", returnedOn: "2026-02-15" }),
    ).toEqual({ from: "2026-02-10", to: "2026-02-15" });
    expect(returnExamLinkWindow({ ...returned, returnedOn: null })).toBeNull();
    expect(checkReturnExamLink(returned, exam("2026-02-15"))).toEqual({ ok: true });
    expect(checkReturnExamLink(returned, exam("2026-01-31"))).toEqual({ ok: true });
    expect(checkReturnExamLink(returned, exam("2026-01-30"))).toEqual({
      ok: false,
      reason: "out_of_window",
    });
    expect(checkReturnExamLink(returned, exam("2026-02-16"))).toEqual({
      ok: false,
      reason: "out_of_window",
    });
  });

  it("recusa outro funcionário, outro tipo, retorno não confirmado e cancelado", () => {
    expect(
      checkReturnExamLink(returned, exam("2026-02-14", { employeeId: OTHER_EMP })),
    ).toEqual({
      ok: false,
      reason: "other_employee",
    });
    expect(
      checkReturnExamLink(returned, exam("2026-02-14", { examType: "periodic" })),
    ).toEqual({
      ok: false,
      reason: "wrong_type",
    });
    expect(
      checkReturnExamLink({ ...returned, returnedOn: null }, exam("2026-02-14")),
    ).toEqual({ ok: false, reason: "not_returned" });
    expect(
      checkReturnExamLink(
        { ...returned, cancelledAt: "2026-02-01T00:00:00Z" },
        exam("2026-02-14"),
      ),
    ).toEqual({ ok: false, reason: "cancelled" });
  });

  it("situações derivadas: exigido antes do retorno, faltando, vinculado e não exigido", () => {
    // ≥ 30 dias por doença, retorno não confirmado → exigido (pendente).
    expect(linkOf({ ...returned, endsOn: "2026-02-14", returnedOn: null }).status).toBe(
      "return_exam_required",
    );
    // Retorno confirmado sem vínculo → faltando; candidatos da janela e livres.
    const missing = linkOf(returned, [
      { id: EXAM, performedAt: "2026-02-14", linkedAbsenceId: null },
      { id: "x1", performedAt: "2025-12-01", linkedAbsenceId: null },
      { id: "x2", performedAt: "2026-02-13", linkedAbsenceId: "outro" },
    ]);
    expect(missing).toMatchObject({
      status: "missing",
      candidates: [{ id: EXAM, performedAt: "2026-02-14" }],
    });
    // Vinculado.
    expect(
      linkOf({ ...returned, returnExamId: EXAM }, [
        { id: EXAM, performedAt: "2026-02-14", linkedAbsenceId: ABS },
      ]),
    ).toMatchObject({ status: "linked", examId: EXAM, examPerformedAt: "2026-02-14" });
    // Vínculo que deixou de valer (exame mudou de tipo: não está mais na lista) → faltando.
    const stale = linkOf({ ...returned, returnExamId: EXAM }, []);
    expect(stale.status).toBe("missing");
    expect(stale.reason).toContain("deixou de cumprir");
    // 29 dias → não exigido; outro motivo → não exigido; cancelado → não exigido.
    expect(
      linkOf({ ...returned, endsOn: "2026-01-29", returnedOn: "2026-01-30" }).status,
    ).toBe("not_required");
    expect(linkOf({ ...returned, cause: "other" as never }).status).toBe("not_required");
    expect(
      linkOf({
        ...returned,
        returnedOn: null,
        cancelledAt: "2026-01-02T00:00:00Z" as never,
      }).status,
    ).toBe("not_required");
  });

  it("limite dos 30 dias: exatamente 30 exige, 29 não; aberto que já soma 30 fica pendente", () => {
    // 01/01 a 30/01 = 30 dias (contando o primeiro e o último).
    const thirty = { ...returned, endsOn: "2026-01-30", returnedOn: "2026-01-31" };
    expect(linkOf(thirty).status).toBe("missing");
    expect(linkOf({ ...thirty, returnedOn: null }).status).toBe("return_exam_required");
    expect(linkOf({ ...returned, endsOn: "2026-01-29", returnedOn: null }).status).toBe(
      "not_required",
    );
    // Em andamento, sem fim: 01/01 a TODAY (01/06) já soma mais de 30 dias.
    expect(linkOf({ ...returned, endsOn: null, returnedOn: null }).status).toBe(
      "return_exam_required",
    );
    // Em andamento, sem fim, com 10 dias até hoje: ainda não exigido.
    expect(
      linkOf({ ...returned, startsOn: "2026-05-23", endsOn: null, returnedOn: null })
        .status,
    ).toBe("not_required");
  });

  it("filtro de pendentes e validação das entradas", () => {
    expect(matchesReturnExamFilter("missing", "pending")).toBe(true);
    expect(matchesReturnExamFilter("return_exam_required", "pending")).toBe(true);
    expect(matchesReturnExamFilter("linked", "pending")).toBe(false);
    expect(matchesReturnExamFilter("linked", "linked")).toBe(true);
    expect(matchesReturnExamFilter("not_required", undefined)).toBe(true);
    expect(absenceListFilterSchema.safeParse({ returnExam: "pending" }).success).toBe(
      true,
    );
    expect(absenceListFilterSchema.safeParse({ returnExam: "todos" }).success).toBe(
      false,
    );
    expect(absenceReturnExamSchema.parse({ healthExamId: null })).toEqual({
      healthExamId: null,
    });
    expect(absenceReturnExamSchema.safeParse({ healthExamId: "x" }).success).toBe(false);
    expect(absenceReturnExamSchema.safeParse({}).success).toBe(false);
  });
});
