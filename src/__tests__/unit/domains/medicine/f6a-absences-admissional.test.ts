/**
 * NOB-110 (F6a): admissional antes da admissão (lacuna 4, NR-7 7.5.8 I) e retorno ao trabalho com
 * prazo, cadeia de afastamentos e vínculo com atraso (lacuna 6, NR-7 7.5.9). Dados fictícios.
 */
import {
  absenceReturnExamSchema,
  assessAbsence,
  assessReturnExamLink,
  chainContiguousAbsences,
  checkReturnExamLink,
  type AbsenceCause,
} from "@/shared/domains/medicine/absences";
import { asoReadiness, composeAso, type AsoFacts } from "@/shared/domains/medicine/aso";
import { buildNominalSchedule } from "@/shared/domains/medicine/nominal-schedule";
import {
  admissionalTiming,
  admissionalTimingMessage,
} from "@/shared/domains/medicine/nr7-schedule-rules";

describe("admissionalTiming (NR-7 7.5.8 I)", () => {
  it.each([
    ["2026-03-10", "2026-03-05", { status: "before", days: 5 }],
    ["2026-03-10", "2026-03-10", { status: "same_day", days: 0 }],
    ["2026-03-10", "2026-03-12", { status: "after", days: 2 }],
    // Fim de mês e ano bissexto contam dias corridos.
    ["2028-02-28", "2028-03-01", { status: "after", days: 2 }],
    ["2026-12-31", "2027-01-01", { status: "after", days: 1 }],
    [null, "2026-03-12", { status: "admission_unknown", days: null }],
  ])("admissão %s, exame %s", (admissionDate, performedAt, expected) => {
    expect(admissionalTiming({ admissionDate, performedAt })).toEqual(expected);
  });

  it("mensagens: antes não avisa; mesmo dia é aceito com nota; depois cita os dias", () => {
    expect(admissionalTimingMessage({ status: "before", days: 3 })).toBeNull();
    expect(admissionalTimingMessage({ status: "same_day", days: 0 })).toMatch(
      /não sabe a hora/,
    );
    expect(admissionalTimingMessage({ status: "after", days: 4 })).toMatch(/4 dia\(s\)/);
  });
});

function asoFacts(examType: string, performedAt: string, admissionDate: string | null) {
  return {
    exam: {
      examType,
      performedAt,
      aptitude: "fit",
      clinicalExamModality: "in_person",
      companyId: "c1",
    },
    examinerConclusion: null,
    employee: {
      fullName: "Pessoa EXEMPLO",
      cpf: "00000000191",
      companyId: "c1",
      jobRole: "Operadora",
      gesId: "g1",
      gesName: "Produção",
      admissionDate,
    },
    company: { razaoSocial: "Empresa EXEMPLO", cnpj: "11222333000181" },
    examiner: {
      name: "Dr. EXEMPLO",
      profession: "physician",
      registration: "CRM 1/MA",
      registrationUf: "MA",
    },
    coordinator: { name: "Dra. EXEMPLO", registration: "CRM 2/MA", rqe: "3" },
    risks: {
      validated: [{ description: "Ruído", agentType: "physical" }],
      pending: 0,
      usableSources: 1,
    },
    procedures: [],
    plannedProcedures: [],
    riskAbsence: null,
  } as unknown as AsoFacts;
}

describe("ASO: aviso do admissional depois da admissão", () => {
  const codes = (f: AsoFacts) => asoReadiness(f).map((i) => i.code);
  it("só no admissional e só depois da admissão; nunca bloqueia", () => {
    const late = asoFacts("admissional", "2026-03-20", "2026-03-10");
    const item = asoReadiness(late).find((i) => i.code === "admissional_after_admission");
    expect(item).toMatchObject({
      severity: "warning",
      item: "d",
      reference: "NR-7 7.5.8 I",
    });
    expect(codes(asoFacts("admissional", "2026-03-10", "2026-03-10"))).not.toContain(
      "admissional_after_admission",
    );
    expect(codes(asoFacts("admissional", "2026-03-01", "2026-03-10"))).not.toContain(
      "admissional_after_admission",
    );
    expect(codes(asoFacts("periodic", "2026-03-20", "2026-03-10"))).not.toContain(
      "admissional_after_admission",
    );
    expect(codes(asoFacts("admissional", "2026-03-20", null))).not.toContain(
      "admissional_after_admission",
    );
  });

  it("fica fora do conteúdo do documento (hash do ASO não muda pela admissão)", () => {
    const late = composeAso(asoFacts("admissional", "2026-03-20", "2026-03-10"));
    const before = composeAso(asoFacts("admissional", "2026-03-20", "2026-03-25"));
    expect(late.warnings.map((w) => w.code)).not.toContain("admissional_after_admission");
    expect(late).toEqual(before);
  });
});

describe("cronograma nominal: admissional só sai com exame admissional", () => {
  const build = (exams: object[]) =>
    buildNominalSchedule({
      companyId: "c1",
      planItems: [
        {
          exposureGroup: "Produção",
          jobRole: "",
          gesId: "g1",
          procedureCode: "0295",
          otherDescription: null,
          decision: "kept",
          examTypes: ["admissional", "periodic"],
          periodicityMonths: 12,
          clinicName: null,
        },
      ],
      employees: [
        {
          id: "e1",
          name: "Pessoa EXEMPLO",
          status: "active",
          gesId: "g1",
          gesName: "Produção",
          jobRoleTitle: "Operadora",
          admissionDate: "2026-01-10",
        },
      ],
      lastExamsByEmployee: { e1: exams as never },
      cycle: { start: "2026-12-01", end: "2027-11-30" },
      today: "2026-12-10",
    });
  const admissional = (s: ReturnType<typeof build>) =>
    s.rows.filter((r) => r.examTypes.includes("admissional"));

  it("periódico ou exame sem tipo não apagam; admissional na empresa apaga", () => {
    expect(
      admissional(
        build([{ performedAt: "2026-06-01", companyId: "c1", examType: "periodic" }]),
      ),
    ).toHaveLength(1);
    expect(
      admissional(build([{ performedAt: "2026-06-01", companyId: "c1" }])),
    ).toHaveLength(1);
    expect(
      admissional(
        build([{ performedAt: "2026-01-05", companyId: "c2", examType: "admissional" }]),
      ),
    ).toHaveLength(1);
    expect(
      admissional(
        build([{ performedAt: "2026-01-05", companyId: "c1", examType: "admissional" }]),
      ),
    ).toHaveLength(0);
  });

  it("o periódico continua contado do último exame de qualquer tipo na empresa", () => {
    const s = build([
      { performedAt: "2026-01-05", companyId: "c1", examType: "admissional" },
      { performedAt: "2026-06-01", companyId: "c1", examType: "return_to_work" },
    ]);
    expect(s.rows.find((r) => r.examTypes.includes("periodic"))?.dueOn).toBe(
      "2027-06-01",
    );
  });
});

type A = {
  id: string;
  employeeId: string;
  cause: AbsenceCause;
  workRelation: "occupational" | "non_occupational" | "not_determined";
  startsOn: string;
  endsOn: string | null;
  returnedOn: string | null;
  cancelledAt: string | null;
  returnExamId: string | null;
  returnExamLinkBasis?: "window" | "late" | null;
};
const absence = (overrides: Partial<A>): A => ({
  id: "a1",
  employeeId: "e1",
  cause: "illness",
  workRelation: "non_occupational",
  startsOn: "2026-03-01",
  endsOn: "2026-03-20",
  returnedOn: null,
  cancelledAt: null,
  returnExamId: null,
  ...overrides,
});

describe("cadeia de afastamentos contíguos (D6.2)", () => {
  const first = absence({ id: "a1", startsOn: "2026-03-01", endsOn: "2026-03-20" });
  const second = absence({
    id: "a2",
    startsOn: "2026-03-21",
    endsOn: "2026-04-04",
    returnedOn: "2026-04-05",
  });

  it("20 + 15 dias contíguos, mesma causa: a cadeia soma 35 e exige o exame no último", () => {
    const chains = chainContiguousAbsences([second, first]);
    expect(chains.get("a1")).toEqual({
      startsOn: "2026-03-01",
      absences: 1,
      continuesIn: "a2",
    });
    expect(chains.get("a2")).toEqual({
      startsOn: "2026-03-01",
      absences: 2,
      continuesIn: null,
    });
    const a2 = assessAbsence(second, [], "2026-12-10", chains.get("a2"));
    expect(a2.returnExam.state).toBe("required");
    expect(a2.chain).toEqual({ startsOn: "2026-03-01", absences: 2, days: 35 });
    const link2 = assessReturnExamLink(second, a2, [], null);
    expect(link2).toMatchObject({ status: "missing", dueOn: "2026-04-05" });
    const a1 = assessAbsence(first, [], "2026-12-10", chains.get("a1"));
    const link1 = assessReturnExamLink(first, a1, [], "a2");
    expect(link1).toMatchObject({ status: "not_required", dueOn: null });
  });

  it("intervalo de 2 dias, outra causa, 'outro motivo' ou cancelado não somam", () => {
    const gap = absence({ id: "a2", startsOn: "2026-03-23", endsOn: "2026-04-06" });
    expect(chainContiguousAbsences([first, gap]).get("a2")?.absences).toBe(1);
    const accident = { ...second, cause: "accident" as const };
    expect(chainContiguousAbsences([first, accident]).get("a2")?.absences).toBe(1);
    const other = {
      ...second,
      cause: "other" as const,
      workRelation: "not_determined" as const,
    };
    expect(chainContiguousAbsences([first, other]).get("a2")?.absences).toBe(1);
    const cancelled = { ...first, cancelledAt: "2026-04-01T00:00:00Z" };
    expect(chainContiguousAbsences([cancelled, second]).get("a2")?.absences).toBe(1);
    // Retorno confirmado no anterior: o trabalhador voltou; não encadeia (o exame dele segue).
    const returned = { ...first, returnedOn: "2026-03-21" };
    const chains = chainContiguousAbsences([returned, second]);
    expect(chains.get("a1")?.continuesIn).toBeNull();
    expect(chains.get("a2")?.absences).toBe(1);
  });

  it("sinalização do INSS (> 15 dias) também conta a cadeia", () => {
    const occ = (a: A) => ({ ...a, workRelation: "occupational" as const });
    const ten = occ(absence({ id: "a1", startsOn: "2026-03-01", endsOn: "2026-03-10" }));
    const eight = occ(
      absence({ id: "a2", startsOn: "2026-03-11", endsOn: "2026-03-18" }),
    );
    const chains = chainContiguousAbsences([ten, eight]);
    expect(assessAbsence(eight, [], "2026-12-10").socialSecurityReferral?.flagged).toBe(
      false,
    );
    expect(
      assessAbsence(eight, [], "2026-12-10", chains.get("a2")).socialSecurityReferral
        ?.flagged,
    ).toBe(true);
  });
});

describe("prazo e vínculo com atraso (D6.3, D6.6)", () => {
  it("prazo: sem fim, nenhum; com fim, o dia seguinte (fim de mês e de ano)", () => {
    const open = absence({ endsOn: null, startsOn: "2026-01-01" });
    expect(
      assessReturnExamLink(open, assessAbsence(open, [], "2026-03-01"), []).dueOn,
    ).toBeNull();
    const monthEnd = absence({ startsOn: "2026-01-01", endsOn: "2026-01-31" });
    expect(
      assessReturnExamLink(monthEnd, assessAbsence(monthEnd, [], "2026-01-15"), []).dueOn,
    ).toBe("2026-02-01");
    const yearEnd = absence({ startsOn: "2026-11-01", endsOn: "2026-12-31" });
    expect(
      assessReturnExamLink(yearEnd, assessAbsence(yearEnd, [], "2026-12-01"), []).dueOn,
    ).toBe("2027-01-01");
    const short = absence({ startsOn: "2026-01-01", endsOn: "2026-01-29" });
    expect(
      assessReturnExamLink(short, assessAbsence(short, [], "2026-01-15"), []).dueOn,
    ).toBeNull();
  });

  const returned = absence({
    startsOn: "2026-01-01",
    endsOn: "2026-02-14",
    returnedOn: "2026-02-15",
  });

  it("checkReturnExamLink: vínculo normal até o retorno; com atraso só depois", () => {
    const exam = (performedAt: string) => ({
      employeeId: "e1",
      examType: "return_to_work",
      performedAt,
    });
    expect(checkReturnExamLink(returned, exam("2026-02-20"))).toEqual({
      ok: false,
      reason: "out_of_window",
    });
    expect(checkReturnExamLink(returned, exam("2026-02-20"), { late: true })).toEqual({
      ok: true,
    });
    expect(checkReturnExamLink(returned, exam("2026-02-15"), { late: true })).toEqual({
      ok: false,
      reason: "not_late",
    });
    expect(
      checkReturnExamLink(
        returned,
        { ...exam("2026-02-20"), examType: "periodic" },
        {
          late: true,
        },
      ),
    ).toEqual({ ok: false, reason: "wrong_type" });
  });

  it("vínculo com atraso vira 'linked_late', nunca 'linked'", () => {
    const linked = {
      ...returned,
      returnExamId: "x1",
      returnExamLinkBasis: "late" as const,
    };
    const view = assessReturnExamLink(
      linked,
      assessAbsence(linked, ["2026-02-20"], "2026-03-01"),
      [{ id: "x1", performedAt: "2026-02-20", linkedAbsenceId: "a1" }],
    );
    expect(view).toMatchObject({ status: "linked_late", dueOn: "2026-02-15" });
  });

  it("schema: atraso exige motivo de 10 caracteres e o exame", () => {
    const id = "e1111111-1111-4111-8111-111111111111";
    expect(
      absenceReturnExamSchema.safeParse({ healthExamId: id, late: { reason: "curto" } })
        .success,
    ).toBe(false);
    expect(
      absenceReturnExamSchema.safeParse({
        healthExamId: null,
        late: { reason: "Clínica sem agenda até depois do retorno." },
      }).success,
    ).toBe(false);
    expect(
      absenceReturnExamSchema.parse({
        healthExamId: id,
        late: { reason: "Clínica sem agenda até depois do retorno." },
      }).late?.reason,
    ).toMatch(/Clínica/);
  });
});

describe("revisão F6a (P2): vínculo com atraso limitado ao afastamento seguinte", () => {
  const returned = {
    id: "a1",
    employeeId: "e1",
    startsOn: "2026-02-01",
    returnedOn: "2026-03-06",
    cancelledAt: null,
  };
  const exam = (performedAt: string) => ({
    employeeId: "e1",
    examType: "return_to_work" as const,
    performedAt,
  });
  it("exame antes do início do seguinte: aceito; no dia do início ou depois: recusado", () => {
    expect(
      checkReturnExamLink(returned, exam("2026-03-31"), {
        late: true,
        nextStartsOn: "2026-04-01",
      }).ok,
    ).toBe(true);
    expect(
      checkReturnExamLink(returned, exam("2026-04-01"), {
        late: true,
        nextStartsOn: "2026-04-01",
      }).ok,
    ).toBe(false);
    expect(
      checkReturnExamLink(returned, exam("2026-07-10"), {
        late: true,
        nextStartsOn: null,
      }).ok,
    ).toBe(true);
  });
  it("candidatos com atraso param antes do afastamento seguinte", () => {
    const link = assessReturnExamLink(
      { ...returned, returnExamId: null, endsOn: "2026-03-05" },
      {
        status: "returned",
        returnExam: {
          state: "required",
          reason: "x",
          mustBeDoneBefore: null,
          recordedOn: null,
          requiresMedicalConfirmation: true,
          reference: "NR-7 7.5.9",
        },
      } as never,
      [
        { id: "x1", performedAt: "2026-03-20", linkedAbsenceId: null },
        { id: "x2", performedAt: "2026-07-10", linkedAbsenceId: null },
      ],
      null,
      "2026-04-01",
    );
    expect(link.lateCandidates.map((c) => c.id)).toEqual(["x1"]);
  });
});
