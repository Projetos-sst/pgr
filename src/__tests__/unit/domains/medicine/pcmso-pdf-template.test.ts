/**
 * NOB-109: HTML do PDF da prévia do PCMSO (puro). Escapa todo o conteúdo, mostra a faixa
 * "PRÉVIA", não traz dado clínico individual, omite logo inválido, aceita prévias v1–v3 sem
 * inventar o texto-base e é determinístico. Fictício.
 */
import { createHash } from "node:crypto";

import {
  composePcmso,
  pcmsoContentHash,
  type PcmsoCompositionInput,
} from "@/shared/domains/medicine/pcmso-composition";
import {
  buildPcmsoPdfFooterHtml,
  buildPcmsoPdfHeaderHtml,
  buildPcmsoPdfHtml,
  PCMSO_PDF_PREVIEW_BANNER,
  PCMSO_PDF_SIGNING_FOOTER,
  PCMSO_PDF_SIGNING_NOTICE,
  type ArchivedPcmsoContent,
} from "@/shared/domains/medicine/pcmso-pdf-template";
import {
  getPcmsoTextBlock,
  PCMSO_TEXT_TEMPLATE_VERSION,
} from "@/shared/domains/medicine/pcmso-text-template";

/** Blocos do texto-base que existiam até o modelo `pcmso-texto-2026.12-3` (prévias v1–v6). */
const LEGACY_TEXT_BLOCK_KEYS = [
  "objective",
  "program_scope",
  "responsibilities_employer",
  "responsibilities_physician",
  "methodology",
  "clinical_exam_guidelines",
  "interpretation_reference",
  "health_actions",
  "first_aid",
  "medical_records",
  "analytical_report_scope",
  "program_review",
];
/** Chaves que só existem no conteúdo v7 (PCMSO definitivo). */
const V7_KEYS = [
  "identification",
  "establishments",
  "workSchedules",
  "headcount",
  "gesAnnexes",
  "revisionHistory",
  "recordRetention",
  "annualActionSchedule",
  "analyticalReportOwnership",
] as const;

/**
 * Conteúdo como uma prévia v1–v6 foi arquivada: sem as chaves v7 e só com os blocos de texto do
 * modelo da época. Uma prévia arquivada é imutável; o fixture não pode ter o que ela não tinha.
 */
function archivedBeforeV7(content: ArchivedPcmsoContent, schemaVersion: number) {
  const old = { ...content, schemaVersion } as ArchivedPcmsoContent;
  for (const key of V7_KEYS) delete old[key];
  old.textTemplate = {
    ...old.textTemplate,
    blocks: (old.textTemplate?.blocks ?? []).filter((b) =>
      LEGACY_TEXT_BLOCK_KEYS.includes(b.key ?? ""),
    ),
  };
  return old;
}

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const options = {
  version: 3,
  contentSha256: "a".repeat(64),
  generatedAt: "2026-12-01T13:00:00.000Z",
};

function input(overrides: Partial<PcmsoCompositionInput> = {}): PcmsoCompositionInput {
  return {
    cycleStart: "2026-11-01",
    company: {
      razaoSocial: 'Empresa "Fictícia" <script>alert(1)</script>',
      cnpj: "11222333000181",
      cnae: "4120-4",
      mainActivity: "Construção & reforma",
      riskGrade: 3,
      activeEmployees: 10,
    },
    coordinator: {
      name: "Dra. <b>Coordenadora</b> Fictícia",
      crm: "60001",
      registrationUf: "MA",
      rqe: "961",
      rqeExceptionReason: null,
      startsOn: "2026-01-01",
    },
    riskSources: [
      {
        id: "s1",
        kind: "internal",
        origin: "PGR interno",
        title: "PGR <i>fictício</i>",
        version: "Revisão 1",
      },
    ],
    risks: [
      {
        exposureGroup: "Produção <x>",
        jobRole: "Soldador",
        description: "Ruído <contínuo>",
        agentType: "physical",
        possibleInjuries: "PAIR",
      },
    ],
    plan: {
      id: "p1",
      version: 2,
      approvedAt: "2026-10-30T12:00:00.000Z",
      approvedByName: "Dra. Coordenadora Fictícia",
      items: [
        {
          exposureGroup: "Produção <x>",
          jobRole: "Soldador",
          procedureCode: "0281",
          otherDescription: null,
          decision: "kept",
          periodicity: "Anual",
          origin: "suggested",
        },
      ],
    },
    examiners: [{ name: "Dr. Examinador", registration: "CRM 789/MA" }],
    textBlocks: [
      {
        key: "health_actions",
        version: 2,
        body: "Campanha <img src=x onerror=alert(1)> fictícia.\n\nSegundo parágrafo.",
        revertedToDefault: false,
        adoptedDefaultSha256: null,
        templateVersion: PCMSO_TEXT_TEMPLATE_VERSION,
        authorName: "Dra. Coordenadora Fictícia",
        authoredAt: "2026-11-02T10:00:00.000Z",
      },
    ],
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

const content = () => composePcmso(input()) as unknown as ArchivedPcmsoContent;

describe("buildPcmsoPdfHtml", () => {
  it("escapa todo o conteúdo e mostra a faixa de prévia na capa e no rodapé", () => {
    const html = buildPcmsoPdfHtml(content(), options);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>Coordenadora</b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Ruído &lt;contínuo&gt;");
    expect(html).toContain("Construção &amp; reforma");
    expect(html).toContain(PCMSO_PDF_PREVIEW_BANNER);
    expect(html).toContain('class="watermark"');
    const footer = buildPcmsoPdfFooterHtml(content(), options);
    expect(footer).toContain(PCMSO_PDF_PREVIEW_BANNER);
    // v7: a paginação fica no cabeçalho de toda página, com a identificação curta.
    const header = buildPcmsoPdfHeaderHtml(content(), options)!;
    expect(header).toContain('class="pageNumber"');
    expect(header).toContain('class="totalPages"');
    expect(header).toContain("11.222.333/0001-81");
    expect(header).toContain("prévia v3");
    expect(header).not.toContain("<script>alert");
    // Prévia v6 arquivada: sem cabeçalho e com a paginação no rodapé, como antes.
    const v6 = archivedBeforeV7(content(), 6);
    expect(buildPcmsoPdfHeaderHtml(v6, options)).toBeNull();
    expect(buildPcmsoPdfFooterHtml(v6, options)).toContain('class="pageNumber"');
    // Recuo interno dentro da largura (sem margem lateral que estoura a página).
    expect(footer).toMatch(/\.footer \{[^}]*box-sizing: border-box[^}]*padding: 0 12mm/);
    expect(footer).not.toMatch(/margin: 0 12mm/);
    expect(footer).not.toContain("<script>alert");
  });

  it("capa, sumário, seções, tabela de grupos, citação pendente e linha de assinatura vazia", () => {
    const html = buildPcmsoPdfHtml(content(), options);
    expect(html).toContain("11.222.333/0001-81");
    expect(html).toContain("CRM 60001/MA");
    expect(html).toContain("RQE 961");
    expect(html).toContain("01/11/2026 a 31/10/2027");
    expect(html).toContain("Data de emissão da prévia</td><td>01/12/2026");
    expect(html).toContain('<nav class="toc">');
    expect(html).toContain("thead { display: table-header-group; }");
    expect(html).toContain("0281</strong> Audiometria tonal ocupacional");
    expect(html).toMatch(/Pendente: nenhum relatório analítico finalizado/);
    expect(html).toContain("Clínicas ainda sem cadastro.");
    expect(html).toContain('class="sign-line"');
    expect(html).not.toMatch(/<img[^>]+assinatura/i);
    // Texto-base: fixos, padrão não revisado e o texto do coordenador com proveniência.
    expect(html).toContain(escapeLike(getPcmsoTextBlock("medical_records")!.defaultBody));
    expect(html).toContain("Campanha &lt;img src=x onerror=alert(1)&gt; fictícia.");
    expect(html).toContain(
      "Texto do médico responsável · Dra. Coordenadora Fictícia · versão 2 · 02/11/2026",
    );
    expect(html).toContain("ainda não revisado pelo médico responsável");
  });

  it("cita o relatório finalizado com id, versão, período e SHA-256", () => {
    const html = buildPcmsoPdfHtml(
      composePcmso(
        input({
          analyticalReport: {
            id: "rel-1",
            version: 4,
            periodStart: "2025-11-01",
            periodEnd: "2026-10-31",
            contentSha256: "b".repeat(64),
            finalizedOn: "2026-11-05",
          },
        }),
      ) as unknown as ArchivedPcmsoContent,
      options,
    );
    expect(html).toContain("rel-1");
    expect(html).toContain("01/11/2025 a 31/10/2026");
    expect(html).toContain("05/11/2026");
    expect(html).toContain("b".repeat(64));
  });

  it("sem dado clínico individual: campos estranhos ao PCMSO não são lidos", () => {
    const polluted = {
      ...content(),
      employees: [{ fullName: "Trabalhador Fictício", cpf: "00000000191" }],
      clinicalRecords: [{ cid: "H83.3", diagnosis: "Diagnóstico fictício" }],
    } as ArchivedPcmsoContent;
    const html = buildPcmsoPdfHtml(polluted, options);
    for (const leak of [
      "Trabalhador Fictício",
      "00000000191",
      "H83.3",
      "Diagnóstico fictício",
    ])
      expect(html).not.toContain(leak);
  });

  it("logo só se for data URI de imagem raster válida", () => {
    expect(buildPcmsoPdfHtml(content(), { ...options, logoDataUrl: PNG })).toContain(
      `<img src="${PNG}"`,
    );
    for (const bad of [
      "https://example.test/logo.png",
      "data:image/svg+xml;base64,PHN2Zz4=",
      'data:image/png;base64,AAA" onerror="x',
      null,
    ])
      expect(
        buildPcmsoPdfHtml(content(), { ...options, logoDataUrl: bad }),
      ).not.toContain("<img src=");
  });

  it("prévia v3 arquivada: renderiza sem texto-base e sem inventar seções", () => {
    const v3 = { ...content(), schemaVersion: 3 } as ArchivedPcmsoContent;
    delete v3.textTemplate;
    delete v3.examPlanByType;
    delete v3.schedule;
    v3.company = { ...v3.company, logo: undefined };
    const html = buildPcmsoPdfHtml(v3, options);
    expect(html).toContain("Identificação da empresa");
    expect(html).toContain("Riscos, exames e periodicidade por GES e função");
    expect(html).not.toContain("Prontuário médico e sigilo");
    expect(html).not.toContain(escapeLike(getPcmsoTextBlock("objective")!.defaultBody));
    expect(html).toContain("esquema v3");
    expect(html).not.toContain("Exames por tipo de exame ocupacional");
    expect(html).not.toContain("Cronograma nominal de exames");
    // v1: sem critérios nem relatório analítico.
    const v1 = { ...v3, schemaVersion: 1 } as ArchivedPcmsoContent;
    delete v1.interpretation;
    delete v1.analyticalReport;
    const old = buildPcmsoPdfHtml(v1, options);
    expect(old).not.toContain("Critérios de interpretação");
    expect(old).not.toContain("Relatório analítico");
  });

  it("v5: tabelas por tipo de exame e cronograma nominal com cabeçalho repetível e escape", () => {
    const v5 = composePcmso(
      input({
        plan: {
          ...input().plan,
          items: [
            {
              ...input().plan.items[0],
              examTypes: ["admissional", "periodic", "dismissal"],
              periodicityMonths: 12,
              clinicName: "Clínica <Fictícia>",
              gesId: "g1",
            },
          ],
        },
        scheduleSources: {
          companyId: "c1",
          today: "2026-12-01",
          employees: [
            {
              id: "e1",
              name: "Ana <EXEMPLO>",
              status: "active",
              gesId: "g1",
              gesName: "Produção <x>",
              jobRoleTitle: "Soldador",
              admissionDate: "2025-02-01",
            },
            {
              id: "e2",
              name: "Sem GES EXEMPLO",
              status: "active",
              gesId: null,
              gesName: null,
              jobRoleTitle: null,
              admissionDate: null,
            },
          ],
          examsByEmployee: { e1: [{ performedAt: "2026-03-15", companyId: "c1" }] },
          // O complementar do item conta do último do MESMO procedimento na empresa.
          proceduresByEmployee: {
            e1: [
              {
                procedureCode: input().plan.items[0].procedureCode,
                otherDescription: input().plan.items[0].otherDescription,
                performedAt: "2026-03-15",
                companyId: "c1",
              },
            ],
          },
        },
      }),
    ) as unknown as ArchivedPcmsoContent;
    const html = buildPcmsoPdfHtml(v5, options);
    expect(html).toContain("esquema v8");
    expect(html).toContain("Planejamento dos exames");
    expect(html).toContain("Exames do plano aprovado em cada tipo de exame ocupacional");
    expect(html).toContain("A cada 12 meses");
    expect(html).toContain("Clínica &lt;Fictícia&gt;");
    expect(html).toContain("Cronograma nominal de exames");
    // v7: colunas da finalidade (com a situação em texto) e "Periodicidade" sem quebra.
    expect(html).toContain(
      '<table class="grid schedule schedule-v7"><thead><tr><th class="wk">Trabalhador</th><th class="fg">Função + GES</th><th class="ex">Exame</th><th class="ty">Tipo</th><th class="pe">Periodicidade</th><th class="month">Mês previsto</th><th class="st">Situação</th><th class="cl">Local</th></tr></thead>',
    );
    expect(html).toContain(
      "table.schedule-v7 th.pe { width: 10%; white-space: nowrap; }",
    );
    // Prévia v6 arquivada mantém o cronograma de antes (mesmas colunas e estilo).
    const v6Html = buildPcmsoPdfHtml(archivedBeforeV7(v5, 6), options);
    expect(v6Html).toMatch(
      /<table class="grid schedule"><thead><tr><th class="fg">Função \+ GES<\/th><th class="ex">Exame<\/th><th class="ty">Tipo<\/th><th class="pe">Periodicidade<\/th><th class="wk">Trabalhador<\/th><th class="month">Mês previsto<\/th><th class="cl">Clínica\/local<\/th>/,
    );
    expect(v6Html).not.toContain("schedule-v7");
    expect(html).toContain("Ana &lt;EXEMPLO&gt;");
    expect(html).toContain("03/2027");
    expect(html).toContain('class="row-warning"');
    expect(html).not.toContain("<EXEMPLO>");
    // Impressão avulsa do cronograma: sem capa nem sumário, com a faixa de prévia.
    const only = buildPcmsoPdfHtml(v5, { ...options, scheduleOnly: true });
    expect(only).toContain("Cronograma nominal de exames — PCMSO");
    expect(only).toContain(PCMSO_PDF_PREVIEW_BANNER);
    expect(only).not.toContain("Sumário");
    expect(only).toContain("Ana &lt;EXEMPLO&gt;");
    // Prévia antiga impressa avulsa avisa em vez de inventar.
    const old = { ...v5 } as ArchivedPcmsoContent;
    delete old.schedule;
    expect(buildPcmsoPdfHtml(old, { ...options, scheduleOnly: true })).toContain(
      "não tem cronograma nominal",
    );
  });

  it("v6 (NOB-108): campanhas da empresa na seção de ações de saúde, com escape", () => {
    const v6 = composePcmso(
      input({
        healthCampaigns: [
          {
            catalogCode: "MS-OUTUBRO-ROSA",
            theme: "Outubro Rosa <script>x</script>",
            periodStart: "2027-10-01",
            periodEnd: "2027-10-31",
            targetAudience: "Trabalhadoras & todos",
            responsibleName: "Enf. Fictícia",
            status: "planned",
          },
          {
            catalogCode: null,
            theme: "Ginástica laboral",
            periodStart: "2027-03-03",
            periodEnd: "2027-03-03",
            targetAudience: "Produção",
            responsibleName: "SESMT fictício",
            status: "done",
          },
          {
            catalogCode: null,
            theme: "Cancelada fictícia",
            periodStart: "2027-02-01",
            periodEnd: "2027-02-28",
            targetAudience: "Todos",
            responsibleName: "Ninguém",
            status: "cancelled",
          },
        ],
      }),
    ) as unknown as ArchivedPcmsoContent;
    const html = buildPcmsoPdfHtml(v6, options);
    expect(html).toContain("Campanhas de saúde do ciclo");
    expect(html).toContain('<table class="grid campaigns">');
    expect(html).toContain("Outubro Rosa &lt;script&gt;x&lt;/script&gt;");
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("Trabalhadoras &amp; todos");
    expect(html).toContain("01/10/2027 a 31/10/2027");
    expect(html).toContain("03/03/2027");
    expect(html).toContain("Sugestão do catálogo (Lei federal)");
    expect(html).toContain("Campanha própria da empresa");
    expect(html).toContain("Realizada");
    expect(html).not.toContain("Cancelada fictícia");
    // A seção fica dentro de "Planejamento das ações de saúde", depois do texto do bloco.
    const actions = html.indexOf('id="acoes"');
    expect(html.indexOf("Campanhas de saúde do ciclo")).toBeGreaterThan(actions);
    expect(html.indexOf("Campanhas de saúde do ciclo")).toBeLessThan(
      html.indexOf('id="primeiros-socorros"'),
    );
    expect(html).toContain("table.campaigns");
    // Nunca o catálogo inteiro.
    expect(html).not.toContain("Hanseníase");
    const empty = buildPcmsoPdfHtml(content(), options);
    expect(empty).toContain("Nenhuma campanha de saúde planejada pela empresa");
  });

  it("prévia v5 arquivada (antes da NOB-108) gera exatamente o mesmo HTML de antes", () => {
    const v5 = archivedBeforeV7(content(), 5);
    delete v5.healthCampaigns;
    v5.textTemplate = { ...v5.textTemplate, version: "pcmso-texto-2026.12-2" };
    const html = buildPcmsoPdfHtml(v5, options);
    expect(html).not.toContain("Campanhas de saúde do ciclo");
    expect(html).not.toContain("table.campaigns");
    // SHA-256 do HTML gerado pelo template anterior (bc8a0016) para o mesmo conteúdo.
    expect(createHash("sha256").update(html).digest("hex")).toBe(
      "447c0ebe3d6f01eef2034e14c53268b0ac9e370acdea85ef2378fb0961608931",
    );
  });

  it("NOB-110: plano sem atividade crítica não ganha chave nem seção (conteúdo e HTML iguais)", () => {
    const plain = composePcmso(input());
    expect("criticalActivities" in plain).toBe(false);
    const empty = composePcmso(
      input({ plan: { ...input().plan, criticalActivities: [] } }),
    );
    expect(empty).toEqual(plain);
    // v7: a seção existe sempre, com "não se aplica" quando o plano não declara atividade crítica.
    const html = buildPcmsoPdfHtml(plain as unknown as ArchivedPcmsoContent, options);
    expect(html).toContain("Atividades críticas e aptidões específicas</h2>");
    expect(html).toMatch(
      /Não se aplica\.<\/strong> O plano de exames aprovado não declara atividade crítica/,
    );
    // Prévia v6 arquivada sem a chave: sem a seção, como antes.
    const v6 = archivedBeforeV7(plain as unknown as ArchivedPcmsoContent, 6);
    expect(buildPcmsoPdfHtml(v6, options)).not.toContain("Atividades críticas");
  });

  it("NOB-110: atividades críticas do plano aparecem em GES/função, com a referência da aptidão", () => {
    const composed = composePcmso(
      input({
        plan: {
          ...input().plan,
          criticalActivities: [
            { exposureGroup: "Manutenção", jobRole: "", activityCode: "height_work" },
            { exposureGroup: "Manutenção", jobRole: "", activityCode: "ecg" },
          ],
        },
      }),
    );
    // Fora do catálogo fechado (ex.: "ecg") nunca entra.
    expect(composed.criticalActivities).toEqual({
      reference: "NR-7 7.5.3; NR-7 7.5.19.2",
      basis: expect.stringContaining("o sistema não infere aptidão"),
      items: [
        {
          exposureGroup: "Manutenção",
          jobRole: "",
          activityCode: "height_work",
          label: "Trabalho em altura",
          reference: "NR-35 35.4.4.1",
        },
      ],
    });
    // v7: seção própria, depois das condutas e antes do programa anual (ordem da estrutura-alvo).
    const html = buildPcmsoPdfHtml(composed as unknown as ArchivedPcmsoContent, options);
    const section = html.indexOf('id="atividades-criticas"');
    expect(section).toBeGreaterThan(html.indexOf('id="condutas"'));
    expect(section).toBeLessThan(html.indexOf('id="acoes"'));
    const table = html.indexOf("<td>Trabalho em altura</td><td>NR-35 35.4.4.1</td>");
    expect(table).toBeGreaterThan(section);
    expect(table).toBeLessThan(html.indexOf('id="acoes"'));
    expect(html).toContain("todas as funções");
    expect(html).not.toContain(
      "Não se aplica.</strong> O plano de exames aprovado não declara",
    );
    // Prévia v6 arquivada: o bloco continua entre os grupos e as tabelas por tipo.
    const v6 = buildPcmsoPdfHtml(
      archivedBeforeV7(composed as unknown as ArchivedPcmsoContent, 6),
      options,
    );
    const block = v6.indexOf("Atividades críticas e aptidões específicas no ASO");
    expect(block).toBeGreaterThan(v6.indexOf('id="grupos"'));
    expect(block).toBeLessThan(v6.indexOf('id="exames-por-tipo"'));
  });

  it("determinístico: o mesmo conteúdo arquivado gera o mesmo HTML", () => {
    expect(buildPcmsoPdfHtml(content(), options)).toBe(
      buildPcmsoPdfHtml(content(), options),
    );
  });
});

describe("PCMSO de empresa com CNPJ (F6c1, CAEPF)", () => {
  // Medidos antes da F6c1 (7b99d956): a inscrição por CAEPF só acrescenta campos quando a empresa
  // escolhe o CAEPF; o conteúdo e o PDF de empresa com CNPJ não mudam (nenhuma versão nova).
  it("mesmo hash de conteúdo e mesma renderização do PDF e do cabeçalho", () => {
    const composed = composePcmso(input());
    const sha = (value: string) => createHash("sha256").update(value).digest("hex");
    const measured = {
      content: pcmsoContentHash(composed),
      html: sha(buildPcmsoPdfHtml(composed as unknown as ArchivedPcmsoContent, options)),
      header: sha(
        buildPcmsoPdfHeaderHtml(composed as unknown as ArchivedPcmsoContent, options) ??
          "",
      ),
    };
    // eslint-disable-next-line no-console
    if (process.env.ASO_HASH_DUMP) console.log("pcmso", JSON.stringify(measured));
    expect(measured).toEqual({
      content: "0c8ab0f7a3c0e4aedb0b027715c0fc2c615a1b69ea23c826d88ea56c5e59e078",
      html: "9c15130e579e57c4dd38c5c91d51bfba18536b965322f8cf2cbb05d634e43719",
      header: "df06069965a8cca5e8c082b44f8e3d44f542da5b3ef81243cd88d342d2ee3f6f",
    });
  });
});

/** Primeiro trecho do texto padrão, já escapado como no HTML. */
function escapeLike(value: string): string {
  return value.slice(0, 60).replace(/&/g, "&amp;");
}

describe("NOB-110 (P1-01): versão para assinatura do PCMSO", () => {
  const signing = { ...options, variant: "signing" as const };

  it("a prévia (padrão) não muda com a variante", () => {
    const c = content();
    expect(buildPcmsoPdfHtml(c, { ...options, variant: "preview" })).toBe(
      buildPcmsoPdfHtml(c, options),
    );
    expect(buildPcmsoPdfFooterHtml(c, { ...options, variant: "preview" })).toBe(
      buildPcmsoPdfFooterHtml(c, options),
    );
    expect(buildPcmsoPdfHeaderHtml(c, { ...options, variant: "preview" })).toBe(
      buildPcmsoPdfHeaderHtml(c, options),
    );
  });

  it("sem faixa nem marca de prévia, sem 'sem validade', com o aviso próprio, mesmo SHA do conteúdo", () => {
    const c = content();
    const html = buildPcmsoPdfHtml(c, signing);
    expect(html).not.toMatch(/PRÉVIA|sem validade|[Pp]révia v\d|da prévia<\/td>/);
    expect(html).not.toContain('class="watermark"');
    expect(html).not.toContain("Esta prévia não foi assinada");
    expect(html).toContain(PCMSO_PDF_SIGNING_NOTICE);
    expect(html).toContain("só tem validade depois de assinado");
    expect(html).toContain(`SHA-256 do conteúdo ${options.contentSha256}`);
    expect(html).not.toMatch(/assinado digitalmente|assinatura digital validada/i);
    const footer = buildPcmsoPdfFooterHtml(c, signing);
    expect(footer).toContain(PCMSO_PDF_SIGNING_FOOTER);
    expect(footer).not.toMatch(/PRÉVIA|prévia|sem validade/);
    const header = buildPcmsoPdfHeaderHtml(c, signing)!;
    expect(header).not.toMatch(/prévia/);
    expect(header).toContain("para assinatura");
  });

  it("só existe no leiaute definitivo e nunca no cronograma avulso", () => {
    const legacy = { ...content(), schemaVersion: 4 } as ArchivedPcmsoContent;
    expect(() => buildPcmsoPdfHtml(legacy, signing)).toThrow(/leiaute definitivo/);
    expect(() => buildPcmsoPdfFooterHtml(legacy, signing)).toThrow(/leiaute definitivo/);
    expect(() =>
      buildPcmsoPdfHtml(content(), { ...signing, scheduleOnly: true }),
    ).toThrow(/leiaute definitivo/);
  });
});
