import { defaultRiskMethodology } from "@/shared/domains/pgr/methodology-presets";
import type {
  ConsolidatedGes,
  ConsolidatedRisk,
  PgrConsolidated,
} from "@/shared/domains/pgr/pgr-consolidated";
import type { PgrDocxExtras } from "@/shared/domains/pgr/pgr-docx/from-consolidated";
import {
  PSYCHOSOCIAL_EVALUATION_MISSING_MESSAGE,
  checkPgrReadiness,
} from "@/shared/domains/pgr/pgr-readiness";
import { PGR_EXEMPTION_READINESS_MESSAGE } from "@/shared/domains/pgr/pgr-exemption";
import type { PsychosocialEvaluationRecord } from "@/shared/domains/pgr/psychosocial-evaluation";

const address = {
  zipCode: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
};

const record: PsychosocialEvaluationRecord = {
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
};

const psychosocialRisk = {
  id: "risk-psy",
  agentType: "psychosocial",
  description: "Ritmo de trabalho",
  hazard: "Pressão por prazo",
  sources: "Metas",
  propagation: null,
  exposureTime: "eventual",
  possibleInjuries: "Estresse",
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
} satisfies ConsolidatedRisk;

const pgrBase: PgrConsolidated["pgr"] = {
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
const withGes = (ges: ConsolidatedGes): PgrConsolidated => ({ pgr: pgrBase, ges: [ges] });
const codes = (data: PgrConsolidated, links = {}) =>
  checkPgrReadiness(data, extras, bands, links).issues.map((i) => i.code);

describe("Conferência — avaliação psicossocial por GES", () => {
  it("PGR assinado ou publicado mantém a pendência só como aviso, sem bloquear", () => {
    const report = checkPgrReadiness(
      withGes({ id: "ges", name: "Ambiente", risks: [] }),
      extras,
      bands,
      { locked: true },
    );
    const issue = report.issues.find((i) => i.code === "psychosocial_evaluation_missing");
    expect(issue?.severity).toBe("warning");
    expect(report.ready).toBe(true);
  });

  it("GES sem risco psicossocial e sem registro gera pendência bloqueante, com link e rótulo", () => {
    const report = checkPgrReadiness(
      withGes({ id: "ges", name: "Ambiente", risks: [] }),
      extras,
      bands,
    );
    const issue = report.issues.find((i) => i.code === "psychosocial_evaluation_missing");
    expect(issue).toEqual({
      code: "psychosocial_evaluation_missing",
      severity: "blocking",
      message: PSYCHOSOCIAL_EVALUATION_MISSING_MESSAGE,
      context: "Ambiente",
      href: `/pgr/pgr/ges/ges/psychosocial?returnTo=${encodeURIComponent("/pgr/pgr?tab=documents")}`,
      linkLabel: "Avaliar fatores psicossociais",
    });
    expect(issue?.message).toBe(
      "Faça a avaliação psicossocial deste GES: registre os fatores no inventário ou confirme que não foram identificados.",
    );
    expect(report.ready).toBe(false);
  });

  it("a pendência some com risco psicossocial no inventário", () => {
    expect(
      codes(withGes({ id: "ges", name: "Ambiente", risks: [psychosocialRisk] })),
    ).not.toContain("psychosocial_evaluation_missing");
  });

  it("a pendência some com registro 'não identificado' completo", () => {
    expect(
      codes(
        withGes({
          id: "ges",
          name: "Ambiente",
          risks: [],
          psychosocialEvaluation: record,
        }),
      ),
    ).not.toContain("psychosocial_evaluation_missing");
  });

  it("campanha apagada depois do registro não reabre a pendência", () => {
    expect(
      codes(
        withGes({
          id: "ges",
          name: "Ambiente",
          risks: [],
          psychosocialEvaluation: {
            ...record,
            listeningMethod: "campaign",
            campaignId: null,
          },
        }),
      ),
    ).not.toContain("psychosocial_evaluation_missing");
  });

  it("a mensagem não diz que a norma exige uma forma de escuta específica", () => {
    expect(PSYCHOSOCIAL_EVALUATION_MISSING_MESSAGE).not.toMatch(/exige|obriga|escuta/i);
  });
});

describe("Conferência — dispensa do PGR só informa", () => {
  const missing = withGes({ id: "ges", name: "Ambiente", risks: [] });

  it("com a dispensa vigente mostra um aviso e mantém a pendência psicossocial", () => {
    const report = checkPgrReadiness(missing, extras, bands, {
      companyId: "company",
      exemptionDeclared: true,
    });
    expect(report.issues.find((i) => i.code === "pgr_exemption_declared")).toMatchObject({
      severity: "warning",
      message: PGR_EXEMPTION_READINESS_MESSAGE,
    });
    expect(PGR_EXEMPTION_READINESS_MESSAGE).toBe(
      "A empresa declarou dispensa do PGR (NR-01 1.8.4). O PGR pode ser mantido e a avaliação psicossocial de cada GES continua obrigatória.",
    );
    expect(report.issues.map((i) => i.code)).toContain("psychosocial_evaluation_missing");
    expect(report.ready).toBe(false);
  });

  it("o aviso não bloqueia nada", () => {
    const done = withGes({
      id: "ges",
      name: "Ambiente",
      risks: [],
      psychosocialEvaluation: record,
    });
    const without = checkPgrReadiness(done, extras, bands);
    const withExemption = checkPgrReadiness(done, extras, bands, {
      exemptionDeclared: true,
    });
    expect(withExemption.ready).toBe(without.ready);
    expect(withExemption.blockingCount).toBe(without.blockingCount);
    expect(withExemption.warningCount).toBe(without.warningCount + 1);
  });

  it("sem dispensa não há aviso", () => {
    expect(codes(missing)).not.toContain("pgr_exemption_declared");
  });
});
