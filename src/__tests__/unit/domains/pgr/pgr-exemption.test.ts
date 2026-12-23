import {
  PGR_EXEMPTION_REFERENCE,
  pgrExemptionDeclarationProblems,
  pgrExemptionDeclareSchema,
  pgrExemptionExposureCondition,
  pgrExemptionRevokeSchema,
  pgrExemptionState,
  type PgrExemptionEvent,
} from "@/shared/domains/pgr/pgr-exemption";

const declared: PgrExemptionEvent = {
  id: "e1",
  kind: "declared",
  companySize: "me",
  sizeEvidence: "Enquadramento fictício",
  digitalDeclarationOn: "2026-03-01",
  digitalDeclarationReference: null,
  riskGradeSnapshot: 1,
  reason: null,
  declaredBy: "owner",
  declaredAt: "2026-03-02T12:00:00.000Z",
};
const revoked: PgrExemptionEvent = {
  ...declared,
  id: "e2",
  kind: "revoked",
  companySize: null,
  sizeEvidence: null,
  digitalDeclarationOn: null,
  riskGradeSnapshot: null,
  reason: "Mudança de atividade fictícia.",
  declaredAt: "2026-04-02T12:00:00.000Z",
};
const clean = [{ ges: "GES A", agentTypes: ["ergonomic", "psychosocial", "accident"] }];

describe("dispensa do PGR (NR-01 1.8.4)", () => {
  it("referência normativa", () => {
    expect(PGR_EXEMPTION_REFERENCE).toBe("NR-01 1.8.4");
  });

  it("só ME e EPP (MEI fora deste registro)", () => {
    const base = {
      sizeEvidence: "Enquadramento",
      digitalDeclarationOn: "2026-03-01",
    };
    expect(
      pgrExemptionDeclareSchema.safeParse({ ...base, companySize: "me" }).success,
    ).toBe(true);
    expect(
      pgrExemptionDeclareSchema.safeParse({ ...base, companySize: "epp" }).success,
    ).toBe(true);
    expect(
      pgrExemptionDeclareSchema.safeParse({ ...base, companySize: "mei" }).success,
    ).toBe(false);
  });

  it("revogação exige motivo", () => {
    expect(pgrExemptionRevokeSchema.safeParse({ reason: "curto" }).success).toBe(false);
    expect(
      pgrExemptionRevokeSchema.safeParse({ reason: "Motivo suficientemente longo." })
        .success,
    ).toBe(true);
  });

  it("psicossocial, ergonômico e acidente não impedem; físico, químico e biológico sim", () => {
    expect(pgrExemptionExposureCondition(clean).met).toBe(true);
    for (const agent of ["physical", "chemical", "biological"]) {
      const condition = pgrExemptionExposureCondition([
        { ges: "GES A", agentTypes: [agent] },
      ]);
      expect(condition.met).toBe(false);
      expect(condition.state).toContain("GES A");
    }
    expect(pgrExemptionExposureCondition([]).met).toBe(false);
    expect(pgrExemptionExposureCondition(null).met).toBe(false);
  });

  it("estados: sem declaração, em vigor, condição mudou e revogada", () => {
    const input = { riskGrade: 1, exposures: clean };
    expect(pgrExemptionState({ events: [], ...input }).status).toBe("none");
    const inForce = pgrExemptionState({ events: [declared], ...input });
    expect(inForce).toMatchObject({ status: "in_force", declared: true });
    const changed = pgrExemptionState({
      events: [declared],
      riskGrade: 3,
      exposures: clean,
    });
    expect(changed).toMatchObject({ status: "conditions_changed", declared: false });
    const chemical = pgrExemptionState({
      events: [declared],
      riskGrade: 1,
      exposures: [{ ges: "GES A", agentTypes: ["chemical"] }],
    });
    expect(chemical.declared).toBe(false);
    const afterRevoke = pgrExemptionState({ events: [declared, revoked], ...input });
    expect(afterRevoke).toMatchObject({ status: "revoked", declared: false });
  });

  it("problemas da declaração: grau, data futura e risco químico", () => {
    const values = {
      companySize: "me" as const,
      sizeEvidence: "Enquadramento",
      digitalDeclarationOn: "2026-03-01",
    };
    expect(
      pgrExemptionDeclarationProblems({
        values,
        riskGrade: 1,
        exposures: clean,
        today: "2026-06-01",
      }),
    ).toEqual([]);
    const problems = pgrExemptionDeclarationProblems({
      values: { ...values, digitalDeclarationOn: "2026-12-01" },
      riskGrade: 3,
      exposures: [{ ges: "GES A", agentTypes: ["chemical"] }],
      today: "2026-06-01",
    });
    expect(problems.join(" ")).toContain("não pode ser futura");
    expect(problems.join(" ")).toContain("químico");
    expect(problems.length).toBeGreaterThanOrEqual(3);
  });
});
