/**
 * Conferência do PCMSO (NOB-148): o que bloqueia e o que só avisa. Desde a NOB-108 não há
 * etapa inexistente (as campanhas de saúde têm cadastro). Dados fictícios.
 */
import {
  buildExamProposal,
  type ProposalSource,
} from "@/shared/domains/medicine/exam-proposal";
import {
  checkPcmsoReadiness,
  type PcmsoReadinessInput,
} from "@/shared/domains/medicine/pcmso-readiness";

const COMPANY = "c1111111-1111-4111-8111-111111111111";

function source(overrides: Partial<ProposalSource> = {}): ProposalSource {
  return {
    id: "s1",
    kind: "internal",
    title: "PGR da plataforma",
    version: "Revisão 1",
    reference: "PGR:x",
    freshness: "current",
    superseded: false,
    risks: [
      {
        id: "r1",
        status: "validated",
        content: {
          agentType: "physical",
          description: "Ruído fictício",
          exposureGroup: "Produção",
          possibleInjuries: "Perda auditiva",
          originalData: { inventory: { noxious_agent_code: "02.01.001" } },
        },
      },
    ],
    ...overrides,
  };
}

function input(overrides: Partial<PcmsoReadinessInput> = {}): PcmsoReadinessInput {
  return {
    companyId: COMPANY,
    company: {
      razaoSocial: "Empresa Fictícia Ltda",
      cnpj: "11222333000181",
      cnae: "4120-4",
      mainActivity: "Construção de edifícios",
      riskGrade: 3,
    },
    activeEmployees: 12,
    coordinator: { medicoName: "Dra. Fictícia", rqe: "6789", rqeExceptionReason: null },
    proposal: buildExamProposal([source()]),
    usableRisks: [{ description: "Ruído fictício", possibleInjuries: "Perda auditiva" }],
    usableRiskIds: ["r1"],
    activePhysicians: 2,
    examPlan: {
      approved: { version: 1, sourceIds: ["s1"], riskIds: ["r1"] },
      draftVersion: null,
    },
    interpretationCriteriaMissing: [],
    analyticalReport: { version: 1, periodStart: "2025-11-01", periodEnd: "2026-10-31" },
    ...overrides,
  };
}

const codes = (r: ReturnType<typeof checkPcmsoReadiness>, severity: string) =>
  r.items.filter((i) => i.severity === severity).map((i) => i.code);

describe("checkPcmsoReadiness", () => {
  it("plano de exames: sem plano ou só rascunho bloqueia; aprovado sobre outra fonte bloqueia; nova versão avisa", () => {
    const none = checkPcmsoReadiness(
      input({ examPlan: { approved: null, draftVersion: null } }),
    );
    expect(codes(none, "blocking")).toEqual(["exam_plan"]);
    expect(none.items.find((i) => i.code === "exam_plan")?.href).toBe(
      `/companies/${COMPANY}/exam-plan`,
    );
    const draft = checkPcmsoReadiness(
      input({ examPlan: { approved: null, draftVersion: 2 } }),
    );
    expect(draft.items.find((i) => i.code === "exam_plan")?.message).toMatch(/versão 2/);
    const outdated = checkPcmsoReadiness(
      input({
        examPlan: { approved: { version: 1, sourceIds: ["antiga"] }, draftVersion: null },
      }),
    );
    expect(codes(outdated, "blocking")).toEqual(["exam_plan_outdated"]);
    const newer = checkPcmsoReadiness(
      input({
        examPlan: {
          approved: { version: 1, sourceIds: ["s1"], riskIds: ["r1"] },
          draftVersion: 2,
        },
      }),
    );
    expect(codes(newer, "blocking")).toEqual([]);
    expect(codes(newer, "warning")).toEqual(["exam_plan_draft"]);
  });

  it("mesma fonte, outro conjunto de riscos validados: o plano aprovado fica desatualizado (bloqueia)", () => {
    // Calor validado na aprovação; Poeira validada depois, na MESMA fonte (mesmo id e versão).
    const changed = checkPcmsoReadiness(input({ usableRiskIds: ["r1", "r2"] }));
    expect(codes(changed, "blocking")).toEqual(["exam_plan_outdated"]);
    expect(changed.items.find((i) => i.code === "exam_plan_outdated")?.message).toMatch(
      /riscos validados mudaram desde o plano/,
    );
    // Risco rejeitado depois da aprovação também muda o conjunto.
    expect(codes(checkPcmsoReadiness(input({ usableRiskIds: [] })), "blocking")).toEqual([
      "exam_plan_outdated",
    ]);
    // Ordem e repetição não importam.
    const same = checkPcmsoReadiness(
      input({
        usableRiskIds: ["r2", "r1", "r1"],
        examPlan: {
          approved: { version: 1, sourceIds: ["s1"], riskIds: ["r1", "r2"] },
          draftVersion: null,
        },
      }),
    );
    expect(codes(same, "blocking")).toEqual([]);
  });

  it("plano legado (sem o conjunto de riscos): só as fontes são conferidas, com aviso", () => {
    const legacy = checkPcmsoReadiness(
      input({
        usableRiskIds: ["r1", "r2"],
        examPlan: { approved: { version: 1, sourceIds: ["s1"] }, draftVersion: null },
      }),
    );
    expect(codes(legacy, "blocking")).toEqual([]);
    expect(codes(legacy, "warning")).toEqual(["exam_plan_legacy_basis"]);
    // Fonte diferente continua bloqueando o legado.
    const otherSource = checkPcmsoReadiness(
      input({
        examPlan: { approved: { version: 1, sourceIds: ["antiga"] }, draftVersion: null },
      }),
    );
    expect(codes(otherSource, "blocking")).toEqual(["exam_plan_outdated"]);
    expect(codes(otherSource, "warning")).toEqual([]);
  });

  it("plano aprovado sem tipos/meses ou sem clínica: avisos do cronograma, sem bloquear", () => {
    const result = checkPcmsoReadiness(
      input({ examPlanSchedule: { missingTypes: 2, withoutClinic: 3 } }),
    );
    expect(codes(result, "blocking")).toEqual([]);
    expect(codes(result, "warning")).toEqual([
      "exam_plan_types_missing",
      "exam_plan_clinics_missing",
    ]);
    expect(
      result.items.find((i) => i.code === "exam_plan_types_missing")?.message,
    ).toMatch(/2 exame\(s\).*"a definir"/);
    expect(
      codes(
        checkPcmsoReadiness(
          input({ examPlanSchedule: { missingTypes: 0, withoutClinic: 0 } }),
        ),
        "warning",
      ),
    ).toEqual([]);
  });

  it("com todos os dados existentes, não há etapa inexistente e a conferência fica pronta (NOB-108)", () => {
    const result = checkPcmsoReadiness(input());
    expect(codes(result, "blocking")).toEqual([]);
    expect(codes(result, "warning")).toEqual([]);
    expect(codes(result, "not_available")).toEqual([]);
    expect(result.ready).toBe(true);
    expect(result.counts).toEqual({ blocking: 0, warning: 0, not_available: 0 });
  });

  it("campanhas de saúde (NOB-108): sem campanha no ciclo só avisa, com link; com campanha, nada", () => {
    const cycle = { cycleStart: "2026-11-01", cycleEnd: "2027-10-31" };
    const none = checkPcmsoReadiness(
      input({ healthCampaigns: { ...cycle, planned: 0 } }),
    );
    expect(codes(none, "warning")).toEqual(["health_campaigns"]);
    expect(codes(none, "blocking")).toEqual([]);
    expect(none.ready).toBe(true);
    const item = none.items.find((i) => i.code === "health_campaigns")!;
    expect(item.message).toContain("01/11/2026 a 31/10/2027");
    expect(item.message).toMatch(/sugestão/);
    expect(item.href).toBe(`/companies/${COMPANY}/health-campaigns`);
    expect(
      codes(
        checkPcmsoReadiness(input({ healthCampaigns: { ...cycle, planned: 2 } })),
        "warning",
      ),
    ).toEqual([]);
  });

  it("texto de Ações de saúde anterior às campanhas (NOB-108): aviso que não bloqueia, com link", () => {
    const result = checkPcmsoReadiness(input({ healthActionsTextOutdated: true }));
    expect(codes(result, "warning")).toEqual(["health_actions_text_outdated"]);
    expect(result.ready).toBe(true);
    const item = result.items.find((i) => i.code === "health_actions_text_outdated")!;
    expect(item.message).toMatch(
      /O texto do bloco Ações de saúde foi editado antes da seção de campanhas — revise/,
    );
    expect(item.href).toBe(`/companies/${COMPANY}/pcmso-text`);
    expect(codes(checkPcmsoReadiness(input()), "warning")).toEqual([]);
  });

  it("relatório analítico (NOB-154): sem relatório arquivado avisa, com link; com relatório, nada", () => {
    const none = checkPcmsoReadiness(input({ analyticalReport: null }));
    expect(codes(none, "warning")).toEqual(["analytical_report"]);
    const item = none.items.find((i) => i.code === "analytical_report")!;
    expect(item.reference).toBe("NR-7 7.5.4 e; 7.6.2");
    expect(item.href).toBe(`/companies/${COMPANY}/analytical-report`);
    expect(codes(none, "blocking")).toEqual([]);
    expect(codes(none, "not_available")).not.toContain("analytical_report");
  });

  it("critérios de interpretação (NOB-153): avisa os exames do plano sem critério do coordenador", () => {
    const missing = checkPcmsoReadiness(
      input({
        interpretationCriteriaMissing: [
          { procedureCode: "0281", description: "Audiometria tonal ocupacional" },
        ],
      }),
    );
    expect(codes(missing, "warning")).toEqual(["interpretation_criteria"]);
    const item = missing.items.find((i) => i.code === "interpretation_criteria")!;
    expect(item.message).toMatch(/1 exame\(s\).*0281 Audiometria/);
    expect(item.reference).toBe("NR-7 7.5.4 c");
    expect(item.href).toBe(`/companies/${COMPANY}/interpretation-criteria`);
    expect(codes(missing, "blocking")).toEqual([]);
    // Sem plano aprovado, o bloqueio do plano já explica; nada sobre critérios.
    const noPlan = checkPcmsoReadiness(
      input({
        examPlan: { approved: null, draftVersion: null },
        interpretationCriteriaMissing: null,
      }),
    );
    expect(noPlan.items.map((i) => i.code)).not.toContain("interpretation_criteria");
  });

  it("dados da empresa ausentes bloqueiam (MED-08)", () => {
    const result = checkPcmsoReadiness(
      input({
        company: {
          razaoSocial: " ",
          cnpj: null,
          cnae: "",
          mainActivity: null,
          riskGrade: null,
        },
      }),
    );
    expect(codes(result, "blocking")).toEqual([
      "company_identity",
      "company_cnae",
      "company_activity",
      "company_risk_grade",
    ]);
    expect(result.items.find((i) => i.code === "company_cnae")?.href).toBe(
      `/companies/${COMPANY}/edit`,
    );
  });

  it("sem funcionário ativo só avisa", () => {
    expect(codes(checkPcmsoReadiness(input({ activeEmployees: 0 })), "warning")).toEqual([
      "employees",
    ]);
  });

  it("sem coordenador bloqueia (NR-7 7.4.1 c); sem RQE avisa com a justificativa 7.5.2", () => {
    const none = checkPcmsoReadiness(input({ coordinator: null }));
    expect(none.items.find((i) => i.code === "coordinator")).toMatchObject({
      severity: "blocking",
      reference: "NR-7 7.4.1 c",
    });
    const noRqe = checkPcmsoReadiness(
      input({
        coordinator: {
          medicoName: "Dr. Ficcional",
          rqe: null,
          rqeExceptionReason: "Sem médico do trabalho na localidade",
        },
      }),
    );
    const item = noRqe.items.find((i) => i.code === "coordinator_rqe");
    expect(item?.severity).toBe("warning");
    expect(item?.message).toMatch(/Sem médico do trabalho na localidade/);
  });

  it("sobreposição de designações vigentes bloqueia sem escolher uma (NOB-109)", () => {
    const overlap = checkPcmsoReadiness(
      input({ coordinator: null, coordinatorOverlap: true }),
    );
    expect(codes(overlap, "blocking")).toEqual(["coordinator_overlap"]);
    expect(overlap.items.find((i) => i.code === "coordinator_overlap")).toMatchObject({
      reference: "NR-7 7.4.1 c",
      href: `/companies/${COMPANY}/pcmso-coordinator`,
    });
    const single = checkPcmsoReadiness(input({ coordinatorOverlap: false }));
    expect(codes(single, "blocking")).toEqual([]);
  });

  it("sem fonte de riscos bloqueia; fonte sem risco validado também, sem presumir ausência", () => {
    const noSource = checkPcmsoReadiness(
      input({ proposal: buildExamProposal([]), usableRisks: [] }),
    );
    expect(codes(noSource, "blocking")).toEqual(["risk_source"]);
    const pendingOnly = source({
      risks: [{ ...source().risks[0], status: "pending" }],
    });
    const notValidated = checkPcmsoReadiness(
      input({ proposal: buildExamProposal([pendingOnly]), usableRisks: [] }),
    );
    expect(codes(notValidated, "blocking")).toEqual(["validated_risks"]);
    expect(codes(notValidated, "warning")).toEqual(["pending_risks"]);
    expect(notValidated.items.find((i) => i.code === "validated_risks")?.message).toMatch(
      /não comprova ausência de riscos/,
    );
  });

  it("fonte que mudou depois da validação bloqueia (7.5.5)", () => {
    const changed = checkPcmsoReadiness(
      input({
        proposal: buildExamProposal([source({ freshness: "changed" })]),
        usableRisks: [],
      }),
    );
    expect(codes(changed, "blocking")).toEqual(["validated_risks", "outdated_source"]);
  });

  it("risco validado sem possível agravo e risco sem regra geram aviso", () => {
    const external = source({
      kind: "external",
      freshness: "external_reference",
      risks: [
        {
          id: "e1",
          status: "validated",
          content: {
            agentType: "biological",
            description: "Agente fictício",
            exposureGroup: "Lab",
          },
        },
      ],
    });
    const result = checkPcmsoReadiness(
      input({
        proposal: buildExamProposal([external]),
        usableRisks: [{ description: "Agente fictício", possibleInjuries: null }],
      }),
    );
    expect(codes(result, "warning")).toEqual(["possible_injuries", "risks_without_rule"]);
  });

  it("sem médico ativo bloqueia", () => {
    expect(
      codes(checkPcmsoReadiness(input({ activePhysicians: 0 })), "blocking"),
    ).toEqual(["examiners"]);
  });

  it("texto-base no padrão e relatório não finalizado só avisam (NOB-109)", () => {
    const r = checkPcmsoReadiness(
      input({
        analyticalReportCited: null,
        textBlocksOnDefault: [
          {
            key: "methodology",
            title: "Metodologia e base de riscos do PGR",
            reason: "not_reviewed",
          },
          {
            key: "first_aid",
            title: "Primeiros socorros e encaminhamentos",
            reason: "not_reviewed",
          },
        ],
      }),
    );
    expect(codes(r, "blocking")).toEqual([]);
    expect(codes(r, "warning")).toEqual([
      "analytical_report_not_finalized",
      "pcmso_text_defaults",
    ]);
    const texts = r.items.find((i) => i.code === "pcmso_text_defaults")!;
    expect(texts.message).toMatch(/2 texto\(s\).*Metodologia.*Primeiros socorros/);
    expect(texts.message).not.toMatch(/adoção/);
    expect(texts.href).toBe(`/companies/${COMPANY}/pcmso-text`);
    expect(texts.reference).not.toMatch(/7\.4\.1/);
    // Ausentes (não conferidos), revisados ou relatório finalizado: sem aviso.
    const clean = checkPcmsoReadiness(
      input({ analyticalReportCited: { version: 1 }, textBlocksOnDefault: [] }),
    );
    expect(codes(clean, "warning")).toEqual([]);
    expect(codes(checkPcmsoReadiness(input()), "warning")).toEqual([]);
    // Sem relatório algum, o aviso é o de sempre (não o de finalização).
    expect(
      codes(
        checkPcmsoReadiness(
          input({ analyticalReport: null, analyticalReportCited: null }),
        ),
        "warning",
      ),
    ).toEqual(["analytical_report"]);
  });

  it("relatório mais novo não finalizado, com um mais antigo citado, só avisa (NOB-109)", () => {
    const report = { version: 3, periodStart: "2026-01-01", periodEnd: "2026-12-31" };
    const r = checkPcmsoReadiness(
      input({ analyticalReport: report, analyticalReportCited: { version: 2 } }),
    );
    expect(codes(r, "blocking")).toEqual([]);
    expect(codes(r, "warning")).toEqual(["analytical_report_newer_not_finalized"]);
    expect(
      r.items.find((i) => i.code === "analytical_report_newer_not_finalized"),
    ).toMatchObject({
      message: expect.stringMatching(/versão 3.*citando a versão 2/),
      href: `/companies/${COMPANY}/analytical-report`,
    });
    // O último arquivado é o citado: sem aviso.
    expect(
      codes(
        checkPcmsoReadiness(
          input({ analyticalReport: report, analyticalReportCited: { version: 3 } }),
        ),
        "warning",
      ),
    ).toEqual([]);
  });

  it("modelo atualizado desde a adoção volta a avisar (NOB-109)", () => {
    const r = checkPcmsoReadiness(
      input({
        textBlocksOnDefault: [
          {
            key: "first_aid",
            title: "Primeiros socorros e encaminhamentos",
            reason: "template_updated",
          },
        ],
      }),
    );
    expect(codes(r, "warning")).toEqual(["pcmso_text_defaults"]);
    const texts = r.items.find((i) => i.code === "pcmso_text_defaults")!;
    expect(texts.message).toMatch(/modelo atualizado desde a adoção.*Primeiros socorros/);
    expect(texts.message).not.toMatch(/sem revisão do médico/);
  });

  it("cronograma anual (F5b §8.1): sem ciclo ou em rascunho só avisa, com link; aprovado, nada", () => {
    const missing = checkPcmsoReadiness(
      input({ annualActionCycle: { startMonth: "2027-03-01", status: null } }),
    );
    expect(codes(missing, "warning")).toContain("annual_schedule_missing");
    expect(missing.ready).toBe(true);
    const item = missing.items.find((i) => i.code === "annual_schedule_missing")!;
    expect(item.message).toMatch(
      /começando em 03\/2027.*programação derivada.*Não impede a prévia/,
    );
    expect(item.href).toBe(`/companies/${COMPANY}/pcmso-action-schedule`);
    const draft = checkPcmsoReadiness(
      input({ annualActionCycle: { startMonth: "2027-03-01", status: "draft" } }),
    );
    expect(codes(draft, "warning")).toContain("annual_schedule_not_baselined");
    expect(draft.ready).toBe(true);
    expect(codes(draft, "blocking")).toEqual([]);
    for (const status of ["baselined", "closed"] as const)
      expect(
        checkPcmsoReadiness(
          input({ annualActionCycle: { startMonth: "2027-03-01", status } }),
        )
          .items.map((i) => i.code)
          .filter((c) => c.startsWith("annual_schedule")),
      ).toEqual([]);
    // Não conferido: nenhum aviso.
    expect(
      checkPcmsoReadiness(input()).items.some((i) =>
        i.code.startsWith("annual_schedule"),
      ),
    ).toBe(false);
  });

  it("todo item traz referência", () => {
    for (const item of checkPcmsoReadiness(input({ coordinator: null })).items)
      expect(item.reference).toMatch(/NR-7|MED-|SEG-/);
  });
});
