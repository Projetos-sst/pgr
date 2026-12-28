/**
 * Mudança de riscos (NR-7 7.5.10; NOB-110, F6a, lacuna 5): comparação conservadora, janela de 30
 * dias, atraso, um exame por mudança, avaliação do médico e entradas. Dados fictícios.
 */
import {
  assignmentEffectiveOnSchema,
  assignmentPreviewSchema,
  compareAssignmentRisks,
  deriveRiskChanges,
  previewMessage,
  riskChangeAssessmentSchema,
  type RiskChangeAssessmentInput,
  type RiskChangeInput,
  type RiskChangeSource,
} from "@/shared/domains/medicine/risk-change";

const risk = (
  description: string,
  exposureGroup = "Produção",
  agentType = "physical",
  status = "validated",
  originGesId: string | undefined = undefined,
) => ({
  status,
  content: { exposureGroup, description, agentType, jobRole: "", originGesId },
});

const source = (overrides: Partial<RiskChangeSource> = {}): RiskChangeSource => ({
  id: "s1",
  version: "1",
  fingerprint: "fp-1",
  superseded: false,
  freshness: "current",
  risks: [
    risk("Ruído", "Produção"),
    risk("Ruído", "Pintura"),
    risk("Tolueno", "Pintura", "chemical"),
    risk("Ruído", "Expedição"),
  ],
  ...overrides,
});

const scope = (gesName: string, gesId = `id-${gesName}`) => ({
  gesId,
  gesName,
  jobRole: "Operador",
});

describe("compareAssignmentRisks", () => {
  it("riscos diferentes → changed, com as listas (só tipo e descrição)", () => {
    const c = compareAssignmentRisks({
      sources: [source()],
      previous: scope("Produção"),
      next: scope("Pintura"),
      companyChanged: false,
    });
    expect(c.outcome).toBe("changed");
    expect(c.previousRisks).toEqual([{ agentType: "physical", description: "Ruído" }]);
    expect(c.newRisks).toHaveLength(2);
    expect(c.basisSources).toEqual([{ id: "s1", version: "1", fingerprint: "fp-1" }]);
  });

  it("mesmos riscos (descrição normalizada) → unchanged", () => {
    const c = compareAssignmentRisks({
      sources: [
        source({ risks: [risk("Ruído", "Produção"), risk(" ruído ", "Expedição")] }),
      ],
      previous: scope("Produção"),
      next: scope("Expedição"),
      companyChanged: false,
    });
    expect(c.outcome).toBe("unchanged");
  });

  it("troca de empresa → company_change (D5.4), sem comparar", () => {
    expect(
      compareAssignmentRisks({
        sources: [],
        previous: scope("Produção"),
        next: scope("Pintura"),
        companyChanged: true,
      }).outcome,
    ).toBe("company_change");
  });

  it.each([
    ["fonte desatualizada", [source({ freshness: "changed" })]],
    ["fonte indisponível", [source({ freshness: "unavailable" })]],
    ["sem base", []],
    [
      "risco pendente no novo GES",
      [
        source({
          risks: [risk("Ruído"), risk("Calor", "Pintura", "physical", "pending")],
        }),
      ],
    ],
    [
      "novo GES sem riscos validados (ausência não presumida)",
      [source({ risks: [risk("Ruído")] })],
    ],
  ])("%s → unknown (nunca 'sem mudança')", (_label, sources) => {
    expect(
      compareAssignmentRisks({
        sources: sources as RiskChangeSource[],
        previous: scope("Produção"),
        next: scope("Pintura"),
        companyChanged: false,
      }).outcome,
    ).toBe("unknown");
  });

  it("lotação sem GES antes → unknown", () => {
    expect(
      compareAssignmentRisks({
        sources: [source()],
        previous: { gesId: null, gesName: null, jobRole: null },
        next: scope("Pintura"),
        companyChanged: false,
      }).outcome,
    ).toBe("unknown");
  });

  it("fonte substituída não conta; risco rejeitado não conta", () => {
    const c = compareAssignmentRisks({
      sources: [
        source({ id: "old", superseded: true, risks: [risk("Poeira", "Pintura")] }),
        source({
          risks: [
            risk("Ruído"),
            risk("Ruído", "Pintura"),
            risk("Benzeno", "Pintura", "chemical", "rejected"),
          ],
        }),
      ],
      previous: scope("Produção"),
      next: scope("Pintura"),
      companyChanged: false,
    });
    expect(c.outcome).toBe("unchanged");
  });

  it("simulação traduz o resultado sem gravar", () => {
    expect(previewMessage({ outcome: "changed" } as never).examRequired).toBe(true);
    expect(previewMessage({ outcome: "unchanged" } as never).examRequired).toBe(false);
    expect(
      previewMessage({ outcome: "unknown", reason: "x" } as never).examRequired,
    ).toBeNull();
  });
});

const change = (overrides: Partial<RiskChangeInput> = {}): RiskChangeInput => ({
  id: "ch1",
  employeeId: "e1",
  companyId: "c1",
  previousCompanyId: "c1",
  effectiveOn: "2026-06-15",
  recordedAt: "2026-06-15T10:00:00Z",
  ...overrides,
});
const system = (
  outcome: RiskChangeAssessmentInput["outcome"],
  changeId = "ch1",
): RiskChangeAssessmentInput => ({
  changeId,
  kind: "system_comparison",
  outcome,
  recordedAt: "2026-06-15T10:00:00Z",
});
const exam = (id: string, performedAt: string, companyId = "c1") => ({
  id,
  employeeId: "e1",
  companyId,
  performedAt,
});

describe("deriveRiskChanges", () => {
  const derive = (args: Partial<Parameters<typeof deriveRiskChanges>[0]>) =>
    deriveRiskChanges({
      changes: [change()],
      assessments: [system("changed")],
      exams: [],
      today: "2026-07-01",
      ...args,
    });

  it("riscos mudaram e nenhum exame: atrasado com prazo = data da mudança", () => {
    expect(derive({})[0]).toMatchObject({
      status: "overdue",
      deadline: "2026-06-15",
      windowFrom: "2026-05-16",
    });
  });

  it("no próprio dia da mudança ainda é 'exigido'", () => {
    expect(derive({ today: "2026-06-15" })[0].status).toBe("required");
  });

  it("janela de 30 dias: 30 dias antes cumpre; 31 dias antes não", () => {
    expect(derive({ exams: [exam("x1", "2026-05-16")] })[0].status).toBe("done");
    expect(derive({ exams: [exam("x1", "2026-05-15")] })[0].status).toBe("overdue");
  });

  it("exame no mesmo dia da mudança cumpre no prazo", () => {
    expect(derive({ exams: [exam("x1", "2026-06-15")] })[0].status).toBe("done");
  });

  it("exame depois da data: cumprido com atraso (nunca 'no prazo')", () => {
    expect(derive({ exams: [exam("x1", "2026-06-20")] })[0]).toMatchObject({
      status: "done_late",
      examId: "x1",
    });
  });

  it("exame de outra empresa não cumpre", () => {
    expect(derive({ exams: [exam("x1", "2026-06-10", "c2")] })[0].status).toBe("overdue");
  });

  it("cada exame cumpre uma mudança só; o exame na janela da 2ª fica com a 2ª", () => {
    const list = derive({
      changes: [change(), change({ id: "ch2", effectiveOn: "2026-09-01" })],
      assessments: [system("changed"), system("changed", "ch2")],
      exams: [exam("x1", "2026-08-20")],
      today: "2026-09-10",
    });
    expect(list.map((v) => [v.changeId, v.status])).toEqual([
      ["ch1", "overdue"],
      ["ch2", "done"],
    ]);
  });

  it("exame atrasado depois da mudança seguinte não cumpre a anterior", () => {
    const list = derive({
      changes: [change(), change({ id: "ch2", effectiveOn: "2026-09-01" })],
      assessments: [system("changed"), system("unchanged", "ch2")],
      exams: [exam("x1", "2026-09-10")],
      today: "2026-09-20",
    });
    expect(list.find((v) => v.changeId === "ch1")!.status).toBe("overdue");
  });

  it("sem comparação ou comparação desconhecida → a avaliar, com prazo", () => {
    expect(derive({ assessments: [] })[0]).toMatchObject({
      status: "to_assess",
      basis: "none",
      deadline: "2026-06-15",
    });
    expect(derive({ assessments: [system("unknown")] })[0].status).toBe("to_assess");
  });

  it("unchanged e troca de empresa → não exigido", () => {
    expect(derive({ assessments: [system("unchanged")] })[0].status).toBe("not_required");
    expect(derive({ assessments: [system("company_change")] })[0].status).toBe(
      "not_required",
    );
  });

  it("avaliação do médico prevalece: dispensa e exigência (a mais recente)", () => {
    const waiver: RiskChangeAssessmentInput = {
      changeId: "ch1",
      kind: "medical_waiver",
      outcome: "changed",
      recordedAt: "2026-06-16T09:00:00Z",
    };
    expect(derive({ assessments: [system("changed"), waiver] })[0].status).toBe("waived");
    const required: RiskChangeAssessmentInput = {
      ...waiver,
      kind: "medical_required",
      outcome: "unknown",
      recordedAt: "2026-06-17T09:00:00Z",
    };
    expect(derive({ assessments: [system("unknown"), waiver, required] })[0].status).toBe(
      "overdue",
    );
  });
});

describe("entradas", () => {
  it("data da mudança: não futura; vazio = hoje (undefined)", () => {
    expect(assignmentEffectiveOnSchema.parse("")).toBeUndefined();
    expect(assignmentEffectiveOnSchema.safeParse("2999-01-01").success).toBe(false);
    expect(assignmentEffectiveOnSchema.safeParse("2026-02-30").success).toBe(false);
    expect(assignmentEffectiveOnSchema.parse("2026-01-31")).toBe("2026-01-31");
  });

  it("simulação aceita GES/função ou nulos", () => {
    expect(assignmentPreviewSchema.parse({ gesId: "", jobRoleId: null })).toEqual({
      gesId: null,
      jobRoleId: null,
    });
    expect(assignmentPreviewSchema.safeParse({ gesId: "x" }).success).toBe(false);
  });

  it("avaliação do médico: justificativa de 20 a 2.000 caracteres", () => {
    expect(
      riskChangeAssessmentSchema.safeParse({
        kind: "medical_waiver",
        justification: "curta",
      }).success,
    ).toBe(false);
    expect(
      riskChangeAssessmentSchema.safeParse({
        kind: "medical_waiver",
        justification: "Mesma atividade e mesmos agentes no novo setor.",
      }).success,
    ).toBe(true);
    expect(
      riskChangeAssessmentSchema.safeParse({
        kind: "system_comparison",
        justification: "x".repeat(30),
      }).success,
    ).toBe(false);
  });
});

describe("revisão F6a (P2): função do risco que não casa com nenhum lado", () => {
  it("'Pintor' × 'Pintor Industrial' não some em silêncio: unknown (a avaliar)", () => {
    const withRole = (description: string, group: string, jobRole: string) => ({
      status: "validated",
      content: { exposureGroup: group, description, agentType: "chemical", jobRole },
    });
    const c = compareAssignmentRisks({
      sources: [
        source({
          risks: [
            risk("Ruído", "Produção"),
            risk("Ruído", "Pintura"),
            withRole("Tolueno", "Pintura", "Pintor Industrial"),
          ],
        }),
      ],
      previous: { gesId: "id-Produção", gesName: "Produção", jobRole: "Pintor" },
      next: { gesId: "id-Pintura", gesName: "Pintura", jobRole: "Pintor" },
      companyChanged: false,
    });
    expect(c.outcome).toBe("unknown");
  });

  it("função do risco igual à de um dos lados continua comparável", () => {
    const c = compareAssignmentRisks({
      sources: [
        source({
          risks: [
            risk("Ruído", "Produção"),
            {
              status: "validated",
              content: {
                exposureGroup: "Pintura",
                description: "Ruído",
                agentType: "physical",
                jobRole: "Pintor",
              },
            },
          ],
        }),
      ],
      previous: { gesId: "id-Produção", gesName: "Produção", jobRole: "Pintor" },
      next: { gesId: "id-Pintura", gesName: "Pintura", jobRole: "Pintor" },
      companyChanged: false,
    });
    expect(c.outcome).toBe("unchanged");
  });
});
