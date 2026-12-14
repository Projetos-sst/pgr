/**
 * NOB-110 (F6a): reprodução das lacunas 4, 5 e 6 do desenho 08 antes da correção. Dados fictícios.
 * - Lacuna 4: um periódico qualquer apagava a linha do admissional no cronograma nominal, e o ASO
 *   não avisava admissional feito depois da admissão (NR-7 7.5.8 I);
 * - Lacuna 5: a mudança de riscos ficava "sem pendência automática" (NR-7 7.5.10);
 * - Lacuna 6: afastamentos contíguos não somavam para a regra dos 30 dias e o vínculo não tinha
 *   prazo (NR-7 7.5.9).
 */
import { onDemandPendings } from "@/shared/domains/medicine/action-schedule-realization";
import { CHANGE_OF_FUNCTION_NOTE } from "@/shared/domains/medicine/action-schedule";
import { asoReadiness, type AsoFacts } from "@/shared/domains/medicine/aso";
import { buildNominalSchedule } from "@/shared/domains/medicine/nominal-schedule";
import { assessAbsence, assessReturnExamLink } from "@/shared/domains/medicine/absences";

describe("F6a · reprodução", () => {
  it("lacuna 4: periódico na empresa não apaga a linha do admissional", () => {
    const schedule = buildNominalSchedule({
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
      lastExamsByEmployee: {
        e1: [{ performedAt: "2026-06-01", companyId: "c1", examType: "periodic" }],
      } as never,
      cycle: { start: "2026-12-01", end: "2027-11-30" },
      today: "2026-12-10",
    });
    expect(schedule.rows.some((r) => r.examTypes.includes("admissional"))).toBe(true);
  });

  it("lacuna 4: ASO avisa admissional feito depois da admissão (sem bloquear)", () => {
    const facts = {
      exam: {
        examType: "admissional",
        performedAt: "2026-03-20",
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
        admissionDate: "2026-03-10",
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
    const item = asoReadiness(facts).find(
      (i) => i.code === "admissional_after_admission",
    );
    expect(item).toMatchObject({ severity: "warning", item: "d" });
  });

  it("lacuna 5: a mudança de riscos deixa de ser 'sem pendência automática'", () => {
    expect(CHANGE_OF_FUNCTION_NOTE).not.toMatch(/sem pendência automática/);
  });

  it("lacuna 6: afastamentos contíguos de 20 + 15 dias exigem o exame de retorno", () => {
    const list = onDemandPendings({
      period: { start: "2026-01-01", end: "2026-12-31" },
      today: "2026-12-10",
      absences: [
        {
          id: "a1",
          employeeId: "e1",
          cause: "illness",
          workRelation: "non_occupational",
          startsOn: "2026-03-01",
          endsOn: "2026-03-20",
          returnedOn: null,
          cancelledAt: null,
          returnExamId: null,
        },
        {
          id: "a2",
          employeeId: "e1",
          cause: "illness",
          workRelation: "non_occupational",
          startsOn: "2026-03-21",
          endsOn: "2026-04-04",
          returnedOn: "2026-04-05",
          cancelledAt: null,
          returnExamId: null,
        },
      ],
      returnExams: {},
      dismissals: [],
      riskGrade: 2,
    });
    expect(list).toEqual([
      expect.objectContaining({ kind: "return_to_work", employeeId: "e1" }),
    ]);
  });

  it("lacuna 6: o vínculo informa o prazo do exame (dia seguinte ao fim)", () => {
    const absence = {
      id: "a1",
      employeeId: "e1",
      cause: "illness" as const,
      workRelation: "non_occupational" as const,
      startsOn: "2026-03-01",
      endsOn: "2026-04-15",
      returnedOn: null,
      cancelledAt: null,
      returnExamId: null,
    };
    const view = assessReturnExamLink(
      absence,
      assessAbsence(absence, [], "2026-04-01"),
      [],
    );
    expect(view).toMatchObject({ dueOn: "2026-04-16" });
  });
});
