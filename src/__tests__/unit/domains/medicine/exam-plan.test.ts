/**
 * Plano de exames (NOB-150): schemas das decisões do coordenador e itens do rascunho a partir
 * da proposta. Dados fictícios.
 */
import {
  addItemSchema,
  approvePlanSchema,
  basedOnFromProposal,
  draftItemsFromProposal,
  effectivePeriodicityMonths,
  examPlanByType,
  itemDecisionSchema,
  itemScheduleProblem,
  planApprovalGapMessage,
  planBasisStatus,
  planRiskIds,
  proposalUsableRiskIds,
} from "@/shared/domains/medicine/exam-plan";
import {
  buildExamProposal,
  type ProposalSource,
} from "@/shared/domains/medicine/exam-proposal";

const WHY = "Justificativa clínica fictícia.";

// NOB-112 (etapa E): mensagens em português onde o padrão do Zod vazava em inglês.
describe("mensagens dos schemas do plano", () => {
  const messages = (r: { error?: { issues: { message: string }[] } }) =>
    (r.error?.issues ?? []).map((i) => i.message);

  it("decisão inválida e textos longos têm mensagem própria", () => {
    expect(
      messages(itemDecisionSchema.safeParse({ decision: "x", periodicity: "Anual" })),
    ).toContain("Escolha manter ou retirar o exame.");
    const long = "x".repeat(501);
    const added = messages(
      addItemSchema.safeParse({
        exposureGroup: long,
        jobRole: long,
        code: "0281",
        otherDescription: long,
        periodicity: "Anual",
        justification: WHY,
      }),
    );
    expect(added).toContain("Máximo de 500 caracteres.");
    expect(added.join(" ")).not.toMatch(/Too big|Too small/);
  });
});

function source(code: string, group = "Produção", jobRole?: string): ProposalSource {
  return {
    id: "s1",
    kind: "internal",
    title: "PGR da plataforma",
    version: "Revisão 3",
    reference: "PGR:x",
    freshness: "current",
    superseded: false,
    risks: [
      {
        id: `r-${code}`,
        status: "validated",
        content: {
          agentType: "chemical",
          description: "Risco fictício",
          exposureGroup: group,
          jobRole,
          originalData: { inventory: { noxious_agent_code: code } },
        },
      },
    ],
  };
}

describe("itemDecisionSchema", () => {
  it("manter não exige justificativa; retirar exige", () => {
    expect(
      itemDecisionSchema.safeParse({ decision: "kept", periodicity: "Anual" }).success,
    ).toBe(true);
    expect(
      itemDecisionSchema.safeParse({ decision: "removed", periodicity: "Anual" }).success,
    ).toBe(false);
    expect(
      itemDecisionSchema.safeParse({
        decision: "removed",
        periodicity: "Anual",
        justification: WHY,
      }).success,
    ).toBe(true);
  });

  it("periodicidade obrigatória e campos extras recusados", () => {
    expect(
      itemDecisionSchema.safeParse({ decision: "kept", periodicity: "" }).success,
    ).toBe(false);
    expect(
      itemDecisionSchema.safeParse({
        decision: "kept",
        periodicity: "Anual",
        updatedBy: "x",
      }).success,
    ).toBe(false);
  });
});

describe("addItemSchema", () => {
  const base = { exposureGroup: "Produção", periodicity: "Anual", justification: WHY };
  it("aceita código da Tabela 27 e exige justificativa", () => {
    expect(addItemSchema.parse({ ...base, code: "1057" })).toMatchObject({
      code: "1057",
      jobRole: "",
    });
    expect(
      addItemSchema.safeParse({ ...base, code: "1057", justification: "" }).success,
    ).toBe(false);
  });
  it("recusa código inventado; 9999 exige descrição", () => {
    expect(addItemSchema.safeParse({ ...base, code: "0000" }).success).toBe(false);
    expect(addItemSchema.safeParse({ ...base, code: "9999" }).success).toBe(false);
    expect(
      addItemSchema.safeParse({
        ...base,
        code: "9999",
        otherDescription: "Exame fictício",
      }).success,
    ).toBe(true);
  });
});

describe("approvePlanSchema", () => {
  it("observação opcional e limitada", () => {
    expect(approvePlanSchema.parse({})).toEqual({});
    expect(approvePlanSchema.safeParse({ note: "x".repeat(2001) }).success).toBe(false);
  });
});

describe("draftItemsFromProposal", () => {
  it("exame clínico + um item por grupo × função × procedimento, com a regra de origem", () => {
    const proposal = buildExamProposal([source("01.18.001", "Britagem", "Operador")]);
    expect(draftItemsFromProposal(proposal)).toEqual([
      expect.objectContaining({
        exposureGroup: "Britagem",
        jobRole: "Operador",
        procedureCode: "0295",
        ruleId: "nr7-7.5.6-exame-clinico",
      }),
      expect.objectContaining({
        exposureGroup: "Britagem",
        jobRole: "Operador",
        procedureCode: "1057",
        ruleId: "nr7-anexo-iii-espirometria",
      }),
      expect.objectContaining({
        procedureCode: "1078",
        ruleId: "nr7-anexo-iii-radiografia-torax",
      }),
    ]);
  });

  it("sem sugestões, só o exame clínico; proveniência registra fontes e exclusões", () => {
    const proposal = buildExamProposal([source("01.01.001")]);
    expect(draftItemsFromProposal(proposal).map((i) => i.procedureCode)).toEqual([
      "0295",
    ]);
    expect(basedOnFromProposal(proposal)).toMatchObject({
      sources: [{ id: "s1", kind: "internal", version: "Revisão 3" }],
      withoutRule: 1,
    });
  });
});

describe("conjunto de riscos validados do plano (lote 3)", () => {
  // Fonte externa: Calor validado, Poeira pendente (mesma fonte, mesma versão).
  const external = (poeira: "pending" | "validated"): ProposalSource => ({
    id: "ext",
    kind: "external",
    title: "PGR externo fictício",
    version: "2026.1",
    reference: "Documento fictício",
    freshness: "external_reference",
    superseded: false,
    risks: [
      {
        id: "calor",
        status: "validated",
        content: { agentType: "physical", description: "Calor", exposureGroup: "GES A" },
      },
      {
        id: "poeira",
        status: poeira,
        content: {
          agentType: "chemical",
          description: "Poeira mineral",
          exposureGroup: "GES A",
        },
      },
    ],
  });
  const live = (proposal: ReturnType<typeof buildExamProposal>) => ({
    sources: proposal.basis,
    riskIds: proposalUsableRiskIds(proposal),
  });

  it("a proveniência grava os ids dos riscos utilizáveis (com e sem regra), ordenados", () => {
    const proposal = buildExamProposal([external("validated"), source("01.18.001")]);
    expect(proposalUsableRiskIds(proposal)).toEqual(["calor", "poeira", "r-01.18.001"]);
    expect(basedOnFromProposal(proposal).riskIds).toEqual([
      "calor",
      "poeira",
      "r-01.18.001",
    ]);
    // Pendente não entra.
    const pending = buildExamProposal([external("pending")]);
    expect(basedOnFromProposal(pending).riskIds).toEqual(["calor"]);
  });

  it("risco validado depois do plano na mesma fonte desatualiza o plano; sem mudança, atual", () => {
    const before = buildExamProposal([external("pending")]);
    const basedOn = basedOnFromProposal(before);
    expect(planBasisStatus(basedOn, live(before))).toBe("current");
    // Antes da correção, só id e versão da fonte eram comparados: o plano parecia atual.
    const after = buildExamProposal([external("validated")]);
    expect(planBasisStatus(basedOn, live(after))).toBe("outdated");
    expect(planBasisStatus(basedOn, { sources: [], riskIds: ["calor"] })).toBe(
      "outdated",
    );
  });

  it("plano legado (sem riskIds): só fontes; formato inválido do conjunto também é legado", () => {
    const proposal = buildExamProposal([external("validated")]);
    const legacy = { sources: [{ id: "ext", version: "2026.1" }] };
    expect(planRiskIds(legacy)).toBeNull();
    expect(planRiskIds({ ...legacy, riskIds: [1] })).toBeNull();
    expect(planRiskIds({ riskIds: ["b", "a", "a"] })).toEqual(["a", "b"]);
    expect(planBasisStatus(legacy, live(proposal))).toBe("legacy");
    expect(
      planBasisStatus({ sources: [{ id: "ext", version: "2025.9" }] }, live(proposal)),
    ).toBe("outdated");
  });
});

describe("tipos de exame e meses padrão do rascunho (questionário do médico, P2)", () => {
  const byCode = (code: string, agent: string) =>
    draftItemsFromProposal(buildExamProposal([source(agent)])).find(
      (i) => i.procedureCode === code,
    )!;

  it("exame clínico em todos os tipos, periódico de 12 meses para exposto (NR-7 7.5.8, II)", () => {
    expect(byCode("0295", "02.01.001")).toMatchObject({
      examTypes: [
        "admissional",
        "periodic",
        "change_of_function",
        "return_to_work",
        "dismissal",
      ],
      periodicityMonths: 12,
    });
    expect(byCode("0295", "02.01.001").periodicity).toMatch(/12 meses/);
  });

  it("grupo só com 'ausência de agente nocivo' sugere periódico de 24 meses", () => {
    expect(byCode("0295", "09.01.001").periodicityMonths).toBe(24);
  });

  it("audiometria: admissional, periódico anual e demissional (Anexo II, item 4.1)", () => {
    expect(byCode("0281", "02.01.001")).toMatchObject({
      examTypes: ["admissional", "periodic", "dismissal"],
      periodicityMonths: 12,
    });
  });

  it("espirometria pelo texto da regra; radiografia (Quadro 1) começa vazia", () => {
    expect(byCode("1057", "01.18.001")).toMatchObject({
      examTypes: ["admissional", "periodic"],
      periodicityMonths: 24,
    });
    expect(byCode("1078", "01.18.001")).toMatchObject({
      examTypes: [],
      periodicityMonths: null,
    });
  });

  it("GES de origem do PGR interno vai para o item (casamento por id no cronograma)", () => {
    const internal = source("02.01.001");
    internal.risks[0].content.originGesId = "ges-1";
    const items = draftItemsFromProposal(buildExamProposal([internal]));
    expect(items.every((i) => i.gesId === "ges-1")).toBe(true);
    expect(
      draftItemsFromProposal(buildExamProposal([source("02.01.001")]))[0].gesId,
    ).toBe(null);
  });
});

describe("campos do cronograma nos schemas do item", () => {
  it("tipos válidos são ordenados; tipo inventado e meses fora de 1..60 são recusados", () => {
    expect(
      itemDecisionSchema.parse({
        decision: "kept",
        periodicity: "Anual",
        examTypes: ["dismissal", "admissional"],
        periodicityMonths: "",
        clinicId: "",
      }),
    ).toMatchObject({
      examTypes: ["admissional", "dismissal"],
      periodicityMonths: null,
      clinicId: null,
    });
    expect(
      itemDecisionSchema.safeParse({
        decision: "kept",
        periodicity: "Anual",
        examTypes: ["mensal"],
      }).success,
    ).toBe(false);
    for (const months of ["0", "61", "1.5"])
      expect(
        itemDecisionSchema.safeParse({
          decision: "kept",
          periodicity: "Anual",
          periodicityMonths: months,
        }).success,
      ).toBe(false);
  });

  it("periódico marcado com meses vazios é recusado no campo dos meses", () => {
    const result = addItemSchema.safeParse({
      exposureGroup: "Produção",
      code: "1057",
      periodicity: "Anual",
      justification: WHY,
      examTypes: ["periodic"],
      periodicityMonths: "",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({ path: ["periodicityMonths"] });
  });

  it("ausente = não muda (campos opcionais)", () => {
    expect(
      itemDecisionSchema.parse({ decision: "kept", periodicity: "Anual" }),
    ).not.toHaveProperty("examTypes");
  });

  it("retirar um exame nunca exige os meses, mesmo com o periódico marcado", () => {
    const base = {
      periodicity: "Anual",
      examTypes: ["admissional", "periodic"],
      periodicityMonths: "",
    };
    expect(
      itemDecisionSchema.safeParse({ ...base, decision: "removed", justification: WHY })
        .success,
    ).toBe(true);
    const paths = (r: { error?: { issues: { path: PropertyKey[] }[] } }) =>
      (r.error?.issues ?? []).map((i) => i.path.join("."));
    expect(paths(itemDecisionSchema.safeParse({ ...base, decision: "kept" }))).toEqual([
      "periodicityMonths",
    ]);
    // Acrescentado conta como mantido: exige.
    expect(
      paths(
        addItemSchema.safeParse({
          ...base,
          exposureGroup: "Produção",
          code: "1057",
          justification: WHY,
        }),
      ),
    ).toEqual(["periodicityMonths"]);
    expect(
      itemScheduleProblem({
        decision: "removed",
        examTypes: ["periodic"],
        periodicityMonths: null,
      }),
    ).toBeNull();
  });

  it("meses só com periódico: tipos de evento nunca carregam meses; tipos nulos não mudam", () => {
    expect(effectivePeriodicityMonths(["admissional", "periodic"], 6)).toBe(6);
    expect(effectivePeriodicityMonths(["admissional", "dismissal"], 6)).toBeNull();
    expect(
      effectivePeriodicityMonths(["return_to_work", "change_of_function"], 12),
    ).toBeNull();
    expect(effectivePeriodicityMonths([], 12)).toBeNull();
    expect(effectivePeriodicityMonths(null, null)).toBeNull();
    // Eventos sem meses são válidos no schema (meses vazios só são exigidos com o periódico).
    expect(
      itemDecisionSchema.safeParse({
        decision: "kept",
        periodicity: "Sob demanda",
        examTypes: ["return_to_work", "dismissal"],
        periodicityMonths: "",
      }).success,
    ).toBe(true);
  });
});

describe("bloqueio da aprovação sem tipos ou meses", () => {
  const base = {
    exposureGroup: "Produção",
    jobRole: "",
    procedureCode: "1078",
    otherDescription: null,
    decision: "kept" as const,
    examTypes: ["admissional" as const],
    periodicityMonths: null,
  };

  it("plano completo aprova; retirado não conta", () => {
    expect(planApprovalGapMessage([base])).toBeNull();
    expect(
      planApprovalGapMessage([{ ...base, decision: "removed", examTypes: [] }]),
    ).toBeNull();
  });

  it("sem tipos ou periódico sem meses: mensagem em pt-BR com o exame e o grupo", () => {
    const message = planApprovalGapMessage([
      { ...base, examTypes: [] },
      { ...base, procedureCode: "1057", examTypes: ["periodic"] },
      { ...base, procedureCode: "0281", examTypes: null },
    ]);
    expect(message).toMatch(
      /^O plano não pode ser aprovado ainda: defina os tipos de exame/,
    );
    expect(message).toMatch(/de 2 exame\(s\)/);
    expect(message).toMatch(/intervalo em meses do periódico de 1 exame\(s\): 1057/);
    expect(message).toMatch(/\(Produção\)/);
  });

  it("itemScheduleProblem distingue tipos e meses", () => {
    expect(itemScheduleProblem({ ...base, examTypes: [] })).toBe("missing_types");
    expect(itemScheduleProblem({ ...base, examTypes: ["periodic"] })).toBe(
      "missing_months",
    );
    expect(
      itemScheduleProblem({ ...base, examTypes: ["periodic"], periodicityMonths: 12 }),
    ).toBeNull();
  });
});

describe("plano por tipo de exame", () => {
  it("uma tabela por tipo com periodicidade e clínica; sem tipos vai para 'a definir'", () => {
    const byType = examPlanByType([
      {
        exposureGroup: "Produção",
        jobRole: "",
        procedureCode: "0281",
        otherDescription: null,
        decision: "kept",
        examTypes: ["admissional", "periodic", "dismissal"],
        periodicityMonths: 12,
        clinicName: "Clínica Fictícia",
      },
      {
        exposureGroup: "Produção",
        jobRole: "",
        procedureCode: "1078",
        otherDescription: null,
        decision: "kept",
        examTypes: null,
      },
      {
        exposureGroup: "Produção",
        jobRole: "",
        procedureCode: "1057",
        otherDescription: null,
        decision: "removed",
        examTypes: ["periodic"],
        periodicityMonths: 24,
      },
    ]);
    expect(byType.types.map((t) => [t.label, t.procedures.length])).toEqual([
      ["Admissional", 1],
      ["Periódico", 1],
      ["Mudança de riscos ocupacionais", 0],
      ["Retorno ao Trabalho", 0],
      ["Demissional", 1],
    ]);
    expect(byType.types[1].procedures[0]).toMatchObject({
      procedureCode: "0281",
      periodicity: "A cada 12 meses",
      clinic: "Clínica Fictícia",
      groups: "Produção",
    });
    expect(byType.types[0].procedures[0].periodicity).toBe("Na admissão");
    expect(byType.types[4].procedures[0].periodicity).toBe("Sob demanda");
    expect(byType.toDefine).toEqual([
      expect.objectContaining({ procedureCode: "1078", clinic: "a definir" }),
    ]);
  });
});
