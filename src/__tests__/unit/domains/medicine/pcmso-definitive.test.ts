/**
 * PCMSO definitivo (conteúdo v7): seções montadas só de dados do sistema. Anexos por GES (com e
 * sem risco), efetivo com divergência, controle de revisões, guarda de 240 meses, cronograma anual
 * de ações, identificação e a estrutura completa do PDF, sem conteúdo antigo revogado. Fictício.
 */
import {
  composePcmso,
  type PcmsoCompositionInput,
} from "@/shared/domains/medicine/pcmso-composition";
import {
  cycleMonths,
  formatCompanyAddress,
  headcountReconciliationProblems,
  NO_SPECIFIC_RISKS_TEXT,
  pcmsoAnnualActionSchedule,
  pcmsoGesAnnexes,
  pcmsoHeadcount,
  pcmsoRevisionHistory,
  type PcmsoStructureSources,
  type PcmsoWorkforceEmployee,
} from "@/shared/domains/medicine/pcmso-definitive";
import {
  buildPcmsoPdfHeaderHtml,
  buildPcmsoPdfHtml,
  pcmsoPdfPage,
  pcmsoTocAnchorIds,
  type ArchivedPcmsoContent,
} from "@/shared/domains/medicine/pcmso-pdf-template";
import { PCMSO_TEXT_BLOCKS } from "@/shared/domains/medicine/pcmso-text-template";

const structure: PcmsoStructureSources = {
  workUnits: [
    {
      name: "Unidade Fictícia Sede",
      type: "branch",
      status: "active",
      city: "Cidade Exemplo",
      state: "XX",
    },
  ],
  ges: [
    { id: "g1", name: "Produção", workUnitName: "Unidade Fictícia Sede" },
    { id: "g2", name: "Administrativo", workUnitName: "Unidade Fictícia Sede" },
  ],
  gesJobRoles: [
    {
      gesId: "g1",
      jobRoleTitle: "Operador Fictício",
      workerCount: 2,
      workSchedule: "Seg a sex, 07h às 16h",
    },
    {
      gesId: "g2",
      jobRoleTitle: "Assistente Fictício",
      workerCount: 1,
      workSchedule: null,
    },
  ],
};

const pdfOptions = {
  version: 4,
  contentSha256: "c".repeat(64),
  generatedAt: "2026-12-12T13:00:00.000Z",
};

const risks = [
  {
    exposureGroup: "Produção",
    jobRole: "",
    description: "Ruído fictício",
    agentType: "physical",
    possibleInjuries: "Agravo fictício A",
  },
  {
    exposureGroup: "Produção",
    jobRole: "Operador Fictício",
    description: "Postura fictícia",
    agentType: "ergonomic",
    possibleInjuries: null,
  },
];

const planItems = [
  {
    exposureGroup: "Produção",
    jobRole: "",
    procedureCode: "0295",
    otherDescription: null,
    decision: "kept" as const,
    examTypes: ["admissional", "periodic", "dismissal"] as const,
    periodicityMonths: 12,
  },
  {
    exposureGroup: "Produção",
    jobRole: "",
    procedureCode: "0281",
    otherDescription: null,
    decision: "kept" as const,
    examTypes: ["admissional", "periodic"] as const,
    periodicityMonths: 12,
  },
  {
    exposureGroup: "Produção",
    jobRole: "",
    procedureCode: "0693",
    otherDescription: null,
    decision: "removed" as const,
    examTypes: ["periodic"] as const,
    periodicityMonths: 12,
  },
];

describe("anexos por GES", () => {
  it("GES com risco: categorias na ordem do PGR-e, agravo e exames do plano por tipo", () => {
    const { items } = pcmsoGesAnnexes({ structure, risks, planItems });
    const production = items.find((a) => a.ges === "Produção")!;
    expect(production.unit).toBe("Unidade Fictícia Sede");
    expect(production.noRisks).toBe(false);
    expect("noRisksText" in production).toBe(false);
    expect(production.jobRoles).toEqual(["Operador Fictício"]);
    expect(production.riskCategories.map((c) => c.label)).toEqual([
      "Físico",
      "Ergonômico",
    ]);
    expect(production.riskCategories[1].risks[0]).toEqual({
      description: "Postura fictícia",
      jobRoles: "Operador Fictício",
      possibleInjuries: null,
    });
    // Risco sem função no PGR vale para todas as funções do GES.
    expect(production.riskCategories[0].risks[0].jobRoles).toBeNull();
    expect(
      production.exams.map((t) => [t.label, t.procedures.map((p) => p.procedureCode)]),
    ).toEqual([
      ["Admissional", ["0281", "0295"]],
      ["Periódico", ["0281", "0295"]],
      ["Demissional", ["0295"]],
    ]);
    expect(production.exams[1].procedures[0]).toMatchObject({
      periodicity: "A cada 12 meses",
      jobRoles: "Todas as funções do GES",
    });
    // Item retirado pelo coordenador nunca entra.
    expect(JSON.stringify(production)).not.toContain("0693");
  });

  it("mesmo risco em várias funções do GES vira uma linha com as funções", () => {
    const repeated = ["Operador Fictício", "Auxiliar Fictício"].map((jobRole) => ({
      exposureGroup: "Produção",
      jobRole,
      description: "Ruído fictício",
      agentType: "physical",
      possibleInjuries: "Agravo fictício A",
    }));
    const { items } = pcmsoGesAnnexes({ structure, risks: repeated, planItems });
    const physical = items.find((a) => a.ges === "Produção")!.riskCategories[0];
    expect(physical.risks).toEqual([
      {
        description: "Ruído fictício",
        jobRoles: "Auxiliar Fictício; Operador Fictício",
        possibleInjuries: "Agravo fictício A",
      },
    ]);
  });

  it("GES sem risco validado nem declaração: pendência, não inexistência; nenhum exame presumido", () => {
    const { items } = pcmsoGesAnnexes({ structure, risks, planItems });
    const admin = items.find((a) => a.ges === "Administrativo")!;
    expect(admin.noRisks).toBe(true);
    // A falta de risco validado, sozinha, não vira inexistência (casos A–E em pcmso-risk-inventory).
    expect(admin.noRisksText).toBeUndefined();
    expect(admin.riskStatus).toBe("not_validated");
    expect(NO_SPECIFIC_RISKS_TEXT).toBe(
      "Inexistência de riscos ocupacionais específicos",
    );
    expect(admin.riskCategories).toEqual([]);
    expect(admin.exams).toEqual([]);
    expect(admin.noExamsNote).toMatch(/nenhum exame é presumido/);
    expect(admin.jobRoles).toEqual(["Assistente Fictício"]);
  });

  it("GES só do PGR externo (sem cadastro) também ganha quadro; sem estrutura não quebra", () => {
    const { items } = pcmsoGesAnnexes({
      structure: null,
      risks: [{ ...risks[0], exposureGroup: "GES Externo Fictício" }],
      planItems: [],
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      ges: "GES Externo Fictício",
      unit: null,
      source: expect.stringMatching(/sem cadastro na estrutura/),
      noRisks: false,
    });
  });
});

describe("efetivo, revisões e cronograma anual", () => {
  it("efetivo previsto × ativos, com as diferenças apontadas e sem ajuste", () => {
    const h = pcmsoHeadcount({
      structure,
      scheduleEmployees: [
        { gesName: "Produção", jobRoleTitle: "Operador Fictício" },
        { gesName: "Produção", jobRoleTitle: "Operador Fictício" },
        { gesName: "Administrativo", jobRoleTitle: "Outra Função Fictícia" },
        { gesName: null, jobRoleTitle: null },
      ],
    });
    expect(h.rows.map((r) => [r.ges, r.jobRole, r.planned, r.active])).toEqual([
      ["Administrativo", "Assistente Fictício", 1, 0],
      ["Administrativo", "Outra Função Fictícia", null, 1],
      ["Produção", "Operador Fictício", 2, 2],
    ]);
    expect(h.totalPlanned).toBe(3);
    expect(h.totalActive).toBe(4);
    // Sem a lista do cadastro, afastados não são conhecidos: "—", nunca zero inventado.
    expect(h.totalOnLeave).toBeNull();
    expect(h.total).toBeNull();
    expect(h.withoutGes).toBe(1);
    expect(h.divergences).toEqual([
      "Efetivo previsto na estrutura do PGR: 3; empregados no cadastro de trabalhadores: 4 ativo(s).",
      "Administrativo · Assistente Fictício: 1 previsto(s) na estrutura do PGR e 0 no cadastro de trabalhadores (ativos).",
      "Administrativo · Outra Função Fictícia: 1 empregado(s) no cadastro sem a função vinculada ao GES na estrutura do PGR.",
      "1 empregado(s) sem GES ou sem função no cadastro: não entram na distribuição por GES e função nem no previsto do PGR.",
    ]);
    expect(headcountReconciliationProblems(h)).toEqual([]);
    // Sem cronograma (sem trabalhadores carregados): ativos "—", nada de zero inventado.
    const noEmployees = pcmsoHeadcount({ structure, scheduleEmployees: null });
    expect(noEmployees.totalActive).toBeNull();
    expect(noEmployees.rows.every((r) => r.active === null)).toBe(true);
    expect(noEmployees.divergences).toEqual([]);
  });

  const workforce = (
    list: [string, string | null, string | null][],
  ): PcmsoWorkforceEmployee[] =>
    list.map(([status, gesName, jobRoleTitle]) => ({
      status: status as "active" | "on_leave",
      gesName,
      jobRoleTitle,
      workUnitName: gesName ? "Unidade Fictícia Sede" : null,
    }));

  it("efetivo reconciliável: total, ativos, afastados, unidade, GES/função e sem classificação, com fonte e data", () => {
    const h = pcmsoHeadcount({
      structure: {
        ...structure,
        employees: workforce([
          ["active", "Produção", "Operador Fictício"],
          ["on_leave", "Produção", "Operador Fictício"],
          ["active", "Administrativo", "Assistente Fictício"],
          ["active", null, null],
          ["on_leave", "Administrativo", null],
        ]),
      },
      scheduleEmployees: null,
      characterizationCount: 5,
      scheduleActiveCount: 3,
      referenceDate: "2026-12-01",
    });
    expect([h.total, h.totalActive, h.totalOnLeave, h.totalPlanned]).toEqual([
      5, 3, 2, 3,
    ]);
    expect(h.byUnit).toEqual([
      { unit: "Unidade Fictícia Sede", active: 2, onLeave: 2 },
      { unit: "Sem unidade identificada (trabalhador sem GES)", active: 1, onLeave: 0 },
    ]);
    expect(h.rows.map((r) => [r.ges, r.jobRole, r.planned, r.active, r.onLeave])).toEqual(
      [
        ["Administrativo", "Assistente Fictício", 1, 1, 0],
        ["Produção", "Operador Fictício", 2, 1, 1],
      ],
    );
    expect(h.unclassified).toEqual({
      withoutGes: { active: 1, onLeave: 0 },
      withoutJobRole: { active: 0, onLeave: 1 },
    });
    // Cada número com a fonte e a data de referência.
    expect(h.sources.map((s) => [s.key, s.value, s.referenceDate])).toEqual([
      ["total", 5, "2026-12-01"],
      ["active", 3, "2026-12-01"],
      ["on_leave", 2, "2026-12-01"],
      ["unclassified", 2, "2026-12-01"],
      ["planned", 3, "2026-12-01"],
      ["characterization", 5, "2026-12-01"],
      ["schedule", 3, "2026-12-01"],
    ]);
    expect(h.sources.every((s) => s.source.length > 0)).toBe(true);
    // Previsto (3) ≠ cadastro (5): as duas fontes aparecem e a divergência é sinalizada.
    expect(h.divergences[0]).toBe(
      "Efetivo previsto na estrutura do PGR: 3; empregados no cadastro de trabalhadores: 5 (ativos e afastados).",
    );
    expect(headcountReconciliationProblems(h)).toEqual([]);
  });

  it("caracterização divergente da contagem (ex.: 184 × 26) é mostrada e sinalizada, nunca ajustada", () => {
    const list = workforce(
      Array.from({ length: 26 }, () => ["active", "Produção", "Operador Fictício"]),
    );
    const h = pcmsoHeadcount({
      structure: { ...structure, employees: list },
      scheduleEmployees: null,
      characterizationCount: 184,
      scheduleActiveCount: 26,
      referenceDate: "2026-12-01",
    });
    expect(h.total).toBe(26);
    expect(h.sources.find((s) => s.key === "characterization")?.value).toBe(184);
    expect(h.divergences).toContain(
      "Caracterização da empresa: 184 empregado(s) ativos e afastados; cadastro de trabalhadores lido para o efetivo: 26. Os dois números são mostrados; nenhum foi ajustado.",
    );
    expect(headcountReconciliationProblems(h)).toEqual([]);
    // Sem a sinalização, a conferência acusa: valor cadastral divergente da contagem.
    expect(
      headcountReconciliationProblems({
        ...h,
        divergences: h.divergences.filter((d) => !d.startsWith("Caracterização")),
      }),
    ).toEqual(["Caracterização (184) diverge do cadastro (26) sem sinalização."]);
    // Totais que não fecham entre as seções também são acusados.
    expect(
      headcountReconciliationProblems({
        ...h,
        rows: h.rows.map((r) => ({ ...r, active: (r.active ?? 0) + 1 })),
        byUnit: [],
      }),
    ).toEqual([
      "Ativos por GES e função (28) não fecham com o total de ativos (26).",
      "Ativos por unidade (0) não fecham com o total de ativos (26).",
    ]);
  });

  it("documento composto: caracterização, efetivo e cronograma fecham ou mostram as duas fontes", () => {
    const employees = [
      ["e1", "Produção", "Operador Fictício"],
      ["e2", "Produção", "Operador Fictício"],
      ["e3", "Administrativo", "Assistente Fictício"],
    ].map(([id, gesName, jobRoleTitle]) => ({
      id,
      name: `Trabalhador ${id} (EXEMPLO)`,
      status: "active",
      gesId: null,
      gesName,
      jobRoleTitle,
      admissionDate: "2025-01-01",
    }));
    const compose = (activeEmployees: number) =>
      composePcmso(
        input({
          company: { ...input().company, activeEmployees },
          structure: {
            ...structure,
            employees: [
              ...workforce(employees.map((e) => ["active", e.gesName, e.jobRoleTitle])),
              ...workforce([["on_leave", "Produção", "Operador Fictício"]]),
            ],
          },
          scheduleSources: {
            companyId: "c1",
            today: "2026-12-01",
            employees,
            examsByEmployee: {},
          },
        }),
      );
    const coherent = compose(4);
    expect(headcountReconciliationProblems(coherent.headcount!)).toEqual([]);
    expect(
      coherent.headcount!.divergences.some((d) => d.startsWith("Caracterização")),
    ).toBe(false);
    const html = buildPcmsoPdfHtml(
      coherent as unknown as ArchivedPcmsoContent,
      pdfOptions,
    );
    expect(html).toContain(
      "4 (3 ativo(s) e 1 afastado(s)); fonte: cadastro de trabalhadores em 01/12/2026",
    );
    expect(html).toContain("<h3>Reconciliação do efetivo</h3>");
    expect(html).toContain("<h3>Distribuição por unidade</h3>");
    expect(html).not.toContain("Divergência: a contagem da caracterização");
    // Fixture incoerente (como a amostra antiga): o documento mostra os dois números e sinaliza.
    const incoherent = compose(184);
    expect(headcountReconciliationProblems(incoherent.headcount!)).toEqual([]);
    const bad = buildPcmsoPdfHtml(
      incoherent as unknown as ArchivedPcmsoContent,
      pdfOptions,
    );
    expect(bad).toContain(
      "Divergência: a contagem da caracterização registra 184 empregado(s).",
    );
    expect(bad).toContain(
      "Caracterização da empresa: 184 empregado(s) ativos e afastados",
    );
  });

  it("controle de revisões a partir dos PCMSOs assinados", () => {
    const history = pcmsoRevisionHistory([
      {
        previewVersion: 1,
        signedOn: "2026-01-10",
        signerName: "Dra. Fictícia",
        signerRegistration: "00001",
        signerUf: "XX",
        replacesId: null,
        changeKind: null,
        replaceReason: null,
      },
      {
        previewVersion: 3,
        signedOn: "2026-06-10",
        signerName: "Dra. Fictícia",
        signerRegistration: "00001",
        signerUf: "XX",
        replacesId: "x",
        changeKind: "clinical_revision",
        replaceReason: "Risco novo no PGR (fictício).",
      },
    ]);
    expect(history.items.map((i) => i.nature)).toEqual([
      "Emissão",
      "Revisão clínica do programa (riscos, exames ou periodicidade)",
    ]);
    expect(history.items[1]).toMatchObject({
      reason: "Risco novo no PGR (fictício).",
      signer: "Dra. Fictícia · CRM 00001/XX",
    });
    expect(pcmsoRevisionHistory([]).items).toEqual([]);
  });

  it("cronograma anual: meses do ciclo, periódicos por mês, campanhas e próximo relatório", () => {
    const cycle = { start: "2026-11-15", end: "2027-11-14" };
    expect(cycleMonths(cycle).map((m) => m.label)).toEqual([
      "11/26",
      "12/26",
      "01/27",
      "02/27",
      "03/27",
      "04/27",
      "05/27",
      "06/27",
      "07/27",
      "08/27",
      "09/27",
      "10/27",
      "11/27",
    ]);
    const schedule = pcmsoAnnualActionSchedule({
      cycle: { start: "2026-11-01", end: "2027-10-31" },
      scheduleRows: [
        {
          kind: "planned",
          status: "in_cycle",
          dueMonth: "2027-03",
          examTypes: ["periodic"],
        },
        {
          kind: "planned",
          status: "in_cycle",
          dueMonth: "2027-03",
          examTypes: ["periodic"],
        },
        {
          kind: "planned",
          status: "overdue",
          dueMonth: "2026-11",
          examTypes: ["periodic"],
        },
        {
          kind: "on_demand",
          status: "on_demand",
          dueMonth: null,
          examTypes: ["dismissal"],
        },
      ],
      campaigns: [
        {
          theme: "Campanha fictícia",
          periodStart: "2027-01-10",
          periodEnd: "2027-02-05",
          responsibleName: "Responsável fictício",
          statusLabel: "Planejada",
        },
      ],
      lastFinalizedReportPeriodEnd: "2026-05-31",
    });
    expect(schedule.months).toHaveLength(12);
    const periodic = schedule.rows[0];
    expect(periodic.cells![4]).toBe("2");
    expect(periodic.cells!.filter(Boolean)).toEqual(["2"]);
    expect(schedule.overdueNote).toMatch(/^1 exame\(s\) periódico\(s\) já atrasado/);
    const campaign = schedule.rows.find(
      (r) => r.action === "Campanha: Campanha fictícia",
    )!;
    expect(campaign.cells).toEqual(["", "", "P", "P", "", "", "", "", "", "", "", ""]);
    expect(campaign.status).toBe("Planejada");
    const report = schedule.rows.find((r) => r.action.startsWith("Relatório analítico"))!;
    // Fim do último período (31/05/2026) + 12 meses = 05/2027, 7º mês do ciclo.
    expect(report.cells!.indexOf("P")).toBe(6);
    // Sem relatório finalizado: "a definir", sem mês inventado.
    const none = pcmsoAnnualActionSchedule({
      cycle: { start: "2026-11-01", end: "2027-10-31" },
      scheduleRows: null,
      campaigns: [],
      lastFinalizedReportPeriodEnd: null,
    });
    expect(none.rows[0]).toMatchObject({
      cells: null,
      text: expect.stringMatching(/^Sem dado/),
    });
    expect(
      none.rows.find((r) => r.action.startsWith("Relatório analítico")),
    ).toMatchObject({
      cells: null,
      text: "A definir: nenhum relatório analítico finalizado",
    });
  });

  it("D1 (NOB-110): admissional atrasado ou previsto não conta como exame periódico", () => {
    const schedule = pcmsoAnnualActionSchedule({
      cycle: { start: "2026-11-01", end: "2027-10-31" },
      scheduleRows: [
        {
          kind: "planned",
          status: "in_cycle",
          dueMonth: "2027-03",
          examTypes: ["periodic"],
        },
        {
          kind: "planned",
          status: "in_cycle",
          dueMonth: "2027-03",
          examTypes: ["admissional"],
        },
        {
          kind: "planned",
          status: "in_cycle",
          dueMonth: "2027-04",
          examTypes: ["admissional"],
        },
        {
          kind: "planned",
          status: "overdue",
          dueMonth: "2026-11",
          examTypes: ["periodic"],
        },
        {
          kind: "planned",
          status: "overdue",
          dueMonth: "2026-10",
          examTypes: ["admissional"],
        },
        {
          kind: "planned",
          status: "overdue",
          dueMonth: "2026-09",
          examTypes: ["admissional"],
        },
      ],
      campaigns: [],
      lastFinalizedReportPeriodEnd: null,
    });
    const periodic = schedule.rows[0];
    expect(periodic.action).toBe("Exames periódicos (cronograma nominal)");
    expect(periodic.cells!.filter(Boolean)).toEqual(["1"]);
    expect(periodic.cells![4]).toBe("1");
    expect(schedule.overdueNote).toMatch(/^1 exame\(s\) periódico\(s\) já atrasado/);
    // Só admissional (nenhum periódico): sem contagem nem nota de periódico atrasado.
    const onlyAdmissional = pcmsoAnnualActionSchedule({
      cycle: { start: "2026-11-01", end: "2027-10-31" },
      scheduleRows: [
        {
          kind: "planned",
          status: "overdue",
          dueMonth: "2026-10",
          examTypes: ["admissional"],
        },
        {
          kind: "planned",
          status: "in_cycle",
          dueMonth: "2027-01",
          examTypes: ["admissional"],
        },
      ],
      campaigns: [],
      lastFinalizedReportPeriodEnd: null,
    });
    expect(onlyAdmissional.overdueNote).toBeNull();
    expect(onlyAdmissional.rows[0].cells?.some(Boolean) ?? false).toBe(false);
  });

  it("endereço em uma linha; nada cadastrado vira null", () => {
    expect(
      formatCompanyAddress({
        street: "Rua Fictícia",
        number: "100",
        complement: "Sala 1",
        district: "Bairro Exemplo",
        city: "Cidade Exemplo",
        state: "XX",
        zipCode: "00000000",
      }),
    ).toBe(
      "Rua Fictícia, 100 — Sala 1 · Bairro Exemplo · Cidade Exemplo/XX · CEP 00000-000",
    );
    expect(
      formatCompanyAddress({
        street: " ",
        number: null,
        complement: null,
        district: null,
        city: null,
        state: null,
        zipCode: null,
      }),
    ).toBeNull();
  });
});

function input(overrides: Partial<PcmsoCompositionInput> = {}): PcmsoCompositionInput {
  return {
    cycleStart: "2026-11-01",
    company: {
      razaoSocial: "Empresa Fictícia Exemplo Ltda",
      cnpj: "00000000000000",
      cnae: "0000-0",
      mainActivity: "Atividade fictícia",
      riskGrade: 3,
      activeEmployees: 3,
    },
    coordinator: {
      name: "Dra. Coordenadora Fictícia",
      crm: "00001",
      registrationUf: "XX",
      rqe: "00002",
      rqeExceptionReason: null,
      startsOn: "2026-01-01",
    },
    riskSources: [
      {
        id: "s1",
        kind: "internal",
        origin: "PGR interno",
        title: "PGR fictício",
        version: "1",
      },
    ],
    risks,
    plan: {
      id: "p1",
      version: 1,
      approvedAt: "2026-10-30T12:00:00.000Z",
      approvedByName: "Dra. Coordenadora Fictícia",
      items: planItems.map((i) => ({
        ...i,
        periodicity: "Anual",
        origin: "suggested" as const,
      })),
    },
    examiners: [],
    interpretationCriteria: [],
    analyticalReport: null,
    pendingSections: [],
    structure,
    identification: {
      nomeFantasia: "Fictícia",
      phone: null,
      address: null,
    },
    signedRevisions: [],
    ...overrides,
  };
}

describe("PDF do PCMSO definitivo (v7; conteúdo atual v8)", () => {
  const options = {
    version: 4,
    contentSha256: "c".repeat(64),
    generatedAt: "2026-12-12T13:00:00.000Z",
  };
  const content = () => composePcmso(input()) as unknown as ArchivedPcmsoContent;

  it("estrutura-alvo completa, na ordem, com sumário ligado às seções", () => {
    const html = buildPcmsoPdfHtml(content(), options);
    const order = [
      'id="identificacao"',
      'id="revisoes"',
      '<nav class="toc">',
      ">1. Introdução</h2>",
      ">2. Objetivos</h2>",
      ">3. Abrangência</h2>",
      ">4. Referências normativas</h2>",
      ">5. Caracterização da empresa</h2>",
      ">6. CNAE e grau de risco</h2>",
      ">7. Unidades e estabelecimentos</h2>",
      ">8. Jornadas de trabalho</h2>",
      ">9. Efetivo por função e GES</h2>",
      ">10. Riscos ocupacionais</h2>",
      ">11. Possíveis agravos à saúde</h2>",
      ">12. Ações preventivas</h2>",
      ">13. Planejamento dos exames</h2>",
      ">14. Critérios de interpretação</h2>",
      ">15. Condutas</h2>",
      ">16. Atividades críticas e aptidões específicas</h2>",
      ">17. Programa anual de ações de saúde</h2>",
      // v8 (F5b): o plano de ações do ciclo (5W1H) entra depois do programa anual.
      ">18. Plano de ações do ciclo (5W1H)</h2>",
      ">19. Campanhas de saúde</h2>",
      ">20. Imunização ligada a riscos ocupacionais</h2>",
      ">21. Ações educativas</h2>",
      ">22. Visitas e inspeções aos locais de trabalho</h2>",
      ">23. Primeiros socorros e encaminhamentos</h2>",
      ">24. Guarda da documentação e sigilo</h2>",
      ">25. Responsabilidades</h2>",
      ">26. Profissionais</h2>",
      ">27. Cronograma nominal de exames</h2>",
      ">28. Cronograma anual de ações</h2>",
      ">29. Considerações finais</h2>",
      ">30. Relatório analítico</h2>",
      ">31. Pendências</h2>",
      ">32. Anexos por GES</h2>",
      ">33. Validação e assinatura do médico responsável</h2>",
      ">34. Ciência da organização</h2>",
    ];
    let last = -1;
    for (const marker of order) {
      const at = html.indexOf(marker);
      expect([marker, at > last]).toEqual([marker, true]);
      last = at;
    }
    expect(html).toContain('<a href="#anexo-1">Anexo I.1 — GES: Administrativo</a>');
    expect(html).toContain('<a href="#imunizacao">');
    // Todos os blocos do texto-base têm lugar: nada cai em "Textos complementares".
    expect(html).not.toContain("Textos complementares");
    for (const block of PCMSO_TEXT_BLOCKS)
      expect(html).toContain(block.defaultBody.slice(0, 40).replace(/"/g, "&quot;"));
    expect(pcmsoPdfPage(content()).marginTop).toBe("0.8");
    expect(buildPcmsoPdfHeaderHtml(content(), options)).toContain(
      'Página <span class="pageNumber">',
    );
  });

  it("sumário: sem páginas na primeira passagem; com as páginas lidas do PDF na segunda", () => {
    const ids = pcmsoTocAnchorIds(content());
    expect(ids.slice(0, 3)).toEqual(["identificacao", "revisoes", "introducao"]);
    expect(ids.slice(-5)).toEqual([
      "anexos",
      "anexo-1",
      "anexo-2",
      "assinatura",
      "ciencia",
    ]);
    expect(buildPcmsoPdfHtml(content(), options)).toContain(
      '<a href="#introducao"><span class="n">1.</span> Introdução</a><span class="pg"></span>',
    );
    const tocPages = Object.fromEntries(ids.map((id, index) => [id, index + 2]));
    const html = buildPcmsoPdfHtml(content(), { ...options, tocPages });
    expect(html).toContain(
      '<a href="#introducao"><span class="n">1.</span> Introdução</a><span class="pg">4</span>',
    );
    expect(html).toContain(`<span class="pg">${ids.length + 1}</span></li>`);
    // Prévias antigas não têm sumário numerado.
    expect(
      pcmsoTocAnchorIds({ ...content(), schemaVersion: 6 } as ArchivedPcmsoContent),
    ).toEqual([]);
  });

  it("anexo do GES sem risco validado mostra a pendência (sem inexistência); o com risco traz categorias e exames", () => {
    const html = buildPcmsoPdfHtml(content(), options);
    const admin = html.slice(html.indexOf('id="anexo-1"'), html.indexOf('id="anexo-2"'));
    expect(admin).toContain("GES: Administrativo");
    expect(admin).not.toContain("Inexistência");
    expect(admin).toContain(
      "<strong>Inventário de riscos do GES ainda não validado.</strong>",
    );
    expect(admin).toContain("Sem exame no plano aprovado para este GES");
    const production = html.slice(
      html.indexOf('id="anexo-2"'),
      html.indexOf('id="assinatura"'),
    );
    expect(production).toContain("GES: Produção");
    expect(production).not.toContain("Inexistência");
    expect(production).toContain("<td>Físico</td><td>Ruído fictício");
    expect(production).toContain("<td>Periódico</td><td><strong>0281</strong>");
    expect(production).toContain("A cada 12 meses");
  });

  it("sem dado e não se aplica em vez de conteúdo presumido; guarda de 240 meses", () => {
    const html = buildPcmsoPdfHtml(content(), options);
    expect(html).toMatch(/Endereço<\/td><td><span class="muted">sem dado/);
    expect(html).toContain("primeira emissão");
    expect(html).toMatch(
      /Não se aplica\.<\/strong> O plano de exames aprovado não declara/,
    );
    expect(html).toContain("no mínimo 240 meses (20 anos) após o desligamento");
    expect(html).toContain("não é transmitido ao Ministério da Saúde");
    // Ciência da organização em seção própria, separada da assinatura e da responsabilidade
    // médica, e sem substituir a assinatura do médico responsável.
    const signature = html.slice(
      html.indexOf('id="assinatura"'),
      html.indexOf('id="ciencia"'),
    );
    const ack = html.slice(html.indexOf('id="ciencia"'));
    expect(signature).toContain("Médico responsável pelo PCMSO — assinatura");
    expect(signature).not.toContain("Representante da organização");
    expect(ack).toContain("Representante da organização — ciência");
    expect(ack).toContain("não substitui a assinatura do médico responsável");
    expect(ack).not.toContain("Médico responsável pelo PCMSO — assinatura");
  });

  it("não reproduz conteúdo revogado do modelo antigo (PPRA, semestral, RH, duas vias...)", () => {
    const html = buildPcmsoPdfHtml(content(), options).toLowerCase();
    for (const forbidden of [
      "ppra",
      "semestral",
      "duas vias",
      "psiquiátric",
      "realocação",
      "recursos humanos",
      " rh ",
      "antitetânica",
      "febre amarela",
      "pós-parto",
      "gse",
      "portaria nº 24",
      "3.214",
    ])
      expect([forbidden, html.includes(forbidden)]).toEqual([forbidden, false]);
  });
});
