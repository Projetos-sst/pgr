/**
 * NOB-110: ASO pendente por complementar previsto (questionário 2026, P3) exigido por tipo de exame
 * e periodicidade do plano, aproveitamento da NR-7 7.5.17 só com aceite do médico responsável
 * (mesma empresa, MED-07), dispensa só por exceção da NR-7 do coordenador, resultado pendente,
 * interpretação normal/alterado, exame clínico remoto/sem modalidade e conteúdo v4. Dados
 * fictícios.
 */
import {
  ASO_CONTENT_SCHEMA_VERSION,
  asoClinicalPrerequisiteBlocks,
  asoClinicalPrerequisiteMessage,
  alteredComplementary,
  pendingComplementaryForExternalAso,
  asoReadiness,
  COMPLEMENTARY_REUSE_WINDOWS,
  composeAso,
  examProcedureInputSchema,
  groupAsoRisks,
  NORMATIVE_EXCEPTIONS,
  normativeExceptionProblem,
  plannedComplementaryStatus,
  plannedProceduresForEmployee,
  procedureResultStatusInputSchema,
  procedureReuseInputSchema,
  procedureWaiverInputSchema,
  procedureWaiverRevokeSchema,
  REUSE_CANDIDATE_LABEL,
  reuseCandidateProblem,
  waiverIsEffective,
  type AsoActiveReuse,
  type AsoActiveWaiver,
  type AsoFacts,
  type PlannedProcedure,
  type PriorProcedure,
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
    plannedProcedures: [audiometryItem()],
    riskAbsence: null,
    ...overrides,
  };
}

/** Item do plano como o da NOB-109: tipos de exame e periodicidade do periódico. */
function audiometryItem(over: Partial<PlannedProcedure> = {}): PlannedProcedure {
  return {
    procedureCode: "0281",
    otherDescription: null,
    examTypes: ["admissional", "periodic", "dismissal"],
    periodicityMonths: 12,
    ...over,
  };
}

const blocking = (f: AsoFacts) =>
  asoReadiness(f)
    .filter((i) => i.severity === "blocking")
    .map((i) => i.code);

const admissional = (over: Partial<AsoFacts> = {}) =>
  facts({ exam: { ...facts().exam, examType: "admissional" }, ...over });

const dismissal = (over: Partial<AsoFacts> = {}) =>
  facts({ exam: { ...facts().exam, examType: "dismissal" }, ...over });

const prior = (over: Partial<PriorProcedure> = {}): PriorProcedure => ({
  id: "p-anterior",
  procedureCode: "0281",
  otherDescription: null,
  performedAt: "2026-10-01",
  resultStatus: "available",
  companyId: "c1",
  healthExamId: "e-anterior",
  examPerformedAt: "2026-10-01",
  ...over,
});

const reuse = (over: Partial<AsoActiveReuse> = {}): AsoActiveReuse => ({
  id: "r1",
  procedureCode: "0281",
  otherDescription: null,
  sourceProcedureId: "p-anterior",
  authorMedicoId: "m-coord",
  recordedAt: "2026-10-20T12:00:00.000Z",
  ...over,
});

const waiver = (over: Partial<AsoActiveWaiver> = {}): AsoActiveWaiver => ({
  id: "w1",
  procedureCode: "0281",
  otherDescription: null,
  reasonCategory: "normative_exception",
  normativeRef: "nr7_anexo2_4_1_1_audiometria",
  authorBasis: "coordinator",
  recordedAt: "2026-10-20T12:00:00.000Z",
  ...over,
});

describe("complementar previsto (NOB-110, P3)", () => {
  it("não realizado: bloqueia com o item exato, onde corrigir e quem pode dispensar", () => {
    const items = asoReadiness(facts());
    const item = items.find((i) => i.code === "planned_not_done_0281");
    expect(item).toMatchObject({ severity: "blocking", item: "d" });
    expect(item?.message).toMatch(/0281 Audiometria tonal ocupacional/);
    expect(item?.message).toMatch(/para o exame Periódico/);
    expect(item?.message).toMatch(/Exames realizados/);
    expect(item?.message).toMatch(
      /Dispensa só por exceção prevista na NR-7, registrada pelo médico responsável pelo PCMSO/,
    );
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
});

describe("exigência por tipo de exame (NR-7 7.5.4; plano C2)", () => {
  it("item do plano não exigido em outro tipo de exame: nem aparece, nem bloqueia", () => {
    const f = facts({
      exam: { ...facts().exam, examType: "change_of_function" },
      plannedProcedures: [audiometryItem({ examTypes: ["admissional", "dismissal"] })],
    });
    expect(plannedComplementaryStatus(f)).toEqual([]);
    expect(blocking(f)).toEqual([]);
    // O mesmo item no admissional é exigido.
    expect(
      blocking(
        admissional({
          plannedProcedures: [
            audiometryItem({ examTypes: ["admissional", "dismissal"] }),
          ],
        }),
      ),
    ).toEqual(["planned_not_done_0281"]);
  });

  it("item legado sem tipos: exigido em todo exame, com aviso ao coordenador", () => {
    const f = facts({
      exam: { ...facts().exam, examType: "return_to_work" },
      plannedProcedures: [{ procedureCode: "0281", otherDescription: null }],
    });
    expect(blocking(f)).toEqual(["planned_not_done_0281"]);
    const warning = asoReadiness(f).find(
      (i) => i.code === "plan_item_types_undefined_0281",
    );
    expect(warning).toMatchObject({ severity: "warning" });
    expect(warning?.message).toMatch(/médico responsável pelo PCMSO definir os tipos/);
    expect(plannedComplementaryStatus(f)?.[0].typesUndefined).toBe(true);
  });

  it("item legado sem tipos + item tipado do mesmo procedimento: continua sempre exigido", () => {
    // O item tipado tem periódico de 12 meses e a audiometria anterior está dentro do intervalo,
    // mas o item legado (sem tipos) cobre o mesmo procedimento: não vira "em dia".
    const f = facts({
      priorProcedures: [prior({ performedAt: "2026-08-25" })],
      plannedProcedures: [
        audiometryItem(),
        { procedureCode: "0281", otherDescription: null },
      ],
    });
    expect(blocking(f)).toEqual(["planned_not_done_0281"]);
    expect(plannedComplementaryStatus(f)?.[0]).toMatchObject({
      state: "missing",
      typesUndefined: true,
    });
  });

  it("dois itens do mesmo procedimento (grupo e função): basta um exigir", () => {
    const f = facts({
      exam: { ...facts().exam, examType: "change_of_function" },
      plannedProcedures: [
        audiometryItem({ examTypes: ["admissional"] }),
        audiometryItem({ examTypes: ["change_of_function"] }),
      ],
    });
    expect(blocking(f)).toEqual(["planned_not_done_0281"]);
  });
});

describe("periódico em dia pela periodicidade do plano (NR-7 7.5.8)", () => {
  it("resultado disponível anterior, mesma empresa, dentro do intervalo: em dia, sem bloqueio", () => {
    const f = facts({ priorProcedures: [prior({ performedAt: "2026-08-25" })] });
    expect(blocking(f)).toEqual([]);
    expect(plannedComplementaryStatus(f)?.[0]).toMatchObject({
      state: "up_to_date",
      performedAt: "2026-08-25",
      periodicity: { months: 12, nextDueOn: "2027-08-25" },
    });
    const warning = asoReadiness(f).find((i) => i.code === "planned_up_to_date_0281");
    expect(warning?.message).toMatch(/em dia \(realizado em 25\/08\/2026\)/);
    expect(warning?.message).toMatch(/próximo em 25\/08\/2027/);
    // Em dia não entra no item d do ASO (não foi feito neste exame nem aproveitado).
    expect(composeAso(f).procedures.complementary).toEqual([]);
  });

  it("fora do intervalo, de outra empresa, com resultado pendente ou fora do periódico: não está em dia", () => {
    const blocked = ["planned_not_done_0281"];
    // 2025-10-20 + 12 meses = 2026-10-20: vence no dia do exame.
    expect(
      blocking(facts({ priorProcedures: [prior({ performedAt: "2025-10-20" })] })),
    ).toEqual(blocked);
    expect(blocking(facts({ priorProcedures: [prior({ companyId: "c2" })] }))).toEqual(
      blocked,
    );
    expect(
      blocking(facts({ priorProcedures: [prior({ resultStatus: "pending" })] })),
    ).toEqual(blocked);
    expect(blocking(dismissal({ priorProcedures: [prior()] }))).toEqual(blocked);
    // Periodicidade menor no plano vale (6 meses).
    expect(
      blocking(
        facts({
          plannedProcedures: [audiometryItem({ periodicityMonths: 6 })],
          priorProcedures: [prior({ performedAt: "2026-04-01" })],
        }),
      ),
    ).toEqual(blocked);
  });
});

describe("aproveitamento no admissional (NR-7 7.5.17): só com aceite do médico responsável", () => {
  it("janela de 90 dias da NR-7 7.5.17", () => {
    expect(COMPLEMENTARY_REUSE_WINDOWS.admissional).toEqual({
      days: 90,
      source: "NR-7 7.5.17",
    });
  });

  it("não é automático: candidato continua bloqueando, com o rótulo de aceite", () => {
    const f = admissional({ priorProcedures: [prior({ performedAt: "2026-07-22" })] });
    expect(blocking(f)).toEqual(["planned_not_done_0281"]);
    const [status] = plannedComplementaryStatus(f)!;
    expect(status.state).toBe("missing");
    expect(status.reuseCandidates).toEqual([
      {
        sourceProcedureId: "p-anterior",
        healthExamId: "e-anterior",
        performedAt: "2026-07-22",
      },
    ]);
    const message = asoReadiness(f).find(
      (i) => i.code === "planned_not_done_0281",
    )!.message;
    expect(message).toContain(REUSE_CANDIDATE_LABEL);
    expect(message).toMatch(/NR-7 7\.5\.17/);
    expect(message).toMatch(/MED-07 \(decisão do produto\)/);
    expect(composeAso(f).procedures.complementary).toEqual([]);
  });

  it("aceito pelo médico responsável: aproveitado, aviso e linha no item d com a data de origem", () => {
    const f = admissional({
      priorProcedures: [prior({ performedAt: "2026-07-22" })],
      reuses: [reuse()],
    });
    expect(blocking(f)).toEqual([]);
    expect(plannedComplementaryStatus(f)?.[0]).toMatchObject({
      state: "reused",
      performedAt: "2026-07-22",
      reuse: { id: "r1" },
      reuseCandidates: [],
    });
    const warning = asoReadiness(f).find((i) => i.code === "planned_reused_0281");
    expect(warning?.message).toMatch(/com aceite do médico responsável pelo PCMSO/);
    expect(composeAso(f).procedures.complementary).toEqual([
      expect.objectContaining({
        procedureCode: "0281",
        performedAt: "2026-07-22",
        origin: "previous_exam",
      }),
    ]);
  });

  it("sem candidato fora da janela, de outra empresa (MED-07), sem origem ou fora do admissional", () => {
    const candidates = (f: AsoFacts) => plannedComplementaryStatus(f)![0].reuseCandidates;
    expect(
      candidates(
        admissional({ priorProcedures: [prior({ performedAt: "2026-07-21" })] }),
      ),
    ).toEqual([]);
    expect(
      candidates(admissional({ priorProcedures: [prior({ companyId: "c2" })] })),
    ).toEqual([]);
    expect(
      candidates(
        admissional({
          exam: { ...admissional().exam, companyId: null },
          priorProcedures: [prior()],
        }),
      ),
    ).toEqual([]);
    expect(
      candidates(admissional({ priorProcedures: [prior({ resultStatus: "pending" })] })),
    ).toEqual([]);
    // Aceite gravado não vale fora da regra (ex.: exame passou a ser de outra empresa).
    expect(
      blocking(
        admissional({
          priorProcedures: [prior({ companyId: "c2" })],
          reuses: [reuse()],
        }),
      ),
    ).toEqual(["planned_not_done_0281"]);
  });

  it("reuseCandidateProblem cita a fonte de cada recusa", () => {
    const exam = {
      examType: "admissional" as const,
      performedAt: "2026-10-20",
      companyId: "c1",
    };
    expect(reuseCandidateProblem(exam, prior())).toBeNull();
    expect(reuseCandidateProblem({ ...exam, examType: "periodic" }, prior())).toMatch(
      /só existe no admissional \(NR-7 7\.5\.17\)/,
    );
    expect(reuseCandidateProblem(exam, prior({ companyId: "c2" }))).toMatch(
      /MED-07 \(decisão do produto\)/,
    );
    expect(reuseCandidateProblem(exam, prior({ performedAt: "2026-07-21" }))).toMatch(
      /fora dos 90 dias anteriores ao exame \(NR-7 7\.5\.17\)/,
    );
    expect(reuseCandidateProblem(exam, prior({ resultStatus: "pending" }))).toMatch(
      /resultado pendente/,
    );
  });

  it("aproveitado com resultado pendente: a correção aponta o exame anterior (data), não esta página", () => {
    const f = admissional({
      priorProcedures: [
        prior({
          performedAt: "2026-09-28",
          resultStatus: "pending",
          examPerformedAt: "2026-09-30",
        }),
      ],
      reuses: [reuse()],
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
});

describe("dispensa só por exceção da NR-7, do médico responsável pelo PCMSO", () => {
  const anexo2 = (over: Partial<AsoFacts> = {}) =>
    dismissal({
      employee: { ...facts().employee, dismissalDate: "2026-10-15" },
      priorProcedures: [prior({ performedAt: "2026-07-01" })],
      ...over,
    });

  it("lista fechada: só a audiometria do Anexo II no demissional (7.5.15 pendente de mapeamento)", () => {
    // NR-7 7.5.15 (Quadro 1) fica de fora até existir o mapeamento curado Quadro 1 → Tabela 27:
    // sem ele, seria uma dispensa aberta de qualquer procedimento.
    expect(NORMATIVE_EXCEPTIONS.map((e) => [e.id, e.item])).toEqual([
      ["nr7_anexo2_4_1_1_audiometria", "NR-7 Anexo II, 4.1.1"],
    ]);
    const [anexo] = NORMATIVE_EXCEPTIONS;
    expect(anexo.examTypes).toEqual(["dismissal"]);
    expect(anexo.procedures).toEqual(["0281"]);
  });

  it("coordenador com exceção válida: dispensa com efeito e aviso citando a norma", () => {
    const f = anexo2({ waivers: [waiver()] });
    expect(blocking(f)).toEqual([]);
    const warning = asoReadiness(f).find((i) => i.code === "planned_waived_0281");
    expect(warning?.message).toMatch(/médico responsável pelo PCMSO/);
    expect(warning?.message).toMatch(/NR-7 Anexo II, 4\.1\.1/);
    expect(warning?.reference).toBe("NR-7 Anexo II, 4.1.1");
  });

  it("dispensa do examinador, legada (“não exigido nesta ocasião”) ou sem referência: sem efeito", () => {
    const blocked = ["planned_not_done_0281"];
    expect(blocking(anexo2({ waivers: [waiver({ authorBasis: "examiner" })] }))).toEqual(
      blocked,
    );
    expect(
      blocking(
        anexo2({
          waivers: [
            waiver({ reasonCategory: "not_required_on_occasion", normativeRef: null }),
          ],
        }),
      ),
    ).toEqual(blocked);
    expect(blocking(anexo2({ waivers: [waiver({ normativeRef: null })] }))).toEqual(
      blocked,
    );
  });

  it("a referência precisa valer: tipo de exame, procedimento, excluídos e prazo do Anexo II", () => {
    const ctx = {
      examType: "dismissal" as const,
      examPerformedAt: "2026-10-20",
      procedureCode: "0281",
      otherDescription: null,
      dismissalDate: "2026-10-15",
      priorProcedures: [prior({ performedAt: "2026-07-01" })],
      companyId: "c1",
    };
    expect(normativeExceptionProblem("nr7_anexo2_4_1_1_audiometria", ctx)).toBeNull();
    expect(normativeExceptionProblem("inventada", ctx)).toMatch(/lista fechada/);
    expect(
      normativeExceptionProblem("nr7_anexo2_4_1_1_audiometria", {
        ...ctx,
        examType: "periodic",
      }),
    ).toMatch(/não se aplica ao exame Periódico/);
    expect(
      normativeExceptionProblem("nr7_anexo2_4_1_1_audiometria", {
        ...ctx,
        procedureCode: "1448",
      }),
    ).toMatch(/não se aplica ao procedimento 1448/);
    // 7.5.15 (Quadro 1) saiu da lista fechada: qualquer uso é recusado.
    expect(normativeExceptionProblem("nr7_7_5_15_quadro1", ctx)).toMatch(/lista fechada/);
    expect(
      normativeExceptionProblem("nr7_7_5_15_quadro1", { ...ctx, procedureCode: "1448" }),
    ).toMatch(/lista fechada/);
    // 120 dias antes do desligamento (2026-10-15): 2026-06-17 é o limite.
    expect(
      normativeExceptionProblem("nr7_anexo2_4_1_1_audiometria", {
        ...ctx,
        priorProcedures: [prior({ performedAt: "2026-06-16" })],
      }),
    ).toMatch(/120 dias antes de 15\/10\/2026/);
    expect(
      normativeExceptionProblem("nr7_anexo2_4_1_1_audiometria", {
        ...ctx,
        priorProcedures: [prior({ performedAt: "2026-06-17" })],
      }),
    ).toBeNull();
    expect(
      normativeExceptionProblem("nr7_anexo2_4_1_1_audiometria", {
        ...ctx,
        priorProcedures: [prior({ performedAt: "2026-07-01", companyId: "c2" })],
      }),
    ).not.toBeNull();
    expect(waiverIsEffective(waiver({ normativeRef: "nr7_7_5_15_quadro1" }), ctx)).toBe(
      false,
    );
  });

  it("resultado pendente vence a dispensa: continua bloqueando", () => {
    const f = anexo2({
      waivers: [waiver()],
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
  });

  it("dispensa de outro procedimento não vale; revogada não vem na lista de vigentes", () => {
    expect(blocking(anexo2({ waivers: [waiver({ procedureCode: "1448" })] }))).toEqual([
      "planned_not_done_0281",
    ]);
    expect(blocking(anexo2({ waivers: [] }))).toEqual(["planned_not_done_0281"]);
  });
});

describe("interpretação do resultado (normal/alterado; NOB-163, P4)", () => {
  it("só com resultado disponível; pendente não tem interpretação", () => {
    expect(
      procedureResultStatusInputSchema.safeParse({ resultInterpretation: "altered" })
        .success,
    ).toBe(true);
    expect(
      procedureResultStatusInputSchema.safeParse({ resultInterpretation: null }).success,
    ).toBe(true);
    expect(procedureResultStatusInputSchema.safeParse({}).success).toBe(false);
    expect(
      procedureResultStatusInputSchema.safeParse({
        resultStatus: "pending",
        resultInterpretation: "normal",
      }).success,
    ).toBe(false);
    expect(
      examProcedureInputSchema.safeParse({
        code: "0281",
        performedAt: "2026-10-18",
        resultStatus: "pending",
        resultInterpretation: "altered",
      }).success,
    ).toBe(false);
    expect(
      examProcedureInputSchema.parse({
        code: "0281",
        performedAt: "2026-10-18",
        resultInterpretation: "",
      }).resultInterpretation,
    ).toBeNull();
  });

  it("alterado neste exame ou no complementar aproveitado; nunca no conteúdo do ASO", () => {
    const f = admissional({
      procedures: [
        {
          procedureCode: "1448",
          otherDescription: null,
          performedAt: "2026-10-18",
          resultInterpretation: "altered",
        },
      ],
      priorProcedures: [prior({ resultInterpretation: "altered" })],
      reuses: [reuse()],
    });
    expect(alteredComplementary(f).map((p) => p.procedureCode)).toEqual(["1448", "0281"]);
    expect(
      alteredComplementary({ ...f, reuses: [] }).map((p) => p.procedureCode),
    ).toEqual(["1448"]);
    expect(JSON.stringify(composeAso(f))).not.toMatch(/altered|alterad|interpreta/i);
  });

  it("ASO externo: qualquer resultado pendente (previsto ou não, ou no aproveitado) entra nas pendências", () => {
    const f = admissional({
      procedures: [
        {
          procedureCode: "1448",
          otherDescription: null,
          performedAt: "2026-10-18",
          resultStatus: "pending",
        },
      ],
      priorProcedures: [prior({ resultStatus: "pending" })],
      reuses: [reuse()],
    });
    const list = pendingComplementaryForExternalAso(f, plannedComplementaryStatus(f));
    expect(list.map((p) => [p.procedureCode, p.state])).toEqual([
      ["0281", "result_pending"],
      ["1448", "result_pending"],
    ]);
    expect(
      pendingComplementaryForExternalAso(
        admissional({ plannedProcedures: [] }),
        plannedComplementaryStatus(admissional({ plannedProcedures: [] })),
      ),
    ).toEqual([]);
  });

  it("sem interpretação (nula) com resultado disponível exige revisão; só “normal” dispensa", () => {
    const row = (over: Record<string, unknown>) => ({
      procedureCode: "1448",
      otherDescription: null,
      performedAt: "2026-10-18",
      ...over,
    });
    expect(
      alteredComplementary(
        admissional({ procedures: [row({ resultInterpretation: null })] }),
      ),
    ).toEqual([
      expect.objectContaining({ procedureCode: "1448", reason: "not_informed" }),
    ]);
    expect(alteredComplementary(admissional({ procedures: [row({})] }))).toHaveLength(1);
    expect(
      alteredComplementary(
        admissional({ procedures: [row({ resultInterpretation: "normal" })] }),
      ),
    ).toEqual([]);
    // Resultado pendente não entra aqui (é bloqueio de complementar previsto, não revisão).
    expect(
      alteredComplementary(
        admissional({ procedures: [row({ resultStatus: "pending" })] }),
      ),
    ).toEqual([]);
    // Aproveitado com aceite e sem interpretação também exige revisão.
    expect(
      alteredComplementary(
        admissional({
          priorProcedures: [prior({ resultInterpretation: null })],
          reuses: [reuse()],
        }),
      ),
    ).toEqual([
      expect.objectContaining({ procedureCode: "0281", reason: "not_informed" }),
    ]);
  });
});

describe("pré-requisitos clínicos", () => {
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

  it("dispensa exige exceção da NR-7 da lista fechada e justificativa de 15+ caracteres", () => {
    const ok = {
      code: "0281",
      reasonCategory: "normative_exception",
      normativeRef: "nr7_anexo2_4_1_1_audiometria",
      justification: "Audiometria de 01/07/2026 dentro de 120 dias do desligamento.",
    };
    expect(procedureWaiverInputSchema.safeParse(ok).success).toBe(true);
    expect(
      procedureWaiverInputSchema.safeParse({
        ...ok,
        reasonCategory: "not_required_on_occasion",
      }).success,
    ).toBe(false);
    expect(
      procedureWaiverInputSchema.safeParse({ ...ok, normativeRef: undefined }).success,
    ).toBe(false);
    expect(
      procedureWaiverInputSchema.safeParse({ ...ok, normativeRef: "nr7_inventada" })
        .success,
    ).toBe(false);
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

  it("aceite de aproveitamento: complementar anterior (uuid) e justificativa de 15+ caracteres", () => {
    const ok = {
      sourceProcedureId: "11111111-1111-4111-8111-111111111111",
      justification: "Audiometria recente, mesma exposição.",
    };
    expect(procedureReuseInputSchema.safeParse(ok).success).toBe(true);
    expect(
      procedureReuseInputSchema.safeParse({ ...ok, sourceProcedureId: "x" }).success,
    ).toBe(false);
    expect(
      procedureReuseInputSchema.safeParse({ ...ok, justification: "curta" }).success,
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
    expect(ASO_CONTENT_SCHEMA_VERSION).toBe(5);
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
    ).toEqual([
      {
        procedureCode: "0281",
        otherDescription: null,
        examTypes: null,
        periodicityMonths: null,
      },
    ]);
  });
});

/**
 * NOB-110 (auditoria C-02, decisão de produto: "o ASO fica pendente até o exame ser realizado"):
 * qualquer complementar registrado ou aproveitado com resultado pendente bloqueia, previsto ou não,
 * com ou sem plano aprovado. Antes (6a9fffa6) o complementar fora do plano com resultado pendente
 * não bloqueava e entrava no item d como realizado: as asserções abaixo falhariam ali.
 */
describe("C-02: resultado pendente registrado deixa o ASO pendente", () => {
  const hemogram = (over: Record<string, unknown> = {}) => ({
    procedureCode: "0693",
    otherDescription: null,
    performedAt: "2026-10-18",
    resultStatus: "pending" as const,
    resultInterpretation: null,
    ...over,
  });

  it("fora do plano aprovado: bloqueia como pré-requisito clínico", () => {
    const f = facts({
      procedures: [
        {
          procedureCode: "0281",
          otherDescription: null,
          performedAt: "2026-10-18",
          resultStatus: "available",
          resultInterpretation: "normal",
        },
        hemogram(),
      ],
    });
    expect(blocking(f)).toEqual(["result_pending_0693"]);
    expect(asoClinicalPrerequisiteBlocks(asoReadiness(f)).map((i) => i.code)).toEqual([
      "result_pending_0693",
    ]);
    expect(asoClinicalPrerequisiteMessage(asoReadiness(f))).toMatch(/resultado pendente/);
  });

  it("sem plano aprovado: bloqueia também", () => {
    const f = facts({ plannedProcedures: null, procedures: [hemogram()] });
    const item = asoReadiness(f).find((i) => i.code === "result_pending_0693");
    expect(item).toMatchObject({ severity: "blocking" });
    expect(item?.message).toMatch(/sem plano de exames aprovado/);
  });

  it("previsto com resultado pendente: só o bloqueio do plano (sem duplicar)", () => {
    const f = facts({
      procedures: [
        {
          procedureCode: "0281",
          otherDescription: null,
          performedAt: "2026-10-18",
          resultStatus: "pending",
          resultInterpretation: null,
        },
      ],
    });
    expect(blocking(f)).toEqual(["planned_result_pending_0281"]);
  });

  it("aproveitado com aceite e resultado pendente fora do plano: bloqueia; sem aceite, não", () => {
    const pendingPrior = prior({
      id: "p-hemo",
      procedureCode: "0693",
      resultStatus: "pending",
    });
    const accepted = facts({
      plannedProcedures: null,
      priorProcedures: [pendingPrior],
      reuses: [reuse({ procedureCode: "0693", sourceProcedureId: "p-hemo" })],
    });
    expect(blocking(accepted)).toContain("result_pending_0693");
    expect(
      asoReadiness(accepted).find((i) => i.code === "result_pending_0693")?.message,
    ).toMatch(/exame anterior de 2026-10-01/);
    expect(
      blocking(facts({ plannedProcedures: null, priorProcedures: [pendingPrior] })),
    ).not.toContain("result_pending_0693");
  });

  it("item d nunca lista como realizado o complementar com resultado pendente", () => {
    const f = facts({
      plannedProcedures: null,
      procedures: [
        hemogram(),
        {
          procedureCode: "0281",
          otherDescription: null,
          performedAt: "2026-10-18",
          resultStatus: "available",
          resultInterpretation: "normal",
        },
      ],
    });
    expect(composeAso(f).procedures.complementary.map((c) => c.procedureCode)).toEqual([
      "0281",
    ]);
  });
});
