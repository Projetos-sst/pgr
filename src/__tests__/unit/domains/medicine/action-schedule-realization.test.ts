/**
 * Realizado das metas de exame (NOB-110, F5a §4.4) e pendências sob demanda com prazo de fato
 * (§4.5). Dados fictícios.
 */
import {
  matchExamTargets,
  onDemandPendings,
} from "@/shared/domains/medicine/action-schedule-realization";
import { sampleTarget } from "../../../fixtures/action-schedule-samples";

const ASOF = "2027-12-31";

describe("casamento metas × fatos", () => {
  it("periódico clínico só por exame periodic posterior à base", () => {
    const t = sampleTarget({ basisDate: "2026-04-10" });
    const facts = {
      exams: [
        {
          employeeId: "emp-1",
          examType: "return_to_work" as const,
          performedAt: "2027-04-05",
        },
        { employeeId: "emp-1", examType: "periodic" as const, performedAt: "2026-04-10" },
      ],
      procedures: [],
    };
    expect(matchExamTargets([t], facts, ASOF).byTarget.has(t.id)).toBe(false);
    const ok = matchExamTargets(
      [t],
      {
        ...facts,
        exams: [
          ...facts.exams,
          { employeeId: "emp-1", examType: "periodic", performedAt: "2027-05-02" },
        ],
      },
      ASOF,
    );
    expect(ok.byTarget.get(t.id)).toMatchObject({ month: "2027-05", timing: "late" });
  });

  it("admissional aceita exame no dia da base", () => {
    const t = sampleTarget({
      examType: "admissional",
      basis: "admission",
      basisDate: "2027-04-01",
    });
    const m = matchExamTargets(
      [t],
      {
        exams: [
          { employeeId: "emp-1", examType: "admissional", performedAt: "2027-04-01" },
        ],
        procedures: [],
      },
      ASOF,
    );
    expect(m.byTarget.get(t.id)?.timing).toBe("on_time");
  });

  it("complementar por código; 9999 pela descrição; avulso conta; outro código não", () => {
    const audio = sampleTarget({ procedureCode: "0281" });
    const other = sampleTarget({
      procedureCode: "9999",
      otherDescription: "Teste EXEMPLO",
    });
    const m = matchExamTargets(
      [audio, other],
      {
        exams: [],
        procedures: [
          {
            employeeId: "emp-1",
            procedureCode: "0282",
            otherDescription: null,
            performedAt: "2027-04-02",
          },
          {
            employeeId: "emp-1",
            procedureCode: "0281",
            otherDescription: null,
            performedAt: "2027-04-03",
          },
          {
            employeeId: "emp-1",
            procedureCode: "9999",
            otherDescription: "teste exemplo",
            performedAt: "2027-04-04",
          },
        ],
      },
      ASOF,
    );
    expect(m.byTarget.has(audio.id)).toBe(true);
    expect(m.byTarget.has(other.id)).toBe(true);
    expect(m.unplanned({ startMonth: "2027-03-01" }, ASOF).complementary).toBe(1);
  });

  it("recorrência k recebe o k-ésimo fato; um fato realiza uma meta só", () => {
    const k0 = sampleTarget({
      procedureCode: "0281",
      dueMonth: "2027-04-01",
      occurrence: 0,
    });
    const k1 = sampleTarget({
      procedureCode: "0281",
      dueMonth: "2027-10-01",
      occurrence: 1,
    });
    const one = matchExamTargets(
      [k1, k0],
      {
        exams: [],
        procedures: [
          {
            employeeId: "emp-1",
            procedureCode: "0281",
            otherDescription: null,
            performedAt: "2027-04-20",
          },
        ],
      },
      ASOF,
    );
    expect(one.byTarget.has(k0.id)).toBe(true);
    expect(one.byTarget.has(k1.id)).toBe(false);
  });

  it("fato depois da referência não conta; anulado não chega aos fatos", () => {
    const t = sampleTarget();
    const m = matchExamTargets(
      [t],
      {
        exams: [{ employeeId: "emp-1", examType: "periodic", performedAt: "2027-05-02" }],
        procedures: [],
      },
      "2027-05-01",
    );
    expect(m.byTarget.size).toBe(0);
  });

  it("fato sem meta é realizado não programado (nunca no numerador)", () => {
    const m = matchExamTargets(
      [],
      {
        exams: [
          { employeeId: "novo", examType: "admissional", performedAt: "2027-06-01" },
          { employeeId: "x", examType: "periodic", performedAt: "2027-01-01" },
        ],
        procedures: [],
      },
      ASOF,
    );
    expect(m.unplanned({ startMonth: "2027-03-01" }, ASOF)).toEqual({
      clinical: 1,
      complementary: 0,
    });
  });
});

describe("pendências sob demanda com prazo de fato", () => {
  const period = { start: "2027-03-01", end: "2028-02-29" };
  it("retorno sem exame vinculado: prazo = data do retorno; demissional: término + 10 dias", () => {
    const list = onDemandPendings({
      period,
      today: "2027-07-01",
      absences: [
        {
          id: "a1",
          employeeId: "emp-1",
          cause: "illness",
          workRelation: "non_occupational",
          startsOn: "2027-04-01",
          endsOn: "2027-05-15",
          returnedOn: "2027-05-16",
          cancelledAt: null,
          returnExamId: null,
        },
      ] as never,
      returnExams: {},
      dismissals: [
        {
          employeeId: "emp-2",
          dismissalDate: "2027-06-10",
          lastClinicalExamOn: null,
          hasDismissalExam: false,
        },
        {
          employeeId: "emp-3",
          dismissalDate: "2027-06-10",
          lastClinicalExamOn: null,
          hasDismissalExam: true,
        },
      ],
      riskGrade: 3,
    });
    expect(list).toEqual([
      expect.objectContaining({
        kind: "return_to_work",
        employeeId: "emp-1",
        deadline: "2027-05-16",
      }),
      expect.objectContaining({
        kind: "dismissal",
        employeeId: "emp-2",
        deadline: "2027-06-20",
      }),
    ]);
  });

  it("afastamento em curso sem data prevista fica sem data (nenhuma data inventada)", () => {
    const list = onDemandPendings({
      period,
      today: "2027-07-01",
      absences: [
        {
          id: "a2",
          employeeId: "emp-1",
          cause: "illness",
          workRelation: "non_occupational",
          startsOn: "2027-04-01",
          endsOn: null,
          returnedOn: null,
          cancelledAt: null,
          returnExamId: null,
        },
      ] as never,
      returnExams: {},
      dismissals: [],
      riskGrade: null,
    });
    expect(list).toHaveLength(1);
    expect(list[0].deadline).toBeNull();
  });
});
