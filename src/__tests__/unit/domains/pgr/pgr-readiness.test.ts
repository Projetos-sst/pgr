import { checkPgrReadiness } from "@/shared/domains/pgr/pgr-readiness";
import { defaultRiskMethodology } from "@/shared/domains/pgr/methodology-presets";
import type {
  PgrConsolidated,
  ConsolidatedRisk,
} from "@/shared/domains/pgr/pgr-consolidated";
import type { PgrDocxExtras } from "@/shared/domains/pgr/pgr-docx/from-consolidated";
const address = {
  zipCode: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
};
const data: PgrConsolidated = {
  pgr: {
    id: "pgr",
    companyName: "Empresa fictícia",
    workUnitName: "Obra",
    responsible: "Profissional declarado",
    registrationType: "crea",
    registrationNumber: "123",
    issuedAt: "2026-01-01",
    validUntil: "2027-01-01",
    company: {
      razaoSocial: "Empresa fictícia",
      nomeFantasia: null,
      cnpj: "11222333000181",
      cnae: null,
      mainActivity: null,
      riskGrade: null,
      website: null,
      address,
    },
  },
  ges: [
    {
      id: "ges",
      name: "Ambiente",
      risks: [],
      psychosocialEvaluation: {
        outcome: "not_identified",
        justification: "Trabalhadores ouvidos em reunião, sem relato de fatores.",
        listeningMethod: "meeting",
        listeningDescription: null,
        campaignId: null,
        campaignName: null,
        confirmedBy: "Pessoa Fictícia, técnica de segurança",
        confirmedOn: "2026-03-10",
        recordedBy: "user_1",
        recordedAt: "2026-03-10T12:00:00.000Z",
      },
    },
  ],
};
const extras: PgrDocxExtras = {
  company: { phone: null, logoPath: null },
  revisions: [],
  requiredTrainings: [],
  ges: {
    ges: {
      processDescription: "Processo observado",
      constructionType: null,
      ceilingHeight: null,
      floor: null,
      roof: null,
      lighting: null,
      ventilation: null,
      otherCharacteristics: null,
      jobRoles: [
        {
          id: "role",
          title: "Função",
          description: "Atividade",
          workSchedule: null,
          workerCount: 1,
        },
      ],
    },
  },
};
const bands = defaultRiskMethodology().classificationBands;
const run = (d = data, e = extras) => checkPgrReadiness(d, e, bands);
it("does not infer absence of risks as a technical clearance", () => {
  const r = run();
  expect(r.ready).toBe(true);
  expect(r.issues).toContainEqual(
    expect.objectContaining({ code: "no_risks", severity: "warning" }),
  );
  expect(r.notice).toContain("Não substitui");
});
it("identifies missing identity, validity and exposure context with actionable locations", () => {
  const r = run(
    {
      ...data,
      pgr: {
        ...data.pgr,
        responsible: null,
        validUntil: null,
        company: { ...data.pgr.company!, cnpj: "invalid" },
      },
    },
    { ...extras, ges: {} },
  );
  expect(r.ready).toBe(false);
  expect(r.issues.map((i) => i.code)).toEqual(
    expect.arrayContaining([
      "responsible",
      "validity",
      "company_cnpj",
      "process_description",
      "no_job_roles",
    ]),
  );
  expect(r.issues.every((i) => i.href.startsWith("/"))).toBe(true);
});
function risk(): ConsolidatedRisk {
  return {
    id: "risk",
    agentType: "ergonomic",
    description: "Postura",
    hazard: "Posição",
    sources: "Bancada",
    propagation: null,
    exposureTime: "eventual",
    possibleInjuries: "Informação declarada",
    noxiousAgentCode: null,
    measurementUnit: null,
    concentrationIntensity: null,
    riskLevel: 4,
    result: "trivial",
    assessment: {
      criterion: "qualitative",
      probability: 2,
      severity: 2,
      riskLevel: 4,
      uncertaintyDegree: 0,
      toleranceLimit: null,
      result: "trivial",
      assessedAt: "2026-01-01",
      evaluationMethod: null,
      measuredValue: null,
      measuredUnit: null,
      toleranceLimitValue: null,
      nr09Conclusion: null,
    },
    measures: [],
    planCoverage: "no_measure",
    epis: [],
  };
}
it("detects the reference's 2x2 classification mismatch instead of encoding it", () => {
  const moderate = { ...risk(), result: "moderate" as const };
  const r = run({ ...data, ges: [{ ...data.ges[0], risks: [moderate] }] });
  expect(r.issues.map((i) => i.code)).toEqual(
    expect.arrayContaining(["classification_changed", "plan_incomplete"]),
  );
});
it.each(["trivial", "tolerable"] as const)(
  "risco %s sem medida não gera plan_incomplete",
  (result) => {
    const r = run({
      ...data,
      ges: [{ ...data.ges[0], risks: [{ ...risk(), result }] }],
    });
    expect(r.issues.map((i) => i.code)).not.toContain("plan_incomplete");
  },
);
it("risco moderado sem medida gera plan_incomplete", () => {
  const r = run({
    ...data,
    ges: [{ ...data.ges[0], risks: [{ ...risk(), result: "moderate" as const }] }],
  });
  expect(r.issues.map((i) => i.code)).toContain("plan_incomplete");
});
it("blocks missing assessments and incomplete quantitative readings", () => {
  const base = risk();
  expect(
    run({
      ...data,
      ges: [{ ...data.ges[0], risks: [{ ...base, assessment: null }] }],
    }).issues.map((i) => i.code),
  ).toContain("assessment_missing");
  expect(
    run({
      ...data,
      ges: [
        {
          ...data.ges[0],
          risks: [
            {
              ...base,
              agentType: "physical",
              assessment: base.assessment && {
                ...base.assessment,
                criterion: "quantitative",
              },
            },
          ],
        },
      ],
    }).issues.map((i) => i.code),
  ).toContain("measurement_incomplete");
});

const withRisk = (overrides: Partial<ConsolidatedRisk>) =>
  run({ ...data, ges: [{ ...data.ges[0], risks: [{ ...risk(), ...overrides }] }] });

it.each<ConsolidatedRisk["agentType"]>([
  "ergonomic",
  "mechanical",
  "accident",
  "psychosocial",
])(
  "does not require quantitative fields for the %s group, which admits no measurement",
  (agentType) => {
    const base = risk();
    const codes = withRisk({
      agentType,
      assessment: base.assessment && { ...base.assessment, criterion: "quantitative" },
    }).issues.map((i) => i.code);
    expect(codes).not.toContain("measurement_incomplete");
  },
);

it("keeps a legacy unit outside the catalog valid and readable, with a warning only", () => {
  const legacy = withRisk({
    agentType: "chemical",
    hazard: "Tinta",
    measurementUnit: "lux",
  });
  const usual = withRisk({
    agentType: "chemical",
    hazard: "Tinta",
    measurementUnit: "ppm",
  });
  const notice = legacy.issues.filter((i) => i.code === "unit_outside_catalog");
  expect(notice).toEqual([
    expect.objectContaining({
      severity: "warning",
      href: `/risks/risk/edit?returnTo=${encodeURIComponent("/pgr/pgr?tab=documents")}`,
      message: expect.stringContaining(
        "A unidade lux não está entre as usuais do grupo Químico",
      ),
    }),
  ]);
  expect(legacy.blockingCount).toBe(usual.blockingCount);
  expect(usual.issues.map((i) => i.code)).not.toContain("unit_outside_catalog");
});

describe("o link de cada pendência diz o que faz", () => {
  it.each([
    [{ assessment: null }, "assessment_missing", "Registrar avaliação"],
    [{ riskLevel: 9 }, "assessment_inconsistent", "Revisar avaliação"],
    [{ result: "moderate" as const }, "classification_changed", "Revisar avaliação"],
    [{ hazard: null }, "risk_description", "Conferir cadastro"],
  ])("%j → %s → %s", (overrides, code, label) => {
    expect(withRisk(overrides).issues.find((i) => i.code === code)?.linkLabel).toBe(
      label,
    );
  });
});

describe("pendências de avaliação e de plano levam à tela que resolve", () => {
  const back = encodeURIComponent("/pgr/pgr?tab=documents");
  const incompleteMeasurement = () => {
    const base = risk();
    return {
      ...base,
      agentType: "physical" as const,
      assessment: base.assessment && {
        ...base.assessment,
        criterion: "quantitative" as const,
      },
    };
  };
  const hrefOf = (r: ReturnType<typeof withRisk>, code: string) =>
    r.issues.find((i) => i.code === code)?.href;

  it("measurement_incomplete abre as avaliações do risco, não o formulário do risco", () => {
    expect(hrefOf(withRisk(incompleteMeasurement()), "measurement_incomplete")).toBe(
      `/risks/risk/assessments?returnTo=${back}`,
    );
  });

  it("assessment_missing abre o cadastro de avaliação do risco, não o formulário do risco", () => {
    expect(hrefOf(withRisk({ assessment: null }), "assessment_missing")).toBe(
      `/risks/risk/assessments/new?returnTo=${back}`,
    );
  });

  it("classification_changed abre as avaliações do risco", () => {
    expect(hrefOf(withRisk({ result: "moderate" }), "classification_changed")).toBe(
      `/risks/risk/assessments?returnTo=${back}`,
    );
  });

  it("assessment_inconsistent abre as avaliações do risco", () => {
    expect(hrefOf(withRisk({ riskLevel: 9 }), "assessment_inconsistent")).toBe(
      `/risks/risk/assessments?returnTo=${back}`,
    );
  });

  it("risco sem medida nenhuma pede para cadastrar; com medida incompleta, para completar", () => {
    const labelOf = (r: ReturnType<typeof withRisk>) =>
      r.issues.find((i) => i.code === "plan_incomplete")?.linkLabel;
    expect(labelOf(withRisk({ planCoverage: "no_measure", result: "moderate" }))).toBe(
      "Cadastrar medidas",
    );
    expect(labelOf(withRisk({ planCoverage: "incomplete" }))).toBe("Completar medidas");
  });

  it("plan_incomplete abre a lista de medidas do risco, não o formulário do risco", () => {
    expect(hrefOf(withRisk({ result: "moderate" }), "plan_incomplete")).toBe(
      `/risks/risk/control-measures?returnTo=${back}`,
    );
  });
});

describe("links das pendências levam à aba ou ao cadastro certo (revisão P2-2/P2-3)", () => {
  const COMPANY = "c1111111-1111-4111-8111-111111111111";
  const broken = {
    ...data,
    pgr: {
      ...data.pgr,
      companyName: " ",
      responsible: null,
      company: { ...data.pgr.company!, cnpj: "invalid" },
    },
    ges: [],
  };
  const machines = {
    ...extras,
    machines: [{ catalogName: "Serra", safetyMeasures: null } as never],
  };
  const hrefOf = (issues: { code: string; href: string }[], code: string) =>
    issues.find((i) => i.code === code)?.href;

  it("dados da empresa → edição da empresa, voltando à Identificação do PGR", () => {
    const r = checkPgrReadiness(broken, machines, bands, { companyId: COMPANY });
    const back = `/companies/${COMPANY}/edit?returnTo=${encodeURIComponent("/pgr/pgr?tab=basic")}`;
    expect(hrefOf(r.issues, "company_cnpj")).toBe(back);
    expect(hrefOf(r.issues, "company_name")).toBe(back);
    expect(hrefOf(r.issues, "responsible")).toBe("/pgr/pgr?tab=basic");
    expect(hrefOf(r.issues, "no_ges")).toBe("/pgr/pgr?tab=ges");
    expect(hrefOf(r.issues, "machine_safety_missing")).toBe(
      `/companies/${COMPANY}/machines`,
    );
  });

  it("pendências de GES e de risco voltam à Conferência (aba documents)", () => {
    const back = `?returnTo=${encodeURIComponent("/pgr/pgr?tab=documents")}`;
    const r = checkPgrReadiness(data, extras, bands);
    const gesOrRiskLinks = r.issues.filter(
      (i) => i.href.startsWith("/ges/") || i.href.startsWith("/risks/"),
    );
    expect(gesOrRiskLinks.length).toBeGreaterThan(0);
    expect(gesOrRiskLinks.every((i) => i.href.endsWith(back))).toBe(true);
  });

  it("sem a empresa conhecida, nunca um link que não leva a lugar nenhum: a Identificação", () => {
    const r = checkPgrReadiness(broken, machines, bands);
    expect(hrefOf(r.issues, "company_cnpj")).toBe("/pgr/pgr?tab=basic");
    expect(hrefOf(r.issues, "machine_safety_missing")).toBe("/pgr/pgr?tab=basic");
  });
});
