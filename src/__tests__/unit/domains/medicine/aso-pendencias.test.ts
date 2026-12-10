/**
 * NOB-110: ASO pendente por complementar previsto (questionário 2026, P3), aproveitamento da NR-7
 * 7.5.17 no admissional (mesma empresa), dispensa fundamentada, resultado pendente, exame clínico
 * remoto/sem modalidade e conteúdo v4 (logo, RQE, riscos agrupados). Dados fictícios.
 */
import {
  ASO_CONTENT_SCHEMA_VERSION,
  asoClinicalPrerequisiteBlocks,
  asoClinicalPrerequisiteMessage,
  asoReadiness,
  COMPLEMENTARY_REUSE_WINDOWS,
  composeAso,
  examProcedureInputSchema,
  groupAsoRisks,
  plannedComplementaryStatus,
  plannedProceduresForEmployee,
  procedureResultStatusInputSchema,
  procedureWaiverInputSchema,
  procedureWaiverRevokeSchema,
  type AsoActiveWaiver,
  type AsoFacts,
} from "@/shared/domains/medicine/aso";
import { healthExamInputSchema } from "@/shared/domains/pgr/health-exams";

function facts(overrides: Partial<AsoFacts> = {}): AsoFacts {
  return {
    exam: {
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      companyId: "c1",
      clinicalExamModality: "in_person",
    },
    examinerConclusion: null,
    employee: {
      fullName: "Pessoa Fictícia",
      cpf: "00000000191",
      companyId: "c1",
      jobRole: "Soldador",
      gesId: "g1",
      gesName: "Produção",
    },
    company: { razaoSocial: "Empresa Fictícia", cnpj: "11222333000181" },
    examiner: {
      name: "Dr. Examinador",
      profession: "physician",
      registration: "CRM 1/MA",
      registrationUf: "MA",
      rqe: "123",
    },
    coordinator: { name: "Dra. Coordenadora", registration: "CRM 2/MA", rqe: "3" },
    risks: {
      validated: [{ description: "Ruído", agentType: "physical" }],
      pending: 0,
      usableSources: 1,
    },
    procedures: [],
    plannedProcedures: [{ procedureCode: "0281", otherDescription: null }],
    riskAbsence: null,
    ...overrides,
  };
}

const blocking = (f: AsoFacts) =>
  asoReadiness(f)
    .filter((i) => i.severity === "blocking")
    .map((i) => i.code);

const admissional = (over: Partial<AsoFacts> = {}) =>
  facts({ exam: { ...facts().exam, examType: "admissional" }, ...over });

const waiver = (over: Partial<AsoActiveWaiver> = {}): AsoActiveWaiver => ({
  id: "w1",
  procedureCode: "0281",
  otherDescription: null,
  reasonCategory: "not_required_on_occasion",
  authorBasis: "examiner",
  recordedAt: "2026-10-20T12:00:00.000Z",
  ...over,
});

describe("complementar previsto (NOB-110, P3)", () => {
  it("não realizado: bloqueia com o item exato e onde corrigir", () => {
    const items = asoReadiness(facts());
    const item = items.find((i) => i.code === "planned_not_done_0281");
    expect(item).toMatchObject({ severity: "blocking", item: "d" });
    expect(item?.message).toMatch(/0281 Audiometria tonal ocupacional/);
    expect(item?.message).toMatch(/Exames realizados/);
    expect(item?.message).toMatch(/dispensa fundamentada/);
  });

  it("realizado neste exame com resultado disponível: libera", () => {
    const f = facts({
      procedures: [
        { procedureCode: "0281", otherDescription: null, performedAt: "2026-10-18" },
      ],
    });
    expect(blocking(f)).toEqual([]);
    expect(plannedComplementaryStatus(f)?.[0]).toMatchObject({
      state: "performed",
      performedAt: "2026-10-18",
    });
  });

  it("resultado pendente: bloqueia até ficar disponível", () => {
    const f = facts({
      procedures: [
        {
          procedureCode: "0281",
          otherDescription: null,
          performedAt: "2026-10-18",
          resultStatus: "pending",
        },
      ],
    });
    expect(blocking(f)).toEqual(["planned_result_pending_0281"]);
    expect(asoClinicalPrerequisiteMessage(asoReadiness(f))).toMatch(/resultado pendente/);
  });

  it("admissional: aproveita complementar da mesma empresa nos 90 dias anteriores (NR-7 7.5.17)", () => {
    expect(COMPLEMENTARY_REUSE_WINDOWS.admissional).toEqual({
      days: 90,
      source: "NR-7 7.5.17",
    });
    const prior = (performedAt: string, companyId = "c1") => ({
      procedureCode: "0281",
      otherDescription: null,
      performedAt,
      resultStatus: "available" as const,
      companyId,
    });
    // 2026-10-20 menos 90 dias = 2026-07-22 (limite inclusivo).
    const inside = admissional({ priorProcedures: [prior("2026-07-22")] });
    expect(blocking(inside)).toEqual([]);
    expect(asoReadiness(inside).map((i) => i.code)).toContain("planned_reused_0281");
    const content = composeAso(inside);
    expect(content.procedures.complementary).toEqual([
      expect.objectContaining({
        procedureCode: "0281",
        performedAt: "2026-07-22",
        origin: "previous_exam",
      }),
    ]);
    // Fora da janela, de outra empresa (MED-07) ou em outra ocasião: não aproveita.
    expect(blocking(admissional({ priorProcedures: [prior("2026-07-21")] }))).toEqual([
      "planned_not_done_0281",
    ]);
    expect(
      blocking(admissional({ priorProcedures: [prior("2026-10-01", "c2")] })),
    ).toEqual(["planned_not_done_0281"]);
    expect(blocking(facts({ priorProcedures: [prior("2026-10-01")] }))).toEqual([
      "planned_not_done_0281",
    ]);
    // Exame sem origem comprovada não aproveita nada.
    expect(
      blocking(
        admissional({
          exam: { ...admissional().exam, companyId: null },
          priorProcedures: [prior("2026-10-01")],
        }),
      ),
    ).toContain("planned_not_done_0281");
  });

  it("aproveitado com resultado pendente: a correção aponta o exame anterior (data), não esta página", () => {
    const f = admissional({
      priorProcedures: [
        {
          procedureCode: "0281",
          otherDescription: null,
          performedAt: "2026-09-28",
          resultStatus: "pending",
          companyId: "c1",
          healthExamId: "e-anterior",
          examPerformedAt: "2026-09-30",
        },
      ],
    });
    expect(blocking(f)).toEqual(["planned_result_pending_0281"]);
    const item = asoReadiness(f).find((i) => i.code === "planned_result_pending_0281")!;
    expect(item.message).toMatch(/exame anterior de 2026-09-30/);
    expect(item.message).toMatch(/no ASO daquele exame \(de 2026-09-30\)/);
    expect(item.message).not.toMatch(/nesta página/);
    expect(plannedComplementaryStatus(f)?.[0]).toMatchObject({
      state: "result_pending",
      performedAt: "2026-09-28",
      pendingInPreviousExam: {
        healthExamId: "e-anterior",
        examPerformedAt: "2026-09-30",
      },
    });
    // Pendente neste exame continua apontando esta página.
    const here = facts({
      procedures: [
        {
          procedureCode: "0281",
          otherDescription: null,
          performedAt: "2026-10-18",
          resultStatus: "pending",
        },
      ],
    });
    expect(
      asoReadiness(here).find((i) => i.code === "planned_result_pending_0281")?.message,
    ).toMatch(/nesta página/);
    expect(plannedComplementaryStatus(here)?.[0].pendingInPreviousExam).toBeNull();
  });

  it("dispensa fundamentada vigente libera e aparece como aviso, sem a justificativa", () => {
    const f = facts({ waivers: [waiver()] });
    expect(blocking(f)).toEqual([]);
    const warning = asoReadiness(f).find((i) => i.code === "planned_waived_0281");
    expect(warning?.message).toMatch(/médico examinador/);
    expect(warning?.message).toMatch(/Não exigido nesta ocasião/);
    // Dispensa de outro procedimento não vale para este.
    expect(blocking(facts({ waivers: [waiver({ procedureCode: "0295" })] }))).toEqual([
      "planned_not_done_0281",
    ]);
    // Revogada = não vem na lista de vigentes: volta a bloquear.
    expect(blocking(facts({ waivers: [] }))).toEqual(["planned_not_done_0281"]);
  });

  it("só pendências clínicas impedem a confirmação do examinador", () => {
    const items = asoReadiness(
      facts({
        company: { razaoSocial: "Empresa", cnpj: null },
        exam: { ...facts().exam, clinicalExamModality: "remote" },
      }),
    );
    expect(asoClinicalPrerequisiteBlocks(items).map((i) => i.code)).toEqual([
      "clinical_exam_remote",
      "planned_not_done_0281",
    ]);
    expect(
      asoClinicalPrerequisiteMessage(
        asoReadiness(
          facts({
            procedures: [
              {
                procedureCode: "0281",
                otherDescription: null,
                performedAt: "2026-10-18",
              },
            ],
          }),
        ),
      ),
    ).toBeNull();
  });
});

describe("exame clínico presencial (NOB-110)", () => {
  it("remoto bloqueia citando a Res. CFM 2.323/2022; sem modalidade (legado) bloqueia pedindo a informação", () => {
    const done = {
      procedures: [
        { procedureCode: "0281", otherDescription: null, performedAt: "2026-10-18" },
      ],
    };
    const remote = asoReadiness(
      facts({ ...done, exam: { ...facts().exam, clinicalExamModality: "remote" } }),
    );
    expect(remote.find((i) => i.severity === "blocking")).toMatchObject({
      code: "clinical_exam_remote",
      reference: expect.stringMatching(/CFM Res\. 2\.323\/2022 art\. 6º I/),
    });
    const legacy = asoReadiness(
      facts({ ...done, exam: { ...facts().exam, clinicalExamModality: null } }),
    );
    const item = legacy.find((i) => i.severity === "blocking");
    expect(item?.code).toBe("clinical_exam_modality_missing");
    expect(item?.message).toMatch(/presencial ou remoto/);
  });

  it("modalidade obrigatória no cadastro do exame", () => {
    const base = {
      employeeId: "11111111-1111-4111-8111-111111111111",
      examType: "periodic",
      performedAt: "2026-01-10",
      aptitude: "fit",
    };
    const missing = healthExamInputSchema.safeParse(base);
    expect(missing.success).toBe(false);
    expect(
      missing.error?.issues.find((i) => i.path[0] === "clinicalExamModality")?.message,
    ).toMatch(/presencial ou remoto/);
    expect(
      healthExamInputSchema.safeParse({ ...base, clinicalExamModality: "remote" })
        .success,
    ).toBe(true);
    expect(
      healthExamInputSchema.safeParse({ ...base, clinicalExamModality: "video" }).success,
    ).toBe(false);
  });
});

describe("schemas de procedimento e dispensa", () => {
  it("situação do resultado: padrão disponível; só available/pending", () => {
    expect(
      examProcedureInputSchema.parse({ code: "0281", performedAt: "2026-10-18" })
        .resultStatus,
    ).toBe("available");
    expect(
      examProcedureInputSchema.safeParse({
        code: "0281",
        performedAt: "2026-10-18",
        resultStatus: "pending",
      }).success,
    ).toBe(true);
    expect(
      procedureResultStatusInputSchema.safeParse({ resultStatus: "x" }).success,
    ).toBe(false);
  });

  it("dispensa exige motivo e justificativa de 15+ caracteres", () => {
    const ok = {
      code: "0281",
      reasonCategory: "normative_exception",
      justification: "Exame dispensado pela NR-7 7.5.15 nesta ocasião.",
    };
    expect(procedureWaiverInputSchema.safeParse(ok).success).toBe(true);
    expect(
      procedureWaiverInputSchema.safeParse({ ...ok, justification: "curta" }).success,
    ).toBe(false);
    expect(
      procedureWaiverInputSchema.safeParse({ ...ok, reasonCategory: "administrativa" })
        .success,
    ).toBe(false);
    expect(procedureWaiverInputSchema.safeParse({ ...ok, code: "9999" }).success).toBe(
      false,
    );
    expect(
      procedureWaiverRevokeSchema.safeParse({ justification: "curta" }).success,
    ).toBe(false);
  });
});

describe("conteúdo v4", () => {
  it("logo, RQE do examinador, modalidade e riscos agrupados (psicossociais com ergonômicos)", () => {
    const content = composeAso(
      facts({
        company: {
          razaoSocial: "Empresa Fictícia",
          cnpj: "11222333000181",
          logo: { path: "org_a/logos/x.png" },
        },
        risks: {
          validated: [
            { description: "Ruído", agentType: "physical" },
            { description: "Postura", agentType: "ergonomic" },
            { description: "Pressão por metas", agentType: "psychosocial" },
            { description: "Benzeno", agentType: "chemical" },
          ],
          pending: 0,
          usableSources: 1,
        },
        procedures: [
          { procedureCode: "0281", otherDescription: null, performedAt: "2026-10-18" },
        ],
      }),
    );
    expect(content.schemaVersion).toBe(ASO_CONTENT_SCHEMA_VERSION);
    expect(ASO_CONTENT_SCHEMA_VERSION).toBe(4);
    // Só o caminho: os bytes do logo (storage) não entram no conteúdo nem no hash.
    expect(content.company.logo).toEqual({ path: "org_a/logos/x.png" });
    expect(content.examiner.rqe).toBe("123");
    expect(content.procedures.clinical).toMatchObject({
      modality: "in_person",
      modalityLabel: "Presencial",
    });
    expect(content.riskGroups.map((g) => g.label)).toEqual([
      "Físicos",
      "Químicos",
      "Ergonômicos e psicossociais",
    ]);
    expect(
      content.riskGroups.find((g) => g.key === "ergonomic_psychosocial")?.risks,
    ).toHaveLength(2);
    // `risks` continua plano, como nas versões anteriores.
    expect(content.risks).toHaveLength(4);
    // Nada de undefined (o hash do JSONB precisa ser o mesmo depois de gravado).
    expect(JSON.stringify(content)).toBe(
      JSON.stringify(JSON.parse(JSON.stringify(content))),
    );
    expect(JSON.stringify(content)).not.toMatch(/resultStatus|justification|cid/i);
  });

  it("sem logo cadastrado: null; tipo desconhecido vai para Outros", () => {
    expect(
      composeAso(facts({ procedures: [], plannedProcedures: null })).company.logo,
    ).toBeNull();
    expect(groupAsoRisks([{ description: "X", agentType: "novo" }])).toEqual([
      { key: "other", label: "Outros", risks: [{ description: "X", agentType: "novo" }] },
    ]);
  });
});

describe("exame clínico do plano não é complementar previsto (questionário do médico, P2)", () => {
  it("o item 0295 do plano não vira pendência de complementar no ASO", () => {
    const item = (procedureCode: string) => ({
      decision: "kept",
      exposureGroup: "Produção",
      jobRole: "",
      procedureCode,
      otherDescription: null,
    });
    expect(
      plannedProceduresForEmployee([item("0295"), item("0281")], {
        gesName: "Produção",
        jobRole: "Operador",
      }),
    ).toEqual([{ procedureCode: "0281", otherDescription: null }]);
  });
});
