/**
 * Campanhas de saúde (NOB-108; resposta do médico, P5): integridade do catálogo de SUGESTÕES
 * (fontes oficiais verificadas, nada obrigatório, período variável sinalizado), validação dos cinco
 * campos obrigatórios, registro da realização ao concluir, sugestão idempotente por ano e texto do
 * PCMSO apontando para a seção persistida. Dados fictícios.
 */
import {
  catalogPeriodForYear,
  getHealthCampaignCatalogEntry,
  HEALTH_CAMPAIGN_CATALOG,
  HEALTH_CAMPAIGN_CATALOG_REFERENCE_DATE,
  HEALTH_CAMPAIGN_CATALOG_VERSION,
  HEALTH_CAMPAIGN_CATEGORIES,
  HEALTH_CAMPAIGN_SOURCES,
  healthCampaignSourceLabel,
  suggestedPeriodForYear,
} from "@/shared/domains/medicine/health-campaign-catalog";
import {
  canChangeHealthCampaignStatus,
  HEALTH_CAMPAIGN_STATUSES,
  healthCampaignStatusOptions,
  isEligibleCampaignResponsible,
  campaignMonthLabel,
  campaignOverlapsCycle,
  campaignsInCycle,
  formatCampaignPeriod,
  healthCampaignExecutionSchema,
  healthCampaignInputSchema,
  healthCampaignListFilterSchema,
  healthCampaignOriginLabel,
  healthCampaignSuggestionSchema,
  suggestionRows,
} from "@/shared/domains/medicine/health-campaigns";
import {
  getPcmsoTextBlock,
  healthActionsTextPredatesCampaigns,
  PCMSO_HEALTH_ACTIONS_DEFAULT_BEFORE_CAMPAIGNS,
  withCurrentHealthActionsDefault,
  type CurrentPcmsoTextBlock,
} from "@/shared/domains/medicine/pcmso-text-template";

const valid = {
  theme: "Ginástica laboral (fictícia)",
  periodStart: "2027-03-01",
  periodEnd: "2027-03-31",
  targetAudience: "Setor de produção",
  responsibleName: "Técnica de segurança fictícia",
};

const fieldErrors = (result: { success: boolean; error?: { issues: unknown[] } }) =>
  Object.fromEntries(
    (
      (result.error?.issues ?? []) as { path: (string | number)[]; message: string }[]
    ).map((i) => [i.path.join("."), i.message]),
  );

describe("catálogo de campanhas sugeridas", () => {
  it("versionado, com data de referência e só os 22 itens verificados", () => {
    expect(HEALTH_CAMPAIGN_CATALOG_VERSION).toMatch(/^campanhas-ms-\d{4}\.\d{2}-\d+$/);
    expect(HEALTH_CAMPAIGN_CATALOG_REFERENCE_DATE).toBe("2026-12-10");
    expect(HEALTH_CAMPAIGN_CATALOG).toHaveLength(22);
  });

  it("códigos únicos e estáveis; fonte, URL oficial, categoria e público em toda entrada", () => {
    const codes = HEALTH_CAMPAIGN_CATALOG.map((e) => e.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const entry of HEALTH_CAMPAIGN_CATALOG) {
      expect(entry.code).toMatch(/^[A-Z0-9][A-Z0-9-]{1,63}$/);
      expect(HEALTH_CAMPAIGN_SOURCES).toContain(entry.source);
      expect(HEALTH_CAMPAIGN_CATEGORIES).toContain(entry.category);
      expect(entry.officialUrl).toMatch(
        /^https:\/\/www\.(gov\.br\/saude|planalto\.gov\.br)\//,
      );
      expect(entry.theme.trim()).not.toBe("");
      expect(entry.description.trim()).not.toBe("");
      expect(entry.suggestedAudience.trim()).not.toBe("");
      expect(entry.referenceYear).toBe(2026);
    }
  });

  it("nenhuma entrada é obrigatória e nada vem de sugestão interna não verificada", () => {
    expect(HEALTH_CAMPAIGN_CATALOG.every((e) => e.mandatory === false)).toBe(true);
    expect(HEALTH_CAMPAIGN_CATALOG.some((e) => e.source === "internal_suggestion")).toBe(
      false,
    );
  });

  it("lei federal traz o número da lei e o link do Planalto; as demais, sem lei", () => {
    const laws = HEALTH_CAMPAIGN_CATALOG.filter((e) => e.source === "federal_law");
    expect(laws.map((e) => e.code).sort()).toEqual(
      [
        "MS-28-ABRIL-VITIMAS-TRABALHO",
        "MS-DEZEMBRO-VERMELHO",
        "MS-JANEIRO-BRANCO",
        "MS-JULHO-AMARELO",
        "MS-OUTUBRO-ROSA",
        "MS-SETEMBRO-AMARELO",
      ].sort(),
    );
    for (const law of laws) {
      expect(law.legalRef).toMatch(/^Lei nº \d{1,2}\.\d{3}\/\d{4}$/);
      expect(law.officialUrl).toContain("planalto.gov.br");
    }
    expect(
      HEALTH_CAMPAIGN_CATALOG.filter((e) => e.source !== "federal_law").every(
        (e) => e.legalRef === null,
      ),
    ).toBe(true);
    expect(
      healthCampaignSourceLabel(getHealthCampaignCatalogEntry("MS-OUTUBRO-ROSA")!),
    ).toBe("Lei federal · Lei nº 13.733/2018");
  });

  it("período variável sinalizado (influenza) e meses válidos nas demais", () => {
    const variable = HEALTH_CAMPAIGN_CATALOG.filter(
      (e) => e.suggestedPeriod.kind === "variable",
    );
    expect(variable.map((e) => e.code)).toEqual(["MS-INFLUENZA-2026"]);
    for (const entry of HEALTH_CAMPAIGN_CATALOG)
      if (entry.suggestedPeriod.kind === "months") {
        expect(entry.suggestedPeriod.months.length).toBeGreaterThan(0);
        for (const m of entry.suggestedPeriod.months) {
          expect(Number.isInteger(m)).toBe(true);
          expect(m).toBeGreaterThanOrEqual(1);
          expect(m).toBeLessThanOrEqual(12);
        }
      }
  });

  it("período sugerido cobre os meses do ano escolhido; variável nunca reaproveita 2026", () => {
    expect(
      suggestedPeriodForYear(getHealthCampaignCatalogEntry("MS-HIPERTENSAO")!, 2027),
    ).toEqual({ start: "2027-04-01", end: "2027-05-31" });
    expect(
      suggestedPeriodForYear(getHealthCampaignCatalogEntry("MS-DEZEMBRO-LARANJA")!, 2028),
    ).toEqual({ start: "2028-12-01", end: "2028-12-31" });
    expect(
      suggestedPeriodForYear(getHealthCampaignCatalogEntry("MS-INFLUENZA-2026")!, 2027),
    ).toBeNull();
    expect(
      suggestedPeriodForYear(getHealthCampaignCatalogEntry("MS-INFLUENZA-2026")!, 2026),
    ).toBeNull();
  });
});

describe("healthCampaignInputSchema", () => {
  it("os cinco campos obrigatórios (P5): tema, período, público-alvo e responsável", () => {
    const result = healthCampaignInputSchema.safeParse({});
    expect(result.success).toBe(false);
    expect(Object.keys(fieldErrors(result)).sort()).toEqual(
      ["periodEnd", "periodStart", "responsibleName", "targetAudience", "theme"].sort(),
    );
    const blank = healthCampaignInputSchema.safeParse({
      ...valid,
      theme: "   ",
      responsibleName: "",
    });
    expect(Object.keys(fieldErrors(blank)).sort()).toEqual(["responsibleName", "theme"]);
  });

  it("válida vira planejada, sem catálogo; período invertido e código inexistente recusados", () => {
    const ok = healthCampaignInputSchema.parse(valid);
    expect(ok).toMatchObject({ ...valid, status: "planned" });
    expect(ok.catalogCode).toBeUndefined();
    expect(
      fieldErrors(
        healthCampaignInputSchema.safeParse({ ...valid, periodEnd: "2027-02-28" }),
      ),
    ).toHaveProperty("periodEnd");
    expect(
      fieldErrors(healthCampaignInputSchema.safeParse({ ...valid, catalogCode: "MS-X" })),
    ).toHaveProperty("catalogCode");
    expect(
      healthCampaignInputSchema.parse({ ...valid, catalogCode: "MS-OUTUBRO-ROSA" })
        .catalogCode,
    ).toBe("MS-OUTUBRO-ROSA");
    expect(
      fieldErrors(
        healthCampaignInputSchema.safeParse({ ...valid, periodStart: "2027-02-30" }),
      ),
    ).toHaveProperty("periodStart");
  });

  it("realizada exige o registro da realização (data e o que foi feito)", () => {
    const done = healthCampaignInputSchema.safeParse({ ...valid, status: "done" });
    expect(fieldErrors(done)).toEqual({
      performedOn: "Campanha realizada exige a data da realização.",
      executionRecord: "Campanha realizada exige o registro do que foi feito.",
    });
    const ok = healthCampaignInputSchema.parse({
      ...valid,
      status: "done",
      performedOn: "2027-03-15",
      executionRecord: "Roda de conversa com 40 participantes (fictício).",
      participantsCount: "40",
    });
    expect(ok.participantsCount).toBe(40);
    expect(
      fieldErrors(
        healthCampaignInputSchema.safeParse({ ...valid, participantsCount: -1 }),
      ),
    ).toHaveProperty("participantsCount");
  });

  it("registro da realização: data e relato obrigatórios", () => {
    expect(
      Object.keys(fieldErrors(healthCampaignExecutionSchema.safeParse({}))).sort(),
    ).toEqual(["executionRecord", "performedOn"]);
    expect(
      healthCampaignExecutionSchema.parse({
        performedOn: "2027-03-15",
        executionRecord: "Palestra (fictícia).",
        participantsCount: "",
      }),
    ).toEqual({ performedOn: "2027-03-15", executionRecord: "Palestra (fictícia)." });
  });

  it("filtro de listagem: ano e situação opcionais", () => {
    expect(
      healthCampaignListFilterSchema.parse({ year: "2027", status: "done" }),
    ).toEqual({
      year: 2027,
      status: "done",
    });
    expect(healthCampaignListFilterSchema.parse({ year: null, status: "" })).toEqual({});
    expect(healthCampaignListFilterSchema.safeParse({ status: "x" }).success).toBe(false);
  });
});

describe("sugestão a partir do catálogo", () => {
  it("cria linhas com o período dos meses do ano e o público sugerido", () => {
    const values = healthCampaignSuggestionSchema.parse({
      year: 2027,
      responsibleName: "Enfermeira fictícia",
      items: [{ code: "MS-OUTUBRO-ROSA" }, { code: "MS-HIPERTENSAO" }],
    });
    expect(suggestionRows(values)).toEqual([
      {
        catalogCode: "MS-OUTUBRO-ROSA",
        theme: "Câncer de mama",
        periodStart: "2027-10-01",
        periodEnd: "2027-10-31",
        targetAudience: "Trabalhadoras; todos para conscientização",
        responsibleName: "Enfermeira fictícia",
      },
      expect.objectContaining({
        catalogCode: "MS-HIPERTENSAO",
        periodStart: "2027-04-01",
        periodEnd: "2027-05-31",
      }),
    ]);
  });

  it("data variável exige o período confirmado no ano; código inexistente e repetido recusados", () => {
    const missing = healthCampaignSuggestionSchema.safeParse({
      year: 2027,
      responsibleName: "R",
      items: [{ code: "MS-INFLUENZA-2026" }],
    });
    // Fora do ano de referência (2026), só o tema vem do catálogo: a empresa define o período.
    expect(fieldErrors(missing)["items.0.periodStart"]).toMatch(
      /tema do catálogo, período definido pela empresa — informe o período de 2027/,
    );
    const reference = healthCampaignSuggestionSchema.safeParse({
      year: 2026,
      responsibleName: "R",
      items: [{ code: "MS-INFLUENZA-2026" }],
    });
    expect(fieldErrors(reference)["items.0.periodStart"]).toMatch(
      /data variável — confirme o período para 2026/,
    );
    const otherYear = healthCampaignSuggestionSchema.safeParse({
      year: 2027,
      responsibleName: "R",
      items: [
        { code: "MS-INFLUENZA-2026", periodStart: "2026-03-28", periodEnd: "2026-05-30" },
      ],
    });
    expect(fieldErrors(otherYear)["items.0.periodStart"]).toMatch(/começar em 2027/);
    const confirmed = healthCampaignSuggestionSchema.parse({
      year: 2027,
      responsibleName: "R",
      items: [
        { code: "MS-INFLUENZA-2026", periodStart: "2027-04-05", periodEnd: "2027-05-31" },
      ],
    });
    expect(suggestionRows(confirmed)[0]).toMatchObject({
      periodStart: "2027-04-05",
      periodEnd: "2027-05-31",
    });
    const bad = healthCampaignSuggestionSchema.safeParse({
      year: 2027,
      responsibleName: "R",
      items: [
        { code: "MS-NAO-EXISTE" },
        { code: "MS-OUTUBRO-ROSA" },
        { code: "MS-OUTUBRO-ROSA" },
      ],
    });
    expect(fieldErrors(bad)).toMatchObject({
      "items.0.code": "Campanha do catálogo inexistente.",
      "items.2.code": "Campanha repetida na seleção.",
    });
    expect(
      healthCampaignSuggestionSchema.safeParse({
        year: 2027,
        responsibleName: "R",
        items: [],
      }).success,
    ).toBe(false);
  });
});

describe("ciclo do PCMSO e rótulos", () => {
  const cycle = { start: "2026-11-01", end: "2027-10-31" };
  const row = (periodStart: string, periodEnd: string, status = "planned" as const) => ({
    catalogCode: null,
    theme: `T ${periodStart}`,
    periodStart,
    periodEnd,
    targetAudience: "A",
    responsibleName: "R",
    status,
  });

  it("cruzamento inclusivo com o ciclo; canceladas fora", () => {
    expect(campaignOverlapsCycle(row("2026-10-01", "2026-11-01"), cycle)).toBe(true);
    expect(campaignOverlapsCycle(row("2027-10-31", "2027-11-30"), cycle)).toBe(true);
    expect(campaignOverlapsCycle(row("2026-10-01", "2026-10-31"), cycle)).toBe(false);
    expect(
      campaignsInCycle(
        [
          row("2027-05-01", "2027-05-31"),
          { ...row("2027-01-01", "2027-01-31"), status: "cancelled" as never },
          row("2027-02-01", "2027-02-28"),
        ],
        cycle,
      ).map((c) => c.periodStart),
    ).toEqual(["2027-02-01", "2027-05-01"]);
  });

  it("rótulos de período, mês e origem", () => {
    expect(formatCampaignPeriod("2027-03-03", "2027-03-03")).toBe("03/03/2027");
    expect(formatCampaignPeriod("2027-04-01", "2027-05-31")).toBe(
      "01/04/2027 a 31/05/2027",
    );
    expect(campaignMonthLabel("2027-09-10")).toBe("set/2027");
    expect(healthCampaignOriginLabel(null)).toBe("Campanha própria da empresa");
    expect(healthCampaignOriginLabel("MS-JANEIRO-ROXO")).toBe(
      "Sugestão do catálogo (Ministério da Saúde)",
    );
  });

  it("texto-base do PCMSO aponta para a seção persistida de campanhas", () => {
    const body = getPcmsoTextBlock("health_actions")!.defaultBody;
    expect(body).toMatch(/seção de campanhas de saúde deste documento/);
    expect(body).toMatch(/sugestão/);
    expect(body).not.toMatch(/ainda não está disponível/);
  });
});

describe("revisão da Frente D (NOB-108)", () => {
  it("transições: realizada é final; cancelada só volta a planejada", () => {
    const allowed = Object.fromEntries(
      HEALTH_CAMPAIGN_STATUSES.map((from) => [
        from,
        HEALTH_CAMPAIGN_STATUSES.filter(
          (to) => to !== from && canChangeHealthCampaignStatus(from, to),
        ),
      ]),
    );
    expect(allowed).toEqual({
      planned: ["in_progress", "done", "cancelled"],
      in_progress: ["planned", "done", "cancelled"],
      done: [],
      cancelled: ["planned"],
    });
    for (const status of HEALTH_CAMPAIGN_STATUSES)
      expect(canChangeHealthCampaignStatus(status, status)).toBe(true);
    expect(healthCampaignStatusOptions("done")).toEqual(["done"]);
    expect(healthCampaignStatusOptions("cancelled")).toEqual(["cancelled", "planned"]);
  });

  it("GET → PUT: opcionais aceitam null; catalogCode ausente mantém, null ou vazio desvincula", () => {
    const fromGet = {
      ...valid,
      id: "c1",
      catalogCode: null,
      catalogVersion: null,
      responsibleUserId: null,
      status: "planned",
      objective: null,
      goal: null,
      indicator: null,
      notes: null,
      performedOn: null,
      executionRecord: null,
      participantsCount: null,
      evidencePath: null,
    };
    const parsed = healthCampaignInputSchema.parse(fromGet);
    expect(parsed).toMatchObject({ ...valid, status: "planned", catalogCode: null });
    expect(parsed.objective).toBeUndefined();
    expect(parsed.performedOn).toBeUndefined();
    expect(healthCampaignInputSchema.parse(valid).catalogCode).toBeUndefined();
    expect(
      healthCampaignInputSchema.parse({ ...valid, catalogCode: "" }).catalogCode,
    ).toBe(null);
    const done = healthCampaignInputSchema.parse({
      ...fromGet,
      status: "done",
      performedOn: "2026-11-20",
      executionRecord: "Palestra fictícia.",
      participantsCount: 12,
    });
    expect(done).toMatchObject({ status: "done", participantsCount: 12 });
    expect(
      healthCampaignExecutionSchema.parse({
        performedOn: "2026-11-20",
        executionRecord: "Fictício.",
        participantsCount: null,
        evidencePath: null,
      }),
    ).toMatchObject({ performedOn: "2026-11-20" });
  });

  it("responsável: só equipe do escritório sem restrição ou restrita à mesma empresa", () => {
    const company = "c1";
    expect(
      isEligibleCampaignResponsible({ role: "owner", scopedCompanyId: null }, company),
    ).toBe(true);
    expect(
      isEligibleCampaignResponsible(
        { role: "collaborator", scopedCompanyId: company },
        company,
      ),
    ).toBe(true);
    expect(
      isEligibleCampaignResponsible(
        { role: "collaborator", scopedCompanyId: "c2" },
        company,
      ),
    ).toBe(false);
    expect(
      isEligibleCampaignResponsible({ role: "client", scopedCompanyId: null }, company),
    ).toBe(false);
  });

  it("data variável só no ano de referência; em outro ano o período é da empresa", () => {
    const flu = getHealthCampaignCatalogEntry("MS-INFLUENZA-2026")!;
    expect(catalogPeriodForYear(flu, 2026)).toMatchObject({ needsPeriod: true });
    expect(catalogPeriodForYear(flu, 2026).label).toMatch(/confirme o período/);
    expect(catalogPeriodForYear(flu, 2027)).toEqual({
      label: "tema do catálogo, período definido pela empresa",
      needsPeriod: true,
    });
    expect(
      catalogPeriodForYear(getHealthCampaignCatalogEntry("MS-OUTUBRO-ROSA")!, 2027),
    ).toMatchObject({ needsPeriod: false });
  });

  it("texto de Ações de saúde anterior às campanhas: aviso; padrão antigo exato trocado, editado nunca", () => {
    const row = (body: string, templateVersion: string, reverted = false) =>
      ({
        key: "health_actions",
        version: 1,
        body,
        revertedToDefault: reverted,
        adoptedDefaultSha256: null,
        templateVersion,
        authorName: "Dra. Fictícia",
        authoredAt: "2026-12-01T12:00:00.000Z",
      }) satisfies CurrentPcmsoTextBlock;
    const old = PCMSO_HEALTH_ACTIONS_DEFAULT_BEFORE_CAMPAIGNS;
    expect(old).toMatch(/pendente/);
    expect(
      healthActionsTextPredatesCampaigns([row(old, "pcmso-texto-2026.12-2", true)]),
    ).toBe(true);
    expect(
      healthActionsTextPredatesCampaigns([
        row("Texto próprio: campanhas pendentes de definição.", "pcmso-texto-2026.12-1"),
      ]),
    ).toBe(true);
    // Gravado já no modelo com campanhas, ou sem "pendente": sem aviso.
    expect(
      healthActionsTextPredatesCampaigns([
        row("Campanhas pendentes de aprovação.", "pcmso-texto-2026.12-3"),
      ]),
    ).toBe(false);
    expect(
      healthActionsTextPredatesCampaigns([
        row("Texto próprio.", "pcmso-texto-2026.12-2"),
      ]),
    ).toBe(false);
    expect(healthActionsTextPredatesCampaigns([])).toBe(false);

    const current = getPcmsoTextBlock("health_actions")!.defaultBody;
    const edited = `${old} Acréscimo do médico.`;
    expect(
      withCurrentHealthActionsDefault([
        { key: "health_actions", body: old },
        { key: "first_aid", body: old },
      ]),
    ).toEqual([
      { key: "health_actions", body: current },
      { key: "first_aid", body: old },
    ]);
    expect(
      withCurrentHealthActionsDefault([{ key: "health_actions", body: edited }]),
    ).toEqual([{ key: "health_actions", body: edited }]);
  });
});
