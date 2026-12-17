/**
 * Situação do inventário de riscos por GES no PCMSO definitivo (v7): a falta de risco validado,
 * sozinha, nunca vira "Inexistência de riscos ocupacionais específicos". Cinco casos:
 * A (inexistência declarada formalmente, NOB-156), B (inventário não validado), C (só riscos
 * aguardando validação), D (sem fonte de riscos) e E (avaliação incompleta). Composição, anexos,
 * conferência (readiness) e PDF. Dados fictícios.
 */
import {
  buildExamProposal,
  type ProposalSource,
} from "@/shared/domains/medicine/exam-proposal";
import {
  composePcmso,
  type PcmsoCompositionInput,
} from "@/shared/domains/medicine/pcmso-composition";
import {
  GES_RISK_STATUS_LABELS,
  NO_SPECIFIC_RISKS_TEXT,
  pcmsoGesAnnexes,
  pcmsoRiskInventory,
  type PcmsoStructureSources,
} from "@/shared/domains/medicine/pcmso-definitive";
import {
  buildPcmsoPdfHtml,
  type ArchivedPcmsoContent,
} from "@/shared/domains/medicine/pcmso-pdf-template";
import {
  checkPcmsoReadiness,
  type PcmsoReadinessInput,
} from "@/shared/domains/medicine/pcmso-readiness";
import type { RiskAbsenceDeclarationView } from "@/shared/domains/medicine/risk-absence";

const ges = (id: string, name: string, roles: [string, string][]) => ({
  id,
  name,
  roles,
});
const GROUPS = [
  ges("g1", "Produção", [["jr1", "Operador Fictício"]]),
  ges("g2", "Administrativo", [["jr2", "Assistente Fictício"]]),
  ges("g3", "Recepção", [["jr3", "Recepcionista Fictícia"]]),
  ges("g4", "Pintura", [
    ["jr4", "Pintor Fictício"],
    ["jr5", "Preparador Fictício"],
  ]),
  ges("g5", "Almoxarifado", [["jr6", "Almoxarife Fictício"]]),
  ges("g6", "Manutenção", [
    ["jr7", "Eletricista Fictício"],
    ["jr8", "Mecânico Fictício"],
  ]),
];

const structure: PcmsoStructureSources = {
  workUnits: [
    { name: "Unidade Fictícia", type: null, status: "active", city: null, state: null },
  ],
  ges: GROUPS.map((g) => ({ id: g.id, name: g.name, workUnitName: "Unidade Fictícia" })),
  gesJobRoles: GROUPS.flatMap((g) =>
    g.roles.map(([jobRoleId, jobRoleTitle]) => ({
      gesId: g.id,
      jobRoleId,
      jobRoleTitle,
      workerCount: 1,
      workSchedule: null,
    })),
  ),
};

const risk = (
  id: string,
  status: "validated" | "pending" | "rejected",
  gesId: string,
  exposureGroup: string,
  jobRole = "",
) => ({
  id,
  status,
  content: {
    agentType: "physical" as const,
    description: `Risco fictício ${id}`,
    exposureGroup,
    jobRole,
    possibleInjuries: "Agravo fictício",
    originGesId: gesId,
  },
});

/**
 * Produção: validado (grupo todo). Administrativo: só a declaração do grupo todo (A). Recepção: só
 * risco pendente (C). Pintura: validado só para uma das duas funções (E). Almoxarifado: nada (B).
 * Manutenção: declaração só para uma das funções (E).
 */
const sourceWithEverything: ProposalSource = {
  id: "s1",
  kind: "internal",
  title: "PGR Fictício",
  version: "Revisão 2",
  reference: "PGR:ficticio",
  freshness: "current",
  superseded: false,
  risks: [
    risk("r1", "validated", "g1", "Produção"),
    risk("r2", "pending", "g3", "Recepção"),
    risk("r3", "validated", "g4", "Pintura", "Pintor Fictício"),
    risk("r4", "rejected", "g5", "Almoxarifado"),
  ],
};

const declaration = (
  id: string,
  gesId: string,
  exposureGroup: string,
  jobRoleId: string | null = null,
  jobRole = "",
): RiskAbsenceDeclarationView => ({
  id,
  sourceId: "s1",
  gesId,
  exposureGroup,
  jobRole,
  jobRoleId,
  currentJobRole: jobRole || null,
  justification: "Justificativa fictícia com mais de vinte caracteres.",
  declaredBy: "prof-ficticio",
  declaredByName: "Profissional Fictícia",
  declaredAt: "2026-11-20T15:00:00.000Z",
});

const declarations = [
  declaration("d1", "g2", "Administrativo"),
  declaration("d2", "g6", "Manutenção", "jr7", "Eletricista Fictício"),
];

const usable = (sources: ProposalSource[]) =>
  sources
    .filter((s) => !s.superseded)
    .flatMap((s) => s.risks.filter((r) => r.status === "validated"))
    .map((r) => ({
      exposureGroup: r.content.exposureGroup,
      jobRole: r.content.jobRole ?? "",
      description: r.content.description,
      agentType: r.content.agentType,
      possibleInjuries: r.content.possibleInjuries ?? null,
    }));

function annexes(sources: ProposalSource[], decls: RiskAbsenceDeclarationView[]) {
  return pcmsoGesAnnexes({
    structure,
    risks: usable(sources),
    planItems: [],
    inventory: pcmsoRiskInventory(sources, decls),
  });
}

const statusOf = (result: ReturnType<typeof annexes>) =>
  Object.fromEntries(result.items.map((a) => [a.ges, a.riskStatus]));

describe("situação do inventário de riscos por GES (A–E)", () => {
  it("cada GES recebe a situação própria; só A tem a inexistência de riscos", () => {
    const result = annexes([sourceWithEverything], declarations);
    expect(statusOf(result)).toEqual({
      Administrativo: "absence_declared", // A
      Almoxarifado: "not_validated", // B (só risco rejeitado)
      Manutenção: "incomplete", // E (declaração só para uma função)
      Pintura: "incomplete", // E (função sem risco validado nem declaração)
      Produção: "validated",
      Recepção: "awaiting_validation", // C
    });
    for (const a of result.items)
      expect([a.ges, a.noRisksText ?? null]).toEqual([
        a.ges,
        a.riskStatus === "absence_declared" ? NO_SPECIFIC_RISKS_TEXT : null,
      ]);
    const admin = result.items.find((a) => a.ges === "Administrativo")!;
    expect(admin.riskStatusDetails).toEqual([
      "Declaração de inexistência de riscos para o grupo todo: Profissional Fictícia, em 20/11/2026, sobre a fonte PGR Fictício (versão Revisão 2).",
    ]);
    expect(result.items.find((a) => a.ges === "Pintura")!.riskStatusDetails).toEqual([
      "Funções sem risco validado nem declaração de inexistência de riscos: Preparador Fictício.",
    ]);
    expect(result.items.find((a) => a.ges === "Manutenção")!.riskStatusDetails[1]).toBe(
      "Funções sem risco validado nem declaração de inexistência de riscos: Mecânico Fictício.",
    );
    expect(result.pendingGes.map((g) => [g.ges, g.status])).toEqual([
      ["Almoxarifado", "not_validated"],
      ["Manutenção", "incomplete"],
      ["Pintura", "incomplete"],
      ["Recepção", "awaiting_validation"],
    ]);
  });

  it("A: declaração para cada função do GES também vale; declaração antiga só com texto, não", () => {
    const allRoles = [
      declaration("d3", "g6", "Manutenção", "jr7", "Eletricista Fictício"),
      declaration("d4", "g6", "Manutenção", "jr8", "Mecânico Fictício"),
    ];
    expect(statusOf(annexes([sourceWithEverything], allRoles)).Manutenção).toBe(
      "absence_declared",
    );
    const legacy = [declaration("d5", "g5", "Almoxarifado", null, "Almoxarife Fictício")];
    expect(statusOf(annexes([sourceWithEverything], legacy)).Almoxarifado).toBe(
      "not_validated",
    );
  });

  it("A só vale na fonte vigente: fonte que mudou ou foi substituída não declara nada", () => {
    for (const changed of [
      { ...sourceWithEverything, freshness: "changed" as const },
      { ...sourceWithEverything, freshness: "unavailable" as const },
    ])
      expect(statusOf(annexes([changed], declarations)).Administrativo).toBe(
        "not_validated",
      );
    const superseded = { ...sourceWithEverything, superseded: true };
    expect(statusOf(annexes([superseded], declarations)).Administrativo).toBe(
      "no_source",
    );
  });

  it("E também quando o GES tem risco validado e risco pendente", () => {
    const mixed = {
      ...sourceWithEverything,
      risks: [...sourceWithEverything.risks, risk("r5", "pending", "g1", "Produção")],
    };
    const production = annexes([mixed], declarations).items.find(
      (a) => a.ges === "Produção",
    )!;
    expect(production.riskStatus).toBe("incomplete");
    expect(production.riskCategories).toHaveLength(1);
    expect(production.riskStatusDetails[0]).toMatch(
      /1 risco\(s\) .* aguardando a validação/,
    );
  });

  it("D: sem fonte de riscos, todos os GES ficam com a fonte ausente", () => {
    const result = annexes([], []);
    expect(new Set(result.items.map((a) => a.riskStatus))).toEqual(
      new Set(["no_source"]),
    );
    expect(result.items.every((a) => !a.noRisksText)).toBe(true);
  });

  it("sem o inventário informado (composição antiga), nenhum GES ganha a inexistência", () => {
    const result = pcmsoGesAnnexes({ structure, risks: [], planItems: [] });
    expect(new Set(result.items.map((a) => a.riskStatus))).toEqual(
      new Set(["not_validated"]),
    );
  });
});

function readinessInput(
  sources: ProposalSource[],
  gesRiskInventory: PcmsoReadinessInput["gesRiskInventory"],
): PcmsoReadinessInput {
  const proposal = buildExamProposal(sources);
  const ids = sources.flatMap((s) =>
    s.risks.filter((r) => r.status === "validated").map((r) => r.id),
  );
  return {
    companyId: "c1111111-1111-4111-8111-111111111111",
    company: {
      razaoSocial: "Empresa Fictícia Ltda",
      cnpj: "00000000000000",
      cnae: "0000-0",
      mainActivity: "Atividade fictícia",
      riskGrade: 2,
    },
    activeEmployees: 6,
    coordinator: { medicoName: "Dra. Fictícia", rqe: "1", rqeExceptionReason: null },
    proposal,
    usableRisks: usable(sources).map((r) => ({
      description: r.description,
      possibleInjuries: r.possibleInjuries,
    })),
    usableRiskIds: ids,
    activePhysicians: 1,
    examPlan: {
      approved: { version: 1, sourceIds: sources.map((s) => s.id), riskIds: ids },
      draftVersion: null,
    },
    interpretationCriteriaMissing: [],
    analyticalReport: { version: 1, periodStart: "2025-11-01", periodEnd: "2026-10-31" },
    gesRiskInventory,
  };
}

describe("conferência (readiness) com a situação por GES", () => {
  const inventory = (sources: ProposalSource[], decls: RiskAbsenceDeclarationView[]) =>
    annexes(sources, decls).items.map((a) => ({ ges: a.ges, status: a.riskStatus }));
  const codes = (r: ReturnType<typeof checkPcmsoReadiness>, severity: string) =>
    r.items.filter((i) => i.severity === severity).map((i) => i.code);

  it("B e E viram aviso próprio, C entra no aviso de pendentes; nenhum bloqueio muda", () => {
    const sources = [sourceWithEverything];
    const withInventory = checkPcmsoReadiness(
      readinessInput(sources, inventory(sources, declarations)),
    );
    const without = checkPcmsoReadiness(readinessInput(sources, null));
    expect(codes(withInventory, "blocking")).toEqual(codes(without, "blocking"));
    expect(codes(withInventory, "warning")).toEqual(
      expect.arrayContaining(["pending_risks", "ges_risk_inventory"]),
    );
    const item = withInventory.items.find((i) => i.code === "ges_risk_inventory")!;
    expect(item.message).toContain(
      "Inventário de riscos ainda não validado em 1 GES (sem risco validado e sem declaração de inexistência de riscos): Almoxarifado.",
    );
    expect(item.message).toContain("Avaliação de riscos incompleta em 2 GES");
    expect(item.message).toContain("Manutenção; Pintura");
    expect(item.message).not.toContain("Administrativo");
    expect(
      withInventory.items.find((i) => i.code === "pending_risks")!.message,
    ).toContain(
      "GES só com riscos aguardando validação (no PCMSO, como pendência, nunca como inexistência de riscos): Recepção.",
    );
  });

  it("D: a fonte ausente continua bloqueando, sem aviso por GES duplicado", () => {
    const result = checkPcmsoReadiness(readinessInput([], inventory([], [])));
    expect(codes(result, "blocking")).toEqual(["risk_source"]);
    expect(codes(result, "warning")).not.toContain("ges_risk_inventory");
  });

  it("sem risco validado na empresa, a inexistência declarada não afrouxa o bloqueio atual", () => {
    const onlyDeclared: ProposalSource = { ...sourceWithEverything, risks: [] };
    const result = checkPcmsoReadiness(
      readinessInput(
        [onlyDeclared],
        inventory([onlyDeclared], [declaration("d1", "g2", "Administrativo")]),
      ),
    );
    expect(codes(result, "blocking")).toContain("validated_risks");
  });
});

describe("documento (composição e PDF) nos casos A–E", () => {
  const options = {
    version: 1,
    contentSha256: "d".repeat(64),
    generatedAt: "2026-12-12T13:00:00.000Z",
  };
  const compose = (sources: ProposalSource[], decls: RiskAbsenceDeclarationView[]) =>
    composePcmso({
      cycleStart: "2026-12-01",
      company: {
        razaoSocial: "Empresa Fictícia Ltda",
        cnpj: "00000000000000",
        cnae: "0000-0",
        mainActivity: "Atividade fictícia",
        riskGrade: 2,
        activeEmployees: 0,
      },
      coordinator: {
        name: "Dra. Fictícia",
        crm: "00000",
        registrationUf: "XX",
        rqe: null,
        rqeExceptionReason: "Exceção fictícia",
        startsOn: "2026-01-01",
      },
      riskSources: sources.map((s) => ({
        id: s.id,
        kind: s.kind,
        origin: "PGR interno",
        title: s.title,
        version: s.version,
      })),
      risks: usable(sources),
      plan: {
        id: "p1",
        version: 1,
        approvedAt: "2026-11-30T12:00:00.000Z",
        approvedByName: "Dra. Fictícia",
        items: [],
      },
      examiners: [],
      interpretationCriteria: [],
      analyticalReport: null,
      pendingSections: [],
      structure,
      riskInventory: pcmsoRiskInventory(sources, decls),
    } satisfies PcmsoCompositionInput);
  const html = (sources: ProposalSource[], decls: RiskAbsenceDeclarationView[]) =>
    buildPcmsoPdfHtml(
      compose(sources, decls) as unknown as ArchivedPcmsoContent,
      options,
    );
  const annexHtml = (doc: string, name: string) => {
    const at = doc.indexOf(`GES: ${name}</h3>`);
    const end = doc.indexOf('<section class="annex"', at);
    return doc.slice(at, end === -1 ? doc.indexOf('id="assinatura"') : end);
  };

  it("cada anexo mostra a situação do GES; a inexistência só no caso A", () => {
    const doc = html([sourceWithEverything], declarations);
    const admin = annexHtml(doc, "Administrativo");
    expect(admin).toContain(`<strong>${NO_SPECIFIC_RISKS_TEXT}.</strong>`);
    expect(admin).toContain("Profissional Fictícia, em 20/11/2026");
    for (const [name, status] of [
      ["Almoxarifado", "not_validated"],
      ["Recepção", "awaiting_validation"],
      ["Pintura", "incomplete"],
      ["Manutenção", "incomplete"],
    ] as const) {
      const annex = annexHtml(doc, name);
      expect([name, annex.includes(NO_SPECIFIC_RISKS_TEXT)]).toEqual([name, false]);
      expect(annex).toContain(
        `<div class="risk-pending"><p><strong>${GES_RISK_STATUS_LABELS[status]}.</strong>`,
      );
    }
    // Pintura (E) mostra o risco validado e a pendência.
    expect(annexHtml(doc, "Pintura")).toContain("Risco fictício r3");
    // A situação aparece também na seção de riscos e nas pendências do documento.
    expect(doc).toContain("<h3>Situação do inventário de riscos por GES</h3>");
    const pending = doc.slice(doc.indexOf('id="pendencias"'), doc.indexOf('id="anexos"'));
    expect(pending).toContain(
      "<li><strong>Almoxarifado</strong>: Inventário de riscos do GES ainda não validado.</li>",
    );
    expect(pending).toContain(
      "<li><strong>Recepção</strong>: Riscos do GES aguardando validação técnica.</li>",
    );
    expect(pending).not.toContain("Administrativo");
  });

  it("sem risco validado e sem declaração (B): nenhuma frase de inexistência no documento", () => {
    const empty: ProposalSource = { ...sourceWithEverything, risks: [] };
    const doc = html([empty], []);
    expect(doc).not.toContain(NO_SPECIFIC_RISKS_TEXT);
    expect(doc).toContain("Isso não comprova a inexistência de riscos");
    expect(doc).toContain(GES_RISK_STATUS_LABELS.not_validated);
  });

  it("D: fonte ausente em todos os anexos, sem inexistência", () => {
    const doc = html([], []);
    expect(doc).not.toContain(NO_SPECIFIC_RISKS_TEXT);
    expect(annexHtml(doc, "Produção")).toContain(
      `<strong>${GES_RISK_STATUS_LABELS.no_source}.</strong>`,
    );
  });

  it("todos os GES com a inexistência declarada: a seção de riscos não se aplica", () => {
    const empty: ProposalSource = { ...sourceWithEverything, risks: [] };
    const doc = html(
      [empty],
      GROUPS.map((g) => declaration(`d-${g.id}`, g.id, g.name)),
    );
    expect(doc).toContain(
      "Inexistência de riscos ocupacionais específicos declarada formalmente para todos os GES do programa",
    );
    expect(doc).not.toContain('class="risk-pending"');
  });
});
