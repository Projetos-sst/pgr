import {
  buildCopiedMeasure,
  buildCopiedNr17,
  buildCopiedRisk,
  gesCopyInputSchema,
  normalizeJobRoleTitle,
} from "@/shared/domains/pgr/ges-copy";
import type { ErgonomicEvaluation } from "@/shared/db/schema/ergonomics";
import type { ControlMeasure, Risk } from "@/shared/db/schema/risks";

const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const WORK_UNIT_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ROLE_ID = "33333333-3333-4333-8333-333333333333";
const PGR_ID = "55555555-5555-4555-8555-555555555555";

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    companyId: COMPANY_ID,
    workUnitId: WORK_UNIT_ID,
    name: "GES Montagem",
    jobRoles: [{ jobRoleId: JOB_ROLE_ID, workerCount: 3 }],
    ...overrides,
  };
}

function issueFor(input: unknown, path: PropertyKey[]): string | undefined {
  const result = gesCopyInputSchema.safeParse(input);
  if (result.success) return undefined;
  return result.error.issues.find(
    (issue) =>
      issue.path.length === path.length && path.every((key, i) => issue.path[i] === key),
  )?.message;
}

const sourceRisk: Risk = {
  id: "risk-src",
  orgId: "org-a",
  gesId: "ges-src",
  agentType: "physical",
  hazard: "Ruído",
  description: "Exposição a ruído de prensas",
  sources: "Prensa hidráulica",
  propagation: "Ar",
  exposureTime: "gt_7h",
  possibleInjuries: "Perda auditiva",
  noxiousAgentCode: "09.01.001",
  measurementUnit: "db_a",
  concentrationIntensity: "88.5",
  createdAt: new Date("2025-01-01T00:00:00Z"),
  updatedAt: new Date("2025-02-01T00:00:00Z"),
  deletedAt: null,
  deletedBy: null,
};

const sourceMeasure: ControlMeasure = {
  id: "measure-src",
  orgId: "org-a",
  riskId: "risk-src",
  controlLevel: "collective_protection",
  applicable: true,
  status: "introduced",
  justification: "Redução na fonte",
  monitoring: "Dosimetria semestral",
  actionWhat: "Enclausurar a prensa",
  actionWhy: "Reduzir o ruído",
  actionHow: "Instalar cabine acústica",
  actionTracking: "Relatório mensal",
  actionMeasurement: "Dose abaixo de 80 dB",
  actionResponsible: "Maria",
  actionDeadline: "2026-06-30",
  actionCost: "15000",
  deadlineJustification: "Parada programada",
  deadlineChangedBy: "user_1",
  deadlineChangedAt: new Date("2025-01-15T00:00:00Z"),
  createdAt: new Date("2025-01-01T00:00:00Z"),
  updatedAt: new Date("2025-02-01T00:00:00Z"),
};

const sourceNr17: ErgonomicEvaluation = {
  id: "nr17-src",
  orgId: "org-a",
  riskId: "risk-src",
  posture: "inadequate",
  postureNotes: "Trabalho em pé sem apoio",
  movements: "adequate",
  movementsNotes: null,
  physicalLoad: "not_applicable",
  physicalLoadNotes: null,
  mentalLoad: "inadequate",
  mentalLoadNotes: "Pressão de metas",
  workOrganization: null,
  workOrganizationNotes: null,
  physicalEnvironment: "adequate",
  physicalEnvironmentNotes: "Iluminação ok",
  method: "RULA",
  responsible: "Dr. Fulano",
  assessedAt: "2025-03-01",
  notes: "Reavaliar em seis meses",
  psychosocialCampaignId: "campaign-1",
  pendingValidation: false,
  validatedAt: null,
  validatedBy: null,
  createdAt: new Date("2025-03-01T00:00:00Z"),
  updatedAt: new Date("2025-03-01T00:00:00Z"),
};

describe("gesCopyInputSchema", () => {
  it("aceita um pedido válido com PGR opcional ausente", () => {
    expect(gesCopyInputSchema.safeParse(baseInput()).success).toBe(true);
  });

  it("aceita quantidade zero, que significa não levar a função", () => {
    const result = gesCopyInputSchema.safeParse(
      baseInput({ jobRoles: [{ jobRoleId: JOB_ROLE_ID, workerCount: 0 }] }),
    );
    expect(result.success).toBe(true);
  });

  it("converte quantidade informada como texto numérico", () => {
    const result = gesCopyInputSchema.safeParse(
      baseInput({ jobRoles: [{ jobRoleId: JOB_ROLE_ID, workerCount: "4" }] }),
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.jobRoles[0]?.workerCount).toBe(4);
  });

  it("recusa quantidade vazia", () => {
    expect(
      issueFor(baseInput({ jobRoles: [{ jobRoleId: JOB_ROLE_ID, workerCount: "" }] }), [
        "jobRoles",
        0,
        "workerCount",
      ]),
    ).toBe("Informe a quantidade de trabalhadores");
  });

  it("recusa quantidade negativa", () => {
    expect(
      issueFor(baseInput({ jobRoles: [{ jobRoleId: JOB_ROLE_ID, workerCount: -1 }] }), [
        "jobRoles",
        0,
        "workerCount",
      ]),
    ).toBe("A quantidade de trabalhadores não pode ser negativa");
  });

  it("recusa quantidade decimal", () => {
    expect(
      issueFor(baseInput({ jobRoles: [{ jobRoleId: JOB_ROLE_ID, workerCount: 1.5 }] }), [
        "jobRoles",
        0,
        "workerCount",
      ]),
    ).toBe("A quantidade de trabalhadores deve ser um número inteiro");
  });

  it("recusa função repetida no pedido", () => {
    expect(
      issueFor(
        baseInput({
          jobRoles: [
            { jobRoleId: JOB_ROLE_ID, workerCount: 1 },
            { jobRoleId: JOB_ROLE_ID, workerCount: 2 },
          ],
        }),
        ["jobRoles"],
      ),
    ).toBe("Função repetida na cópia");
  });

  it("aceita lista de funções vazia (a conferência com a origem é no repositório)", () => {
    expect(gesCopyInputSchema.safeParse(baseInput({ jobRoles: [] })).success).toBe(true);
  });

  it("recusa empresa de destino ausente com mensagem pt-BR", () => {
    expect(issueFor(baseInput({ companyId: "" }), ["companyId"])).toBe(
      "Empresa de destino é obrigatória",
    );
  });

  it("recusa nome vazio com mensagem pt-BR", () => {
    expect(issueFor(baseInput({ name: "   " }), ["name"])).toBe(
      "Nome do GES é obrigatório",
    );
  });

  it("aceita PGR informado e trata PGR vazio como ausente", () => {
    expect(gesCopyInputSchema.safeParse(baseInput({ pgrId: PGR_ID })).success).toBe(true);
    const empty = gesCopyInputSchema.safeParse(baseInput({ pgrId: "" }));
    expect(empty.success).toBe(true);
    if (empty.success) expect(empty.data.pgrId).toBeUndefined();
  });

  it("recusa PGR malformado com mensagem própria", () => {
    expect(issueFor(baseInput({ pgrId: "nao-e-uuid" }), ["pgrId"])).toBe("PGR inválido");
  });
});

describe("normalizeJobRoleTitle", () => {
  it("ignora acento, caixa e espaços sobrando", () => {
    expect(normalizeJobRoleTitle("  Técnico   de  Segurança ")).toBe(
      "tecnico de seguranca",
    );
  });

  it("trata tabulação e quebra de linha como espaço", () => {
    expect(normalizeJobRoleTitle("Ajudante\tGeral\n")).toBe("ajudante geral");
  });

  it("mantém títulos diferentes como diferentes", () => {
    expect(normalizeJobRoleTitle("Soldador")).not.toBe(
      normalizeJobRoleTitle("Soldador II"),
    );
  });
});

describe("buildCopiedRisk", () => {
  it("copia só grupo, perigo, descrição, fontes, propagação, tempo, lesões e código", () => {
    const copy = buildCopiedRisk(sourceRisk, { orgId: "org-a", gesId: "ges-dst" });
    expect(Object.keys(copy).sort()).toEqual(
      [
        "agentType",
        "description",
        "exposureTime",
        "gesId",
        "hazard",
        "noxiousAgentCode",
        "orgId",
        "possibleInjuries",
        "propagation",
        "sources",
      ].sort(),
    );
    expect(copy).toMatchObject({
      orgId: "org-a",
      gesId: "ges-dst",
      agentType: "physical",
      hazard: "Ruído",
      description: "Exposição a ruído de prensas",
      sources: "Prensa hidráulica",
      propagation: "Ar",
      exposureTime: "gt_7h",
      possibleInjuries: "Perda auditiva",
      noxiousAgentCode: "09.01.001",
    });
  });

  it("não leva unidade, concentração nem ids e datas da origem", () => {
    const copy = buildCopiedRisk(sourceRisk, { orgId: "org-a", gesId: "ges-dst" });
    expect(copy).not.toHaveProperty("measurementUnit");
    expect(copy).not.toHaveProperty("concentrationIntensity");
    expect(copy).not.toHaveProperty("id");
    expect(copy).not.toHaveProperty("createdAt");
    expect(copy).not.toHaveProperty("updatedAt");
  });
});

describe("buildCopiedMeasure", () => {
  it("copia nível, aplicabilidade, justificativa, monitoramento e o plano 5W2H de texto", () => {
    const copy = buildCopiedMeasure(sourceMeasure, {
      orgId: "org-a",
      riskId: "risk-dst",
    });
    expect(Object.keys(copy).sort()).toEqual(
      [
        "actionHow",
        "actionMeasurement",
        "actionTracking",
        "actionWhat",
        "actionWhy",
        "applicable",
        "controlLevel",
        "justification",
        "monitoring",
        "orgId",
        "riskId",
      ].sort(),
    );
    expect(copy).toMatchObject({
      riskId: "risk-dst",
      controlLevel: "collective_protection",
      applicable: true,
      justification: "Redução na fonte",
      monitoring: "Dosimetria semestral",
      actionWhat: "Enclausurar a prensa",
      actionWhy: "Reduzir o ruído",
      actionHow: "Instalar cabine acústica",
      actionTracking: "Relatório mensal",
      actionMeasurement: "Dose abaixo de 80 dB",
    });
  });

  it("não leva status, responsável, prazo e custo", () => {
    const copy = buildCopiedMeasure(sourceMeasure, {
      orgId: "org-a",
      riskId: "risk-dst",
    });
    expect(copy).not.toHaveProperty("status");
    expect(copy).not.toHaveProperty("actionResponsible");
    expect(copy).not.toHaveProperty("actionDeadline");
    expect(copy).not.toHaveProperty("actionCost");
    expect(copy).not.toHaveProperty("deadlineJustification");
    expect(copy).not.toHaveProperty("deadlineChangedBy");
    expect(copy).not.toHaveProperty("deadlineChangedAt");
    expect(copy).not.toHaveProperty("id");
  });
});

describe("buildCopiedNr17", () => {
  it("copia as seis adequações com as observações, método e notas gerais", () => {
    const copy = buildCopiedNr17(sourceNr17, { orgId: "org-a", riskId: "risk-dst" });
    expect(copy).toEqual({
      orgId: "org-a",
      riskId: "risk-dst",
      posture: "inadequate",
      postureNotes: "Trabalho em pé sem apoio",
      movements: "adequate",
      movementsNotes: null,
      physicalLoad: "not_applicable",
      physicalLoadNotes: null,
      mentalLoad: "inadequate",
      mentalLoadNotes: "Pressão de metas",
      workOrganization: null,
      workOrganizationNotes: null,
      physicalEnvironment: "adequate",
      physicalEnvironmentNotes: "Iluminação ok",
      method: "RULA",
      notes: "Reavaliar em seis meses",
      pendingValidation: true,
    });
  });

  it("não leva responsável, data, campanha psicossocial nem ids", () => {
    const copy = buildCopiedNr17(sourceNr17, { orgId: "org-a", riskId: "risk-dst" });
    expect(copy).not.toHaveProperty("responsible");
    expect(copy).not.toHaveProperty("assessedAt");
    expect(copy).not.toHaveProperty("psychosocialCampaignId");
    expect(copy).not.toHaveProperty("id");
    expect(copy).not.toHaveProperty("createdAt");
  });
});
