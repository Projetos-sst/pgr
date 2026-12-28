/**
 * Composição do PCMSO (NOB-151): só exames mantidos no plano aprovado, riscos com agravos por
 * grupo, vigência de 12 meses, aviso de prévia, seções pendentes e hash estável. Fictício.
 */
import {
  composePcmso,
  pcmsoContentHash,
  pcmsoGenerationSchema,
  stableStringify,
  type PcmsoCompositionInput,
} from "@/shared/domains/medicine/pcmso-composition";
import {
  getPcmsoTextBlock,
  PCMSO_HEALTH_ACTIONS_DEFAULT_BEFORE_CAMPAIGNS,
  PCMSO_TEXT_BLOCKS,
  PCMSO_TEXT_TEMPLATE_VERSION,
  pcmsoTextSha256,
} from "@/shared/domains/medicine/pcmso-text-template";

function input(overrides: Partial<PcmsoCompositionInput> = {}): PcmsoCompositionInput {
  return {
    cycleStart: "2026-11-01",
    company: {
      razaoSocial: "Empresa Fictícia",
      cnpj: "11222333000181",
      cnae: "4120-4",
      mainActivity: "Construção",
      riskGrade: 3,
      activeEmployees: 10,
    },
    coordinator: {
      name: "Dra. Fictícia",
      crm: "123",
      registrationUf: "MA",
      rqe: "456",
      rqeExceptionReason: null,
      startsOn: "2026-01-01",
    },
    riskSources: [
      {
        id: "s1",
        kind: "internal",
        origin: "PGR interno",
        title: "PGR",
        version: "Revisão 1",
      },
    ],
    risks: [
      {
        exposureGroup: "Produção",
        jobRole: "",
        description: "Ruído",
        agentType: "physical",
        possibleInjuries: "PAIR",
      },
      {
        exposureGroup: "Administrativo",
        jobRole: "",
        description: "Postura",
        agentType: "ergonomic",
        possibleInjuries: null,
      },
    ],
    plan: {
      id: "p1",
      version: 2,
      approvedAt: "2026-10-30T12:00:00.000Z",
      approvedByName: "Dra. Fictícia",
      items: [
        {
          exposureGroup: "Produção",
          jobRole: "",
          procedureCode: "0281",
          otherDescription: null,
          decision: "kept",
          periodicity: "Anual",
          origin: "suggested",
        },
        {
          exposureGroup: "Produção",
          jobRole: "",
          procedureCode: "1057",
          otherDescription: null,
          decision: "removed",
          periodicity: "Bienal",
          origin: "suggested",
        },
        {
          exposureGroup: "Produção",
          jobRole: "",
          procedureCode: "9999",
          otherDescription: "Exame fictício",
          decision: "kept",
          periodicity: "Semestral",
          origin: "added",
        },
      ],
    },
    examiners: [{ name: "Dr. Examinador", registration: "CRM 789/MA" }],
    interpretationCriteria: [],
    analyticalReport: null,
    pendingSections: [
      {
        code: "clinics",
        severity: "not_available",
        message: "Clínicas ainda sem cadastro.",
        reference: "MED-08",
        href: null,
      },
    ],
    ...overrides,
  };
}

describe("composePcmso", () => {
  it("só exames mantidos; 9999 usa a descrição; grupos com riscos e agravos", () => {
    const content = composePcmso(input());
    const production = content.groups.find((g) => g.exposureGroup === "Produção")!;
    expect(production.exams.map((e) => [e.procedureCode, e.description])).toEqual([
      ["0281", "Audiometria tonal ocupacional"],
      ["9999", "Exame fictício"],
    ]);
    expect(production.risks).toEqual([
      { description: "Ruído", agentType: "physical", possibleInjuries: "PAIR" },
    ]);
    const admin = content.groups.find((g) => g.exposureGroup === "Administrativo")!;
    expect(admin.exams).toEqual([]);
  });

  it("vigência de 12 meses a partir da data-base, aviso de prévia e seções pendentes", () => {
    const content = composePcmso(input());
    expect(content.planningCycle).toMatchObject({
      start: "2026-11-01",
      end: "2027-10-31",
    });
    expect(content.status).toBe("preview");
    expect(content.notice).toMatch(/PRÉVIA/);
    expect(content.pendingSections).toEqual([
      { code: "clinics", message: "Clínicas ainda sem cadastro.", reference: "MED-08" },
    ]);
    expect(composePcmso(input({ cycleStart: "2028-02-29" })).planningCycle.end).toBe(
      "2029-02-27",
    );
  });

  it("hash estável independe da ordem das chaves e muda com o conteúdo", () => {
    expect(stableStringify({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe(
      '{"a":[2,{"c":4,"d":3}],"b":1}',
    );
    const content = composePcmso(input());
    expect(pcmsoContentHash(content)).toBe(
      pcmsoContentHash(JSON.parse(JSON.stringify(content))),
    );
    expect(pcmsoContentHash(composePcmso(input({ cycleStart: "2026-12-01" })))).not.toBe(
      pcmsoContentHash(content),
    );
    expect(pcmsoContentHash(content)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("ciclo, revisão e relatório analítico", () => {
  it("ciclo de 12 meses não é validade normativa; revisão pelo PGR; relatório anual pendente", () => {
    const content = composePcmso(input());
    expect(content.planningCycle.basis).toMatch(/Não é prazo de validade normativo/);
    expect(content.revision.triggers.join(" ")).toMatch(/7\.5\.1/);
    expect(content.revision.administrativeUpdate).toMatch(/não revisão/);
    expect(content.analyticalReport).toMatchObject({ status: "pending" });
    expect(content.analyticalReport.frequency).toMatch(/7\.6\.2/);
    expect(content).not.toHaveProperty("validity");
  });
});

describe("critérios de interpretação (NOB-153)", () => {
  it("cada exame mantido traz o critério do coordenador ou fica pendente; retirados não entram", () => {
    const content = composePcmso(
      input({
        interpretationCriteria: [
          {
            id: "k1",
            procedureCode: "0281",
            otherDescription: null,
            version: 3,
            criteria: "Critério fictício.",
            conduct: "Conduta fictícia.",
            authorName: "Dra. Fictícia",
            authoredAt: "2026-11-01T10:00:00.000Z",
          },
        ],
      }),
    );
    expect(content.schemaVersion).toBe(8);
    expect(content.interpretation.reference).toBe("NR-7 7.5.4 c");
    expect(content.interpretation.authorship).toMatch(/não gera nem sugere/);
    expect(content.interpretation.items).toEqual([
      expect.objectContaining({
        procedureCode: "0281",
        status: "defined",
        criteria: "Critério fictício.",
        conduct: "Conduta fictícia.",
        author: "Dra. Fictícia",
        version: 3,
      }),
      expect.objectContaining({
        procedureCode: "9999",
        description: "Exame fictício",
        status: "pending",
      }),
    ]);
    expect(content.interpretation.items.map((i) => i.procedureCode)).not.toContain(
      "1057",
    );
  });
});

describe("relatório analítico na composição (NOB-154)", () => {
  it("referencia o último relatório arquivado ou fica pendente", () => {
    expect(composePcmso(input()).analyticalReport).toMatchObject({ status: "pending" });
    const withReport = composePcmso(
      input({
        analyticalReport: {
          id: "r1",
          version: 2,
          periodStart: "2025-11-01",
          periodEnd: "2026-10-31",
          contentSha256: "c".repeat(64),
        },
      }),
    );
    expect(withReport.analyticalReport).toMatchObject({
      status: "available",
      reportId: "r1",
      version: 2,
      periodStart: "2025-11-01",
      periodEnd: "2026-10-31",
    });
  });
});

describe("texto-base, logo e citação do relatório (v4, NOB-109)", () => {
  it("inclui todos os blocos: fixos, padrão não revisado e versão vigente do coordenador", () => {
    const content = composePcmso(
      input({
        textBlocks: [
          {
            key: "methodology",
            version: 3,
            body: "Metodologia fictícia da coordenadora.",
            revertedToDefault: false,
            adoptedDefaultSha256: null,
            templateVersion: PCMSO_TEXT_TEMPLATE_VERSION,
            authorName: "Dra. Fictícia",
            authoredAt: "2026-11-02T10:00:00.000Z",
          },
        ],
      }),
    );
    expect(content.schemaVersion).toBe(8);
    expect(content.textTemplate.version).toBe(PCMSO_TEXT_TEMPLATE_VERSION);
    expect(content.textTemplate.blocks.map((b) => b.key)).toEqual(
      PCMSO_TEXT_BLOCKS.map((b) => b.key),
    );
    const methodology = content.textTemplate.blocks.find((b) => b.key === "methodology");
    expect(methodology).toMatchObject({
      kind: "editable",
      source: "edited",
      body: "Metodologia fictícia da coordenadora.",
      version: 3,
      authorName: "Dra. Fictícia",
      authoredAt: "2026-11-02T10:00:00.000Z",
    });
    expect(content.textTemplate.blocks.find((b) => b.key === "objective")).toMatchObject({
      kind: "fixed",
      source: "fixed",
    });
    expect(
      content.textTemplate.blocks.find((b) => b.key === "program_review"),
    ).toMatchObject({ source: "default", version: null, authorName: null });
    // Mudar um bloco muda o hash do conteúdo.
    expect(pcmsoContentHash(content)).not.toBe(pcmsoContentHash(composePcmso(input())));
  });

  it("logo só como caminho; sem logo = null; sem valores indefinidos no conteúdo", () => {
    expect(composePcmso(input()).company.logo).toBeNull();
    const withLogo = composePcmso(input({ companyLogo: { path: "org_a/logos/x.png" } }));
    expect(withLogo.company.logo).toEqual({ path: "org_a/logos/x.png" });
    expect(JSON.stringify(withLogo)).not.toContain("data:image");
  });

  it("cita relatório finalizado com a data; sem relatório finalizado, pendente com nota clara", () => {
    expect(composePcmso(input()).analyticalReport).toMatchObject({
      status: "pending",
      note: expect.stringMatching(/finalizado.*não finalizadas não são citadas/),
    });
    expect(
      composePcmso(
        input({
          analyticalReport: {
            id: "r1",
            version: 2,
            periodStart: "2025-11-01",
            periodEnd: "2026-10-31",
            contentSha256: "c".repeat(64),
            finalizedOn: "2026-11-03",
          },
        }),
      ).analyticalReport,
    ).toMatchObject({ status: "available", finalizedOn: "2026-11-03" });
  });
});

describe("pcmsoGenerationSchema", () => {
  it("exige data-base ISO válida", () => {
    expect(pcmsoGenerationSchema.safeParse({ cycleStart: "2026-11-01" }).success).toBe(
      true,
    );
    expect(pcmsoGenerationSchema.safeParse({ cycleStart: "01/11/2026" }).success).toBe(
      false,
    );
    expect(pcmsoGenerationSchema.safeParse({ cycleStart: "2026-13-40" }).success).toBe(
      false,
    );
    expect(
      pcmsoGenerationSchema.safeParse({ cycleStart: "2026-11-01", status: "issued" })
        .success,
    ).toBe(false);
  });

  it("recusa dia que não existe no mês (antes passava e o banco devolvia 22008 → 500)", () => {
    for (const cycleStart of ["2026-02-31", "2026-02-29", "2026-04-31", "2026-00-10"]) {
      const parsed = pcmsoGenerationSchema.safeParse({ cycleStart });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.message).toMatch(/Data-base inválida/);
    }
    // Ano bissexto: 29 de fevereiro existe.
    expect(pcmsoGenerationSchema.safeParse({ cycleStart: "2028-02-29" }).success).toBe(
      true,
    );
    expect(
      pcmsoGenerationSchema.safeParse({ cycleStart: "2026-2-1" }).error?.issues[0]
        ?.message,
    ).toBe("Informe a data-base (AAAA-MM-DD).");
  });
});

describe("plano por tipo e cronograma nominal (v5)", () => {
  const items = (): PcmsoCompositionInput["plan"]["items"] => [
    {
      exposureGroup: "Produção",
      jobRole: "",
      procedureCode: "0295",
      otherDescription: null,
      decision: "kept",
      periodicity: "Todos os exames",
      origin: "suggested",
      examTypes: [
        "admissional",
        "periodic",
        "change_of_function",
        "return_to_work",
        "dismissal",
      ],
      periodicityMonths: 12,
      clinicName: "Clínica Fictícia",
      gesId: "g1",
    },
    {
      exposureGroup: "Produção",
      jobRole: "",
      procedureCode: "0281",
      otherDescription: null,
      decision: "kept",
      periodicity: "Anual",
      origin: "suggested",
      examTypes: ["admissional", "periodic", "dismissal"],
      periodicityMonths: 12,
      clinicName: null,
      gesId: "g1",
    },
  ];

  it("exame clínico fica fora da tabela de complementares e dos critérios, mas entra por tipo", () => {
    const content = composePcmso(input({ plan: { ...input().plan, items: items() } }));
    const production = content.groups.find((g) => g.exposureGroup === "Produção")!;
    expect(production.exams.map((e) => e.procedureCode)).toEqual(["0281"]);
    expect(content.interpretation.items.map((i) => i.procedureCode)).toEqual(["0281"]);
    const periodic = content.examPlanByType.types.find((t) => t.type === "periodic")!;
    expect(periodic.procedures.map((p) => [p.procedureCode, p.clinic])).toEqual([
      ["0281", "a definir"],
      ["0295", "Clínica Fictícia"],
    ]);
  });

  it("congela o cronograma com o ciclo da prévia; sem fontes, `schedule` é nulo", () => {
    const content = composePcmso(
      input({
        plan: { ...input().plan, items: items() },
        scheduleSources: {
          companyId: "c1",
          today: "2026-11-05",
          employees: [
            {
              id: "e1",
              name: "Ana EXEMPLO",
              status: "active",
              gesId: "g1",
              gesName: "Produção",
              jobRoleTitle: "Operadora",
              admissionDate: "2024-01-10",
            },
          ],
          examsByEmployee: {
            e1: [{ performedAt: "2026-02-20", companyId: "c1", examType: "admissional" }],
          },
          proceduresByEmployee: {
            e1: [
              {
                procedureCode: "0281",
                otherDescription: null,
                performedAt: "2026-02-20",
                companyId: "c1",
              },
            ],
          },
        },
      }),
    );
    expect(content.schedule).toMatchObject({
      cycle: { start: "2026-11-01", end: "2027-10-31" },
      referenceDate: "2026-11-05",
      summary: { employees: 1, planned: 2, inCycle: 2 },
    });
    expect(content.schedule!.rows.filter((r) => r.kind === "planned")).toEqual([
      expect.objectContaining({
        exam: expect.stringMatching(/^0281/),
        monthLabel: "02/2027",
      }),
      expect.objectContaining({
        exam: expect.stringMatching(/^0295/),
        monthLabel: "02/2027",
      }),
    ]);
    expect(composePcmso(input()).schedule).toBeNull();
    // Congelado também traz as recorrências no ciclo de um periódico menor que 12 meses.
    const semiannual = composePcmso(
      input({
        plan: {
          ...input().plan,
          items: items().map((i) =>
            i.procedureCode === "0281" ? { ...i, periodicityMonths: 6 } : i,
          ),
        },
        scheduleSources: content.schedule
          ? {
              companyId: "c1",
              today: "2026-11-05",
              employees: [
                {
                  id: "e1",
                  name: "Ana EXEMPLO",
                  status: "active",
                  gesId: "g1",
                  gesName: "Produção",
                  jobRoleTitle: "Operadora",
                  admissionDate: "2024-01-10",
                },
              ],
              examsByEmployee: {
                e1: [
                  { performedAt: "2026-02-20", companyId: "c1", examType: "admissional" },
                ],
              },
              proceduresByEmployee: {
                e1: [
                  {
                    procedureCode: "0281",
                    otherDescription: null,
                    performedAt: "2026-02-20",
                    companyId: "c1",
                  },
                ],
              },
            }
          : null,
      }),
    );
    expect(
      semiannual
        .schedule!.rows.filter((r) => r.exam.startsWith("0281") && r.kind === "planned")
        .map((r) => r.monthLabel),
    ).toEqual(["08/2026", "02/2027", "08/2027"]);
  });
});

describe("campanhas de saúde da empresa (v6, NOB-108)", () => {
  const campaign = (
    theme: string,
    periodStart: string,
    periodEnd: string,
    status: "planned" | "in_progress" | "done" | "cancelled" = "planned",
    catalogCode: string | null = null,
  ) => ({
    catalogCode,
    theme,
    periodStart,
    periodEnd,
    targetAudience: "Todos os trabalhadores (fictício)",
    responsibleName: "Responsável Fictício",
    status,
  });

  it("só as campanhas persistidas da empresa que cruzam o ciclo, sem canceladas, por data", () => {
    const content = composePcmso(
      input({
        healthCampaigns: [
          campaign(
            "Outubro Rosa",
            "2027-10-01",
            "2027-10-31",
            "planned",
            "MS-OUTUBRO-ROSA",
          ),
          campaign("Antes do ciclo", "2026-09-01", "2026-09-30"),
          campaign("Cruza o início", "2026-10-15", "2026-11-15", "done"),
          campaign("Cancelada", "2027-01-01", "2027-01-31", "cancelled"),
          campaign("Depois do ciclo", "2027-11-01", "2027-11-30"),
          campaign("Ação própria", "2027-03-01", "2027-03-31", "in_progress"),
        ],
      }),
    );
    expect(content.schemaVersion).toBe(8);
    expect(content.healthCampaigns.items.map((c) => [c.theme, c.statusLabel])).toEqual([
      ["Cruza o início", "Realizada"],
      ["Ação própria", "Em andamento"],
      ["Outubro Rosa", "Planejada"],
    ]);
    expect(content.healthCampaigns.items[2]).toEqual({
      catalogCode: "MS-OUTUBRO-ROSA",
      origin: "Sugestão do catálogo (Lei federal)",
      theme: "Outubro Rosa",
      periodStart: "2027-10-01",
      periodEnd: "2027-10-31",
      targetAudience: "Todos os trabalhadores (fictício)",
      responsibleName: "Responsável Fictício",
      status: "planned",
      statusLabel: "Planejada",
    });
    expect(content.healthCampaigns.items[1].origin).toBe("Campanha própria da empresa");
    expect(content.healthCampaigns.basis).toMatch(/sugestão/);
  });

  it("bloco Ações de saúde: padrão antigo exato vira o atual; texto do médico nunca é reescrito", () => {
    const old = PCMSO_HEALTH_ACTIONS_DEFAULT_BEFORE_CAMPAIGNS;
    const block = (body: string, reverted: boolean) => ({
      key: "health_actions",
      version: 2,
      body,
      revertedToDefault: reverted,
      adoptedDefaultSha256: reverted ? pcmsoTextSha256(old) : null,
      templateVersion: "pcmso-texto-2026.12-2",
      authorName: "Dra. Fictícia",
      authoredAt: "2026-11-20T12:00:00.000Z",
    });
    const bodyOf = (content: ReturnType<typeof composePcmso>) =>
      content.textTemplate.blocks.find((b) => b.key === "health_actions")!.body;
    const current = getPcmsoTextBlock("health_actions")!.defaultBody;
    // Adotado no modelo -2 (padrão antigo exato) e "editado" com o mesmo texto exato.
    for (const reverted of [true, false]) {
      const body = bodyOf(composePcmso(input({ textBlocks: [block(old, reverted)] })));
      expect(body).toBe(current);
      expect(body).not.toMatch(/pendente/);
    }
    const edited = `${old} Observação própria da coordenadora.`;
    expect(bodyOf(composePcmso(input({ textBlocks: [block(edited, false)] })))).toBe(
      edited,
    );
  });

  it("sem campanhas, a seção existe vazia — nunca o catálogo inteiro", () => {
    const content = composePcmso(input());
    expect(content.healthCampaigns.items).toEqual([]);
    expect(JSON.stringify(content)).not.toContain("MS-JANEIRO-ROXO");
  });
});
