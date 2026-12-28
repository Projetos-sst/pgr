/**
 * @jest-environment node
 *
 * NOB-110 (F6c1, lacuna 1): dispensa do PCMSO (NR-01 1.8.6). Condições conferidas com os dados
 * vivos (na dúvida, obrigada), vigência de 12 meses, situação derivada do histórico só de inclusão,
 * aviso na conferência do PCMSO e do ASO sem mudar o conteúdo nem o hash do ASO. Dados fictícios.
 */
import {
  asoContentHash,
  asoReadiness,
  composeAso,
  PCMSO_EXEMPT_ASO_CODE,
  type AsoFacts,
} from "@/shared/domains/medicine/aso";
import { buildExamProposal } from "@/shared/domains/medicine/exam-proposal";
import {
  exemptionConditions,
  exemptionDeclarationProblems,
  exemptionValidUntil,
  pcmsoExemptionDeclareSchema,
  pcmsoExemptionReadinessMessage,
  pcmsoExemptionRevokeSchema,
  pcmsoExemptionState,
  type ExemptionGesExposure,
  type PcmsoExemptionEvent,
} from "@/shared/domains/medicine/pcmso-exemption";
import {
  checkPcmsoReadiness,
  type PcmsoReadinessInput,
} from "@/shared/domains/medicine/pcmso-readiness";

const clean: ExemptionGesExposure[] = [
  {
    ges: "Escritório",
    riskStatus: "validated",
    agentTypes: ["accident", "psychosocial"],
  },
  { ges: "Recepção", riskStatus: "absence_declared", agentTypes: [] },
];
const declared = (over: Partial<PcmsoExemptionEvent> = {}): PcmsoExemptionEvent => ({
  id: "e1",
  kind: "declared",
  companySize: "me",
  sizeEvidence: "Simples Nacional fictício",
  digitalDeclarationOn: "2026-12-01",
  digitalDeclarationReference: null,
  riskGradeSnapshot: 1,
  validFrom: "2026-12-10",
  validUntil: "2027-12-09",
  reason: null,
  declaredBy: "owner",
  declaredAt: "2026-12-10T13:00:00.000Z",
  ...over,
});
const values = {
  companySize: "me" as const,
  sizeEvidence: "Simples Nacional fictício",
  digitalDeclarationOn: "2026-12-01",
};

describe("dispensa do PCMSO — condições (NR-01 1.8.6)", () => {
  it("vigência: 12 meses contados do dia, inclusive; ano bissexto sem pular", () => {
    expect(exemptionValidUntil("2026-12-10")).toBe("2027-12-09");
    expect(exemptionValidUntil("2026-01-01")).toBe("2026-12-31");
    expect(exemptionValidUntil("2028-02-29")).toBe("2029-02-27");
  });

  it("sem declaração: porte e declaração digital não atendidos (nada presumido)", () => {
    const c = exemptionConditions({ riskGrade: 1, declaration: null, exposures: clean });
    expect(c.map((x) => [x.key, x.met])).toEqual([
      ["size", false],
      ["risk_grade", true],
      ["digital_declaration", false],
      ["exposures", true],
    ]);
  });

  it("GR 3, GR desconhecido, risco químico, pendência, tipo não classificado e inventário vazio: não confirmada", () => {
    const met = (riskGrade: number | null, exposures: ExemptionGesExposure[] | null) =>
      exemptionConditions({ riskGrade, declaration: declared(), exposures }).every(
        (c) => c.met,
      );
    expect(met(1, clean)).toBe(true);
    expect(met(2, clean)).toBe(true);
    expect(met(3, clean)).toBe(false);
    expect(met(null, clean)).toBe(false);
    expect(
      met(1, [
        ...clean,
        { ges: "Copa", riskStatus: "validated", agentTypes: ["chemical"] },
      ]),
    ).toBe(false);
    for (const agent of ["physical", "biological", "ergonomic", "other"])
      expect(met(1, [{ ges: "X", riskStatus: "validated", agentTypes: [agent] }])).toBe(
        false,
      );
    for (const riskStatus of [
      "not_validated",
      "awaiting_validation",
      "no_source",
      "incomplete",
    ])
      expect(met(1, [{ ges: "X", riskStatus, agentTypes: [] }])).toBe(false);
    expect(met(1, [])).toBe(false);
    expect(met(1, null)).toBe(false);
    const chem = exemptionConditions({
      riskGrade: 1,
      declaration: declared(),
      exposures: [{ ges: "Copa", riskStatus: "validated", agentTypes: ["chemical"] }],
    }).find((c) => c.key === "exposures");
    expect(chem?.state).toBe("há risco químico validado no GES Copa");
  });

  it("problemas da declaração listam cada condição não atendida e a data futura", () => {
    expect(
      exemptionDeclarationProblems({
        values,
        riskGrade: 1,
        exposures: clean,
        today: "2026-12-10",
      }),
    ).toEqual([]);
    const problems = exemptionDeclarationProblems({
      values: { ...values, digitalDeclarationOn: "2026-12-11" },
      riskGrade: 3,
      exposures: null,
      today: "2026-12-10",
    });
    expect(problems).toEqual([
      "A data da declaração digital não pode ser futura.",
      "Grau de risco 1 ou 2 (NR-04): grau de risco 3.",
      "Nenhuma exposição a agentes físicos, químicos, biológicos e riscos ergonômicos: inventário de riscos não apurado.",
    ]);
  });

  it("schemas: porte fechado, evidência obrigatória, motivo com 10+ caracteres; campos extras recusados", () => {
    expect(pcmsoExemptionDeclareSchema.safeParse(values).success).toBe(true);
    expect(
      pcmsoExemptionDeclareSchema.safeParse({ ...values, companySize: "grande" }).success,
    ).toBe(false);
    expect(
      pcmsoExemptionDeclareSchema.safeParse({ ...values, sizeEvidence: " " }).success,
    ).toBe(false);
    expect(
      pcmsoExemptionDeclareSchema.safeParse({ ...values, riskGradeSnapshot: 1 }).success,
    ).toBe(false);
    expect(
      pcmsoExemptionDeclareSchema.parse({ ...values, digitalDeclarationReference: " " })
        .digitalDeclarationReference,
    ).toBeUndefined();
    expect(pcmsoExemptionRevokeSchema.safeParse({ reason: "curto" }).success).toBe(false);
    expect(
      pcmsoExemptionRevokeSchema.safeParse({ reason: "A empresa passou a GR 3." })
        .success,
    ).toBe(true);
  });
});

describe("dispensa do PCMSO — situação derivada do histórico", () => {
  const state = (events: PcmsoExemptionEvent[], today = "2026-12-14", over = {}) =>
    pcmsoExemptionState({ events, riskGrade: 1, exposures: clean, today, ...over });

  it("sem histórico: obrigada; com declaração e condições vivas: em vigor", () => {
    expect(state([])).toMatchObject({ status: "none", exempt: false });
    expect(state([declared()])).toMatchObject({ status: "in_force", exempt: true });
    expect(state([declared()], "2027-12-09").status).toBe("in_force");
  });

  it("vencida no dia seguinte ao fim; revogada; nova declaração reabre", () => {
    expect(state([declared()], "2027-12-10")).toMatchObject({
      status: "expired",
      exempt: false,
    });
    const revoked: PcmsoExemptionEvent = {
      ...declared({ id: "e2", declaredAt: "2026-12-12T10:00:00.000Z" }),
      kind: "revoked",
      companySize: null,
      validUntil: null,
      reason: "Mudou de atividade.",
    };
    expect(state([declared(), revoked])).toMatchObject({
      status: "revoked",
      exempt: false,
    });
    expect(state([declared(), revoked]).current?.id).toBe("e1");
    const again = declared({ id: "e3", declaredAt: "2026-12-13T10:00:00.000Z" });
    expect(state([again, revoked, declared()]).status).toBe("in_force");
  });

  it("condição viva que falha (GR mudou para 3 ou risco químico validado): deixa de valer", () => {
    expect(state([declared()], "2026-12-14", { riskGrade: 3 })).toMatchObject({
      status: "conditions_changed",
      exempt: false,
    });
    const s = state([declared()], "2026-12-14", {
      exposures: [{ ges: "Copa", riskStatus: "validated", agentTypes: ["chemical"] }],
    });
    expect(s.status).toBe("conditions_changed");
    expect(pcmsoExemptionReadinessMessage(s)).toContain(
      "há risco químico validado no GES Copa",
    );
  });
});

describe("dispensa do PCMSO — efeitos (só avisos)", () => {
  const readinessInput = (pcmsoExemptionMessage?: string | null) =>
    ({
      companyId: "c1",
      company: {
        razaoSocial: "ME Fictícia",
        cnpj: "11222333000181",
        cnae: "6201-5",
        mainActivity: "Escritório",
        riskGrade: 1,
      },
      activeEmployees: 3,
      coordinator: null,
      proposal: buildExamProposal([]),
      usableRisks: [],
      activePhysicians: 1,
      examPlan: { approved: null, draftVersion: null },
      interpretationCriteriaMissing: null,
      analyticalReport: null,
      pcmsoExemptionMessage,
    }) as PcmsoReadinessInput;

  it("conferência do PCMSO: aviso a mais; nenhum bloqueio sai nem entra", () => {
    const without = checkPcmsoReadiness(readinessInput());
    const message = pcmsoExemptionReadinessMessage(
      pcmsoExemptionState({
        events: [declared()],
        riskGrade: 1,
        exposures: clean,
        today: "2026-12-14",
      }),
    );
    expect(message).toContain(
      "dispensada do PCMSO (NR-01 1.8.6) em 10/12/2026, válida até 09/12/2027",
    );
    const withMsg = checkPcmsoReadiness(readinessInput(message));
    expect(withMsg.items.filter((i) => i.severity === "blocking")).toEqual(
      without.items.filter((i) => i.severity === "blocking"),
    );
    expect(withMsg.items.find((i) => i.code === "pcmso_exemption")).toMatchObject({
      severity: "warning",
      reference: "NR-01 1.8.6; NR-01 1.8.7.1",
    });
    expect(without.items.some((i) => i.code === "pcmso_exemption")).toBe(false);
  });

  it("ASO: aviso só da conferência (7.7.3); conteúdo e hash iguais; aviso do coordenador segue", () => {
    const facts: AsoFacts = {
      exam: {
        examType: "periodic",
        performedAt: "2026-12-11",
        aptitude: "fit",
        clinicalExamModality: "in_person",
        companyId: "c1",
      },
      examinerConclusion: null,
      employee: {
        fullName: "Pessoa Fictícia",
        cpf: "00000000191",
        companyId: "c1",
        jobRole: "Assistente",
        gesId: "g1",
        gesName: "Escritório",
      },
      company: { razaoSocial: "ME Fictícia", cnpj: "11222333000181" },
      examiner: {
        name: "Dr. Examinador",
        profession: "physician",
        registration: "CRM 1/MA",
        registrationUf: "MA",
      },
      coordinator: null,
      risks: { validated: [], pending: 0, usableSources: 1 },
      procedures: [],
      plannedProcedures: [],
      riskAbsence: null,
    };
    const exempt = { ...facts, pcmsoExempt: true };
    const codes = asoReadiness(exempt).map((i) => i.code);
    expect(codes).toContain(PCMSO_EXEMPT_ASO_CODE);
    expect(codes).toContain("coordinator_missing");
    expect(asoReadiness(facts).map((i) => i.code)).not.toContain(PCMSO_EXEMPT_ASO_CODE);
    const a = composeAso(facts);
    const b = composeAso(exempt);
    expect(asoContentHash(b)).toBe(asoContentHash(a));
    expect(JSON.stringify(b)).not.toContain(PCMSO_EXEMPT_ASO_CODE);
    // Com coordenador designado, a dispensa não muda nada na conferência.
    expect(
      asoReadiness({
        ...exempt,
        coordinator: { name: "Dra.", registration: "CRM 2/MA", rqe: "1" },
      }).map((i) => i.code),
    ).not.toContain(PCMSO_EXEMPT_ASO_CODE);
  });
});
