/**
 * NOB-110 (NR-7 7.5.19.2; NR-35 35.4.4.1; NR-33 33.5.19.2; NR-7 Anexo V 5.1.1): catálogo fechado
 * das atividades específicas, atividades críticas do plano por GES/função, bloqueio da prévia e da
 * conclusão sem a aptidão exigida, seção "Aptidões específicas" no ASO (v5) com a prévia v4
 * renderizada byte a byte igual, desatualização do ASO assinado e fluxo B. Dados fictícios.
 */
import { createHash } from "node:crypto";

import {
  ASO_CONTENT_SCHEMA_VERSION,
  asoClinicalPrerequisiteMessage,
  asoReadiness,
  composeAso,
  type AsoFacts,
} from "@/shared/domains/medicine/aso";
import {
  buildAsoPdfHtml,
  type ArchivedAsoContent,
} from "@/shared/domains/medicine/aso-pdf-template";
import { asoStableFacts, signedAsoOutdated } from "@/shared/domains/medicine/aso-signed";
import {
  docSpecificAptitudesFromForm,
  externalAsoDivergences,
  externalAsoOutdated,
  externalAsoRefusalMessage,
  registrationDivergences,
  type ExternalAsoDocFacts,
  type ExternalAsoExamFacts,
} from "@/shared/domains/medicine/aso-external-conference";
import {
  asoSpecificAptitudeLines,
  criticalActivitiesForEmployee,
  criticalActivitiesUnresolved,
  criticalActivityInputSchema,
  criticalActivityWithdrawalSchema,
  pendingPreviousCriticalActivitiesMessage,
  previousCriticalActivitiesStatus,
  getSpecificActivity,
  missingSpecificAptitudeMessage,
  missingSpecificAptitudes,
  SPECIFIC_ACTIVITIES,
  SPECIFIC_ACTIVITY_CODES,
  specificAptitudesInputSchema,
} from "@/shared/domains/medicine/specific-aptitudes";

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
      jobRole: "Eletricista de manutenção",
      gesId: "g1",
      gesName: "Manutenção",
    },
    company: { razaoSocial: "Empresa Fictícia Ltda", cnpj: "11222333000181" },
    examiner: {
      name: "Dr. Examinador Fictício",
      profession: "physician",
      registration: "CRM 60002/MA",
      registrationUf: "MA",
    },
    coordinator: {
      name: "Dra. Coordenadora Fictícia",
      registration: "CRM 60001/MA",
      rqe: null,
    },
    risks: {
      validated: [
        { description: "Trabalho em altura acima de 2 metros", agentType: "accident" },
      ],
      pending: 0,
      usableSources: 1,
    },
    procedures: [],
    plannedProcedures: [],
    riskAbsence: null,
    ...overrides,
  };
}

describe("catálogo fechado das atividades específicas", () => {
  it("três atividades, com rótulo e referência normativa", () => {
    expect(SPECIFIC_ACTIVITY_CODES).toEqual([
      "height_work",
      "confined_space",
      "ionizing_radiation",
    ]);
    expect(SPECIFIC_ACTIVITIES.map((a) => [a.label, a.reference])).toEqual([
      ["Trabalho em altura", "NR-35 35.4.4.1"],
      ["Espaço confinado", "NR-33 33.5.19.2"],
      ["Radiação ionizante", "NR-7 Anexo V 5.1.1"],
    ]);
    expect(getSpecificActivity("eeg")).toBeNull();
  });

  it("mensagem do bloqueio, com a referência", () => {
    expect(missingSpecificAptitudeMessage(getSpecificActivity("height_work")!)).toBe(
      "Aptidão para trabalho em altura não registrada (NR-35 35.4.4.1).",
    );
    expect(missingSpecificAptitudeMessage(getSpecificActivity("confined_space")!)).toBe(
      "Aptidão para espaço confinado não registrada (NR-33 33.5.19.2).",
    );
  });

  it("entrada: só atividade do catálogo, apto/inapto, uma vez cada; observação opcional", () => {
    expect(
      specificAptitudesInputSchema.parse({
        aptitudes: [{ activityCode: "height_work", result: "fit", notes: "  " }],
      }),
    ).toEqual({
      aptitudes: [{ activityCode: "height_work", result: "fit", notes: null }],
    });
    expect(
      specificAptitudesInputSchema.safeParse({
        aptitudes: [{ activityCode: "ecg_required", result: "fit" }],
      }).success,
    ).toBe(false);
    expect(
      specificAptitudesInputSchema.safeParse({
        aptitudes: [
          { activityCode: "height_work", result: "fit" },
          { activityCode: "height_work", result: "unfit" },
        ],
      }).success,
    ).toBe(false);
    expect(
      specificAptitudesInputSchema.safeParse({
        aptitudes: [{ activityCode: "height_work", result: "fit_with_restrictions" }],
      }).success,
    ).toBe(false);
    expect(
      criticalActivityInputSchema.safeParse({
        exposureGroup: "Manutenção",
        activityCode: "height_work",
      }).success,
    ).toBe(true);
  });
});

describe("atividades críticas do plano por GES/função", () => {
  const plan = [
    { exposureGroup: "Manutenção", jobRole: "", activityCode: "height_work" },
    { exposureGroup: "manutenção ", jobRole: "Soldador", activityCode: "confined_space" },
    { exposureGroup: "Pintura", jobRole: "", activityCode: "confined_space" },
  ];

  it("casa o grupo pelo nome do GES; linha sem função vale para o grupo todo", () => {
    expect(
      criticalActivitiesForEmployee(plan, {
        gesName: "Manutenção",
        jobRole: "Eletricista",
      }),
    ).toEqual(["height_work"]);
    expect(
      criticalActivitiesForEmployee(plan, { gesName: "Manutenção", jobRole: "soldador" }),
    ).toEqual(["height_work", "confined_space"]);
    expect(
      criticalActivitiesForEmployee(plan, { gesName: "Administrativo", jobRole: null }),
    ).toEqual([]);
    expect(criticalActivitiesForEmployee(plan, { gesName: null, jobRole: null })).toEqual(
      [],
    );
  });

  it("atividade com GES de origem casa pelo id do GES, não pelo nome", () => {
    const byId = [
      {
        exposureGroup: "Manutenção",
        jobRole: "",
        activityCode: "height_work",
        gesId: "g-1",
      },
    ];
    expect(
      criticalActivitiesForEmployee(byId, {
        gesId: "g-1",
        gesName: "Renomeado",
        jobRole: null,
      }),
    ).toEqual(["height_work"]);
    expect(
      criticalActivitiesForEmployee(byId, {
        gesId: "g-2",
        gesName: "Manutenção",
        jobRole: null,
      }),
    ).toEqual([]);
    expect(
      criticalActivitiesForEmployee(byId, {
        gesId: null,
        gesName: "Manutenção",
        jobRole: null,
      }),
    ).toEqual([]);
  });

  it("plano com atividade crítica e trabalhador sem GES: não resolvido", () => {
    expect(criticalActivitiesUnresolved(plan, { gesId: null })).toBe(true);
    expect(criticalActivitiesUnresolved(plan, { gesId: "g-1" })).toBe(false);
    expect(criticalActivitiesUnresolved([], { gesId: null })).toBe(false);
    expect(criticalActivitiesUnresolved(null, { gesId: null })).toBe(false);
  });

  it("sem plano aprovado: null; plano legado sem atividades: nada é exigido", () => {
    expect(
      criticalActivitiesForEmployee(null, { gesName: "X", jobRole: null }),
    ).toBeNull();
    expect(criticalActivitiesForEmployee([], { gesName: "X", jobRole: null })).toEqual(
      [],
    );
    expect(missingSpecificAptitudes(null, [])).toEqual([]);
  });
});

describe("bloqueio da prévia e da conclusão (NR-7 7.5.19.2)", () => {
  it("atividade crítica do plano sem aptidão registrada bloqueia (pré-requisito clínico)", () => {
    const items = asoReadiness(facts({ requiredSpecificActivities: ["height_work"] }));
    const block = items.find((i) => i.code === "specific_aptitude_missing_height_work");
    expect(block).toMatchObject({
      severity: "blocking",
      item: "e",
      message: "Aptidão para trabalho em altura não registrada (NR-35 35.4.4.1).",
    });
    expect(block!.reference).toContain("NR-35 35.4.4.1");
    // Também barra a confirmação de apto/inapto e o registro do ASO assinado (fluxo A).
    expect(asoClinicalPrerequisiteMessage(items)).toContain(
      "Aptidão para trabalho em altura não registrada (NR-35 35.4.4.1).",
    );
  });

  it("registrada (mesmo inapto): não bloqueia, e a aptidão geral continua a do examinador", () => {
    const f = facts({
      requiredSpecificActivities: ["height_work"],
      specificAptitudes: [{ activityCode: "height_work", result: "unfit" }],
    });
    expect(asoReadiness(f).filter((i) => i.severity === "blocking")).toEqual([]);
    const content = composeAso(f);
    expect(content.conclusion.result).toBe("fit");
    expect(content.specificAptitudes).toEqual([
      {
        activityCode: "height_work",
        label: "Trabalho em altura",
        result: "unfit",
        resultLabel: "inapto",
        reference: "NR-35 35.4.4.1",
      },
    ]);
  });

  it("atividade fora do plano registrada voluntariamente entra no ASO; sem plano nada bloqueia", () => {
    const content = composeAso(
      facts({
        requiredSpecificActivities: null,
        specificAptitudes: [
          { activityCode: "ionizing_radiation", result: "fit" },
          { activityCode: "height_work", result: "fit" },
        ],
      }),
    );
    expect(content.schemaVersion).toBe(ASO_CONTENT_SCHEMA_VERSION);
    expect(ASO_CONTENT_SCHEMA_VERSION).toBe(5);
    expect(content.specificAptitudes.map((a) => a.activityCode)).toEqual([
      "height_work",
      "ionizing_radiation",
    ]);
    expect(composeAso(facts()).specificAptitudes).toEqual([]);
  });

  it("linhas do ASO ignoram código fora do catálogo e nunca levam observação", () => {
    expect(
      asoSpecificAptitudeLines([
        { activityCode: "x", result: "fit" },
        { activityCode: "confined_space", result: "fit" },
      ]),
    ).toEqual([
      {
        activityCode: "confined_space",
        label: "Espaço confinado",
        result: "fit",
        resultLabel: "apto",
        reference: "NR-33 33.5.19.2",
      },
    ]);
  });
});

describe("atividades críticas da versão anterior na nova versão do plano", () => {
  const previous = [
    { exposureGroup: "Manutenção", jobRole: "", activityCode: "height_work" },
    { exposureGroup: "Pintura", jobRole: "Pintor", activityCode: "confined_space" },
    { exposureGroup: "Raio-X", jobRole: "", activityCode: "ionizing_radiation" },
  ];

  it("segue no rascunho, retirada com motivo ou pendente (pendente bloqueia a aprovação)", () => {
    const state = previousCriticalActivitiesStatus(
      previous,
      [{ exposureGroup: " manutenção", jobRole: "", activityCode: "height_work" }],
      [
        {
          exposureGroup: "Pintura",
          jobRole: "pintor",
          activityCode: "confined_space",
          reason: "Setor desativado em 2026.",
        },
      ],
    );
    expect(state.map((a) => [a.activityCode, a.state, a.reason])).toEqual([
      ["height_work", "carried", null],
      ["confined_space", "withdrawn", "Setor desativado em 2026."],
      ["ionizing_radiation", "pending", null],
    ]);
    const message = pendingPreviousCriticalActivitiesMessage(
      state.filter((a) => a.state === "pending"),
    );
    expect(message).toContain("Radiação");
    expect(message).toContain("retire cada uma com motivo");
    expect(pendingPreviousCriticalActivitiesMessage([])).toBeNull();
  });

  it("retirada exige motivo", () => {
    const base = { exposureGroup: "Manutenção", activityCode: "height_work" };
    expect(criticalActivityWithdrawalSchema.safeParse(base).success).toBe(false);
    expect(
      criticalActivityWithdrawalSchema.safeParse({ ...base, reason: "curto" }).success,
    ).toBe(false);
    expect(
      criticalActivityWithdrawalSchema.parse({
        ...base,
        reason: "Atividade não é mais realizada.",
      }),
    ).toEqual({ ...base, jobRole: "", reason: "Atividade não é mais realizada." });
  });
});

describe("ASO assinado desatualizado pelas aptidões específicas", () => {
  const signedA = { origin: "examiner" as const, conclusion: "fit" as const };
  const v5 = (aptitudes: AsoFacts["specificAptitudes"]) =>
    composeAso(facts({ specificAptitudes: aptitudes }));
  const sha = (c: unknown) =>
    createHash("sha256").update(JSON.stringify(c)).digest("hex");

  it("mesma versão: aptidão mudada depois da assinatura muda o hash → desatualizado", () => {
    const signed = v5([{ activityCode: "height_work", result: "fit" }]);
    const now = v5([{ activityCode: "height_work", result: "unfit" }]);
    expect(
      signedAsoOutdated(signedA, {
        preview: { sha256: sha(signed), content: signed },
        current: { sha256: sha(now), content: now, schemaVersion: 5 },
        conclusion: "fit",
      }),
    ).toEqual({ outdated: true, comparable: true });
  });

  it("aptidão retirada ou de outro examinador depois da assinatura desatualiza mesmo com a conferência bloqueada", () => {
    const signed = v5([{ activityCode: "height_work", result: "fit" }]);
    const preview = { sha256: sha(signed), content: signed };
    // Conferência bloqueada (current null): antes ficava "não comparável".
    expect(
      signedAsoOutdated(signedA, {
        preview,
        current: null,
        conclusion: "fit",
        specificAptitudes: [],
      }),
    ).toEqual({ outdated: true, comparable: true });
    // Mesmas aptidões e conferência bloqueada: continua não comparável (nada mudou nelas).
    expect(
      signedAsoOutdated(signedA, {
        preview,
        current: null,
        conclusion: "fit",
        specificAptitudes: [{ activityCode: "height_work", result: "fit" }],
      }),
    ).toEqual({ outdated: false, comparable: false, reason: "conference_blocked" });
    // ASO assinado sem aptidão e aptidão registrada depois: desatualizado.
    const without = v5([]);
    expect(
      signedAsoOutdated(signedA, {
        preview: { sha256: sha(without), content: without },
        current: null,
        conclusion: "fit",
        specificAptitudes: [{ activityCode: "height_work", result: "unfit" }],
      }).outdated,
    ).toBe(true);
  });

  it("prévia v4 (sem aptidões): aptidão registrada depois desatualiza; sem nenhuma, não", () => {
    const { specificAptitudes: _s, ...rest } = v5([]);
    const v4 = { ...rest, schemaVersion: 4 };
    const withAptitude = v5([{ activityCode: "height_work", result: "fit" }]);
    const without = v5([]);
    const preview = { sha256: "c".repeat(64), content: v4 };
    expect(
      signedAsoOutdated(signedA, {
        preview,
        current: { sha256: sha(withAptitude), content: withAptitude, schemaVersion: 5 },
        conclusion: "fit",
      }).outdated,
    ).toBe(true);
    expect(
      signedAsoOutdated(signedA, {
        preview,
        current: { sha256: sha(without), content: without, schemaVersion: 5 },
        conclusion: "fit",
      }).outdated,
    ).toBe(false);
    expect(asoStableFacts(withAptitude).specificAptitudes).toEqual([
      "height_work\u0000fit",
    ]);
  });
});

/**
 * Prévia v4 arquivada (conteúdo literal, sem `specificAptitudes`). O SHA-256 do HTML foi apurado
 * com o template ANTES da v5: a v4 precisa sair byte a byte igual.
 */
const V4_ARCHIVED: ArchivedAsoContent & Record<string, unknown> = {
  schemaVersion: 4,
  status: "preview",
  notice:
    "PRÉVIA — sem assinatura do médico examinador; não é ASO emitido e não tem validade legal (MED-12).",
  reference: "NR-7 7.5.19.1",
  examType: { code: "periodic", label: "Periódico" },
  company: {
    razaoSocial: "Empresa Fictícia v4 Ltda",
    cnpj: "11222333000181",
    logo: null,
  },
  employee: {
    fullName: "Pessoa Fictícia v4",
    cpf: "00000000191",
    jobRole: "Eletricista",
  },
  risks: [
    { description: "Trabalho em altura", agentType: "accident" },
    { description: "Ruído", agentType: "physical" },
  ],
  riskGroups: [
    {
      key: "physical",
      label: "Físicos",
      risks: [{ description: "Ruído", agentType: "physical" }],
    },
    {
      key: "accident",
      label: "De acidentes (mecânicos)",
      risks: [{ description: "Trabalho em altura", agentType: "accident" }],
    },
  ],
  risksAbsence: null,
  procedures: {
    clinical: {
      performedAt: "2026-10-20",
      modality: "in_person",
      modalityLabel: "Presencial",
    },
    complementary: [
      {
        procedureCode: "0281",
        description: "Audiometria tonal ocupacional",
        performedAt: "2026-10-18",
        origin: "this_exam",
      },
    ],
  },
  conclusion: {
    result: "fit",
    label: "Apto para a função (informado no cadastro do exame)",
    source: "exam_record",
    basis: "Base fictícia.",
  },
  coordinator: {
    name: "Dra. Coordenadora Fictícia",
    registration: "CRM 60001/MA",
    rqe: "961",
  },
  examiner: {
    name: "Dr. Examinador Fictício",
    registration: "CRM 60002/MA",
    rqe: null,
    examDate: "2026-10-20",
    signature: { status: "pending", note: "x" },
  } as ArchivedAsoContent["examiner"],
  warnings: [],
};
const V4_HTML_SHA256 = "3756cfe0d9b484ad8565f58a0b844956b4e874edc3ac42d2fec1bd6fe82e3611";
const pdfOpts = {
  version: 3,
  contentSha256: "a".repeat(64),
  generatedAt: "2026-10-21T15:00:00.000Z",
};

describe("seção “Aptidões específicas” no PDF da prévia", () => {
  it("prévia v4 arquivada sai byte a byte igual (HTML de antes da v5)", () => {
    const html = buildAsoPdfHtml(V4_ARCHIVED, pdfOpts);
    expect(createHash("sha256").update(html).digest("hex")).toBe(V4_HTML_SHA256);
    expect(html).not.toContain("Aptidões específicas");
  });

  it("v5 com aptidão: atividade, apto/inapto e a referência; sem aptidão, sem seção", () => {
    const html = buildAsoPdfHtml(
      composeAso(
        facts({
          requiredSpecificActivities: ["height_work"],
          specificAptitudes: [{ activityCode: "height_work", result: "fit" }],
        }),
      ),
      pdfOpts,
    );
    expect(html).toContain("Aptidões específicas (NR-7 7.5.19.2)");
    expect(html).toContain(
      "<tr><td>Trabalho em altura</td><td><strong>apto</strong></td><td>NR-35 35.4.4.1</td></tr>",
    );
    expect(buildAsoPdfHtml(composeAso(facts()), pdfOpts)).not.toContain(
      "Aptidões específicas",
    );
  });
});

describe("fluxo B: aptidão específica no documento externo", () => {
  const doc: ExternalAsoDocFacts = {
    workerName: "Pessoa Fictícia",
    workerCpf: "00000000191",
    companyCnpj: "11222333000181",
    examType: "periodic",
    examDate: "2026-10-20",
    signerName: "Dr. Externo Fictício",
    signerRegistration: "60009",
    signerUf: "MA",
    conclusion: "fit",
  };
  const exam: ExternalAsoExamFacts = {
    workerName: "Pessoa Fictícia",
    workerCpf: "00000000191",
    companyCnpj: "11222333000181",
    examType: "periodic",
    performedAt: "2026-10-20",
    aptitude: "fit",
    examiner: { name: "Dr. Externo Fictício", crm: "60009", uf: "MA" },
  };

  it("atividade crítica do plano sem aptidão no documento bloqueia o registro", () => {
    const list = externalAsoDivergences(doc, {
      ...exam,
      requiredSpecificActivities: ["height_work"],
    });
    expect(registrationDivergences(list)).toEqual([
      expect.objectContaining({
        field: "specificAptitude",
        expected: expect.stringContaining("NR-35 35.4.4.1"),
        found: "aptidão não consta no documento",
      }),
    ]);
    expect(externalAsoRefusalMessage(list)).toContain(
      "Aptidão para atividade específica",
    );
    expect(
      externalAsoDivergences(
        { ...doc, specificAptitudes: [{ activityCode: "height_work", result: "unfit" }] },
        { ...exam, requiredSpecificActivities: ["height_work"] },
      ),
    ).toEqual([]);
  });

  it("plano com atividade crítica e trabalhador sem GES: bloqueia o registro", () => {
    const list = externalAsoDivergences(doc, {
      ...exam,
      specificActivitiesUnresolved: true,
    });
    expect(registrationDivergences(list)).toEqual([
      expect.objectContaining({
        field: "specificAptitude",
        found: "trabalhador sem GES",
      }),
    ]);
    expect(externalAsoRefusalMessage(list)).toContain("sem GES");
    expect(
      externalAsoOutdated(doc, [], { ...exam, specificActivitiesUnresolved: true }),
    ).toBe(false);
  });

  it("aptidão registrada pelo examinador diferente da impressa diverge; plano mudado depois não desatualiza", () => {
    const stated = {
      ...doc,
      specificAptitudes: [
        { activityCode: "height_work" as const, result: "fit" as const },
      ],
    };
    expect(
      registrationDivergences(
        externalAsoDivergences(stated, {
          ...exam,
          recordedSpecificAptitudes: [{ activityCode: "height_work", result: "unfit" }],
        }),
      ),
    ).toHaveLength(1);
    // Documento anterior à 0104 (sem aptidões informadas): nada é comparado com o registrado.
    expect(
      externalAsoDivergences(doc, {
        ...exam,
        recordedSpecificAptitudes: [{ activityCode: "height_work", result: "unfit" }],
      }),
    ).toEqual([]);
    expect(
      externalAsoOutdated(stated, [], {
        ...exam,
        requiredSpecificActivities: ["confined_space"],
      }),
    ).toBe(false);
    expect(
      externalAsoOutdated(stated, [], {
        ...exam,
        recordedSpecificAptitudes: [{ activityCode: "height_work", result: "unfit" }],
      }),
    ).toBe(true);
  });

  it("campos do formulário multipart: docAptitude_<atividade>, vazio = não consta", () => {
    const form: Record<string, string> = {
      docAptitude_height_work: "fit",
      docAptitude_confined_space: "",
    };
    expect(docSpecificAptitudesFromForm((k) => form[k] ?? "")).toEqual([
      { activityCode: "height_work", result: "fit" },
    ]);
  });
});
