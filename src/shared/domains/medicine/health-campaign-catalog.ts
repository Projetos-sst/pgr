/**
 * Catálogo de campanhas de saúde SUGERIDAS (NOB-108). Fonte: pesquisa
 * `04b-CALENDARIO-CAMPANHAS-MS.md` (consulta de 10/12/2026), só os 22 itens verificados em fonte
 * oficial (Calendário da Saúde do Ministério da Saúde ou lei federal conferida no Planalto). Os dados
 * ficam em código, versionados: nada é buscado em tempo de execução.
 *
 * Regras (resposta do médico, P5):
 * - O calendário é SUGESTÃO, nunca obrigação: nenhuma entrada é obrigatória (`mandatory: false`).
 *   Nenhuma campanha desta lista é exigência da NR-7.
 * - Cada empresa planeja as suas campanhas com tema, período, público-alvo, responsável e registro
 *   da realização (`company_health_campaigns`).
 * - Período `variable`: as datas mudam a cada ano (ex.: vacinação contra influenza). As datas do ano
 *   de referência NUNCA são reaproveitadas para outro ano: quem planeja confirma o período.
 * - O público sugerido é proposta técnica da pesquisa, não vem das fontes (exceto os grupos da
 *   campanha de influenza, que vêm do comunicado do MS).
 *
 * Mudar qualquer entrada exige trocar `HEALTH_CAMPAIGN_CATALOG_VERSION` (a versão vai para a
 * campanha criada a partir do catálogo).
 */
export const HEALTH_CAMPAIGN_CATALOG_VERSION = "campanhas-ms-2026.12-1";
/** Data da consulta às fontes oficiais. */
export const HEALTH_CAMPAIGN_CATALOG_REFERENCE_DATE = "2026-12-10";

export const HEALTH_CAMPAIGN_SOURCES = [
  "ms_calendar",
  "federal_law",
  "internal_suggestion",
  "occupational_action",
] as const;
export type HealthCampaignSource = (typeof HEALTH_CAMPAIGN_SOURCES)[number];

export const HEALTH_CAMPAIGN_SOURCE_LABELS: Record<HealthCampaignSource, string> = {
  ms_calendar: "Ministério da Saúde",
  federal_law: "Lei federal",
  internal_suggestion: "Sugestão interna",
  occupational_action: "Ação ocupacional",
};

export const HEALTH_CAMPAIGN_CATEGORIES = [
  "mental_health",
  "chronic_disease",
  "cancer",
  "immunization",
  "infectious_disease",
  "hearing",
  "tobacco",
  "donation",
  "maternal_health",
  "patient_safety",
  "work_safety",
] as const;
export type HealthCampaignCategory = (typeof HEALTH_CAMPAIGN_CATEGORIES)[number];

export const HEALTH_CAMPAIGN_CATEGORY_LABELS: Record<HealthCampaignCategory, string> = {
  mental_health: "Saúde mental",
  chronic_disease: "Doenças crônicas",
  cancer: "Câncer",
  immunization: "Imunização",
  infectious_disease: "Doenças infecciosas",
  hearing: "Saúde auditiva",
  tobacco: "Tabagismo",
  donation: "Doação",
  maternal_health: "Saúde materna",
  patient_safety: "Segurança do paciente",
  work_safety: "Saúde e segurança no trabalho",
};

/**
 * Período sugerido: meses fixos (1–12, o dia pode variar dentro do mês) ou `variable` (datas que
 * mudam a cada ano; o rótulo vale só para `referenceYear` e o período precisa ser confirmado).
 */
export type HealthCampaignSuggestedPeriod =
  | { kind: "months"; months: readonly number[]; label: string }
  | { kind: "variable"; label: string; referenceYear: number };

export type HealthCampaignCatalogEntry = {
  code: string;
  theme: string;
  description: string;
  source: HealthCampaignSource;
  /** Número da lei (só `federal_law`, conferida no Planalto); `null` nas demais. */
  legalRef: string | null;
  officialUrl: string;
  category: HealthCampaignCategory;
  suggestedPeriod: HealthCampaignSuggestedPeriod;
  suggestedAudience: string;
  /** Ano das fontes consultadas. */
  referenceYear: number;
  /** Sempre `false`: o catálogo é sugestão (P5). */
  mandatory: false;
};

const MS = "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude";
const YEAR = 2026;

const months = (label: string, ...list: number[]): HealthCampaignSuggestedPeriod => ({
  kind: "months",
  months: list,
  label,
});

export const HEALTH_CAMPAIGN_CATALOG: readonly HealthCampaignCatalogEntry[] = [
  {
    code: "MS-JANEIRO-ROXO",
    theme: "Hanseníase",
    description:
      "Conscientização sobre sinais da hanseníase, diagnóstico precoce e combate ao preconceito.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/janeiro`,
    category: "infectious_disease",
    suggestedPeriod: months(
      "Janeiro (último domingo: Dia Mundial e Nacional de Combate à Hanseníase)",
      1,
    ),
    suggestedAudience: "Todos os trabalhadores",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-JANEIRO-BRANCO",
    theme: "Saúde mental",
    description:
      "Promoção de hábitos e ambientes saudáveis e prevenção da dependência química e do suicídio.",
    source: "federal_law",
    legalRef: "Lei nº 14.556/2023",
    officialUrl:
      "https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2023/lei/L14556.htm",
    category: "mental_health",
    suggestedPeriod: months("Janeiro", 1),
    suggestedAudience: "Todos; prioridade para setores com fatores psicossociais no PGR",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-DIA-MUNDIAL-AUDICAO",
    theme: "Prevenção da surdez e da perda auditiva",
    description:
      "Orientação sobre cuidados com a audição e conservação auditiva para expostos a ruído.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/marco`,
    category: "hearing",
    suggestedPeriod: months("03/03", 3),
    suggestedAudience: "Trabalhadores expostos a ruído (NR-07 Anexo II)",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-INFLUENZA-2026",
    theme: "Campanha Nacional de Vacinação contra a Influenza",
    description:
      "Incentivo à vacinação contra a gripe dos grupos prioritários definidos pelo Ministério da Saúde.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl:
      "https://www.gov.br/saude/pt-br/assuntos/noticias/2026/marco/dia-d-campanha-nacional-de-vacinacao-contra-a-influenza-comeca-neste-sabado-28",
    category: "immunization",
    suggestedPeriod: {
      kind: "variable",
      label: "28/03 a 30/05/2026 (NE, CO, S, SE); Região Norte no 2º semestre",
      referenceYear: 2026,
    },
    suggestedAudience:
      "Grupos da campanha (inclui trabalhadores da saúde, segurança e salvamento, caminhoneiros, transporte coletivo, portuários, correios)",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-SEMANA-MUNDIAL-IMUNIZACAO",
    theme: "Imunização",
    description:
      "Revisão da situação vacinal e incentivo à atualização da carteira de vacinação.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/abril`,
    category: "immunization",
    suggestedPeriod: months("24 a 30/04", 4),
    suggestedAudience: "Todos (atualização da carteira vacinal ocupacional)",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-ABRIL-SEGURANCA-PACIENTE",
    theme: "Segurança do paciente",
    description:
      "Boas práticas para reduzir riscos de incidentes no cuidado em serviços de saúde.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/abril`,
    category: "patient_safety",
    suggestedPeriod: months("Abril", 4),
    suggestedAudience: "Equipes de saúde (clínicas e ambulatórios)",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-28-ABRIL-VITIMAS-TRABALHO",
    theme: "Dia Nacional em Memória das Vítimas de Acidentes e Doenças do Trabalho",
    description:
      "Data de reflexão sobre acidentes e doenças do trabalho e reforço das medidas de prevenção.",
    source: "federal_law",
    legalRef: "Lei nº 11.121/2005",
    officialUrl:
      "https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2005/lei/l11121.htm",
    category: "work_safety",
    suggestedPeriod: months("28/04", 4),
    suggestedAudience: "Todos; CIPA e SESMT",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-HIPERTENSAO",
    theme: "Prevenção e combate à hipertensão arterial",
    description:
      "Aferição de pressão, orientação sobre fatores de risco e acompanhamento de quem já tem diagnóstico.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: MS,
    category: "chronic_disease",
    suggestedPeriod: months("26/04 (Dia Nacional) e 17/05 (Dia Mundial)", 4, 5),
    suggestedAudience: "Todos; portadores de doenças crônicas",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-DIA-MUNDIAL-SEM-TABACO",
    theme: "Tabagismo",
    description:
      "Informação sobre os danos do tabaco e apoio a quem quer parar de fumar.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/maio`,
    category: "tobacco",
    suggestedPeriod: months("31/05", 5),
    suggestedAudience: "Todos",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-JUNHO-VERMELHO",
    theme: "Doação de sangue",
    description: "Mobilização para a doação voluntária e regular de sangue.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/junho`,
    category: "donation",
    suggestedPeriod: months("Junho (14/06: Dia Mundial do Doador de Sangue)", 6),
    suggestedAudience: "Todos",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-DIA-NACIONAL-DIABETES",
    theme: "Diabetes",
    description:
      "Orientação sobre prevenção, sinais de alerta e controle do diabetes no dia a dia.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/junho`,
    category: "chronic_disease",
    suggestedPeriod: months("26/06", 6),
    suggestedAudience: "Todos; portadores de doenças crônicas",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-JULHO-AMARELO",
    theme: "Hepatites virais",
    description: "Prevenção, testagem e vacinação contra as hepatites virais.",
    source: "federal_law",
    legalRef: "Lei nº 13.802/2019",
    officialUrl:
      "https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2019/lei/l13802.htm",
    category: "infectious_disease",
    suggestedPeriod: months(
      "Julho (28/07: Dia Mundial de Luta contra as Hepatites Virais)",
      7,
    ),
    suggestedAudience: "Todos; expostos a agentes biológicos",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-AGOSTO-DOURADO",
    theme: "Aleitamento materno",
    description:
      "Apoio à amamentação e às condições de trabalho de gestantes e lactantes.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/agosto`,
    category: "maternal_health",
    suggestedPeriod: months("Agosto", 8),
    suggestedAudience: "Trabalhadoras gestantes e lactantes; gestores",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-COMBATE-AO-FUMO",
    theme: "Dia Nacional de Combate ao Fumo",
    description: "Reforço das ações de prevenção e de cessação do tabagismo.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/agosto`,
    category: "tobacco",
    suggestedPeriod: months("29/08", 8),
    suggestedAudience: "Todos",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-SETEMBRO-AMARELO",
    theme: "Prevenção da automutilação e do suicídio; saúde mental",
    description:
      "Acolhimento, informação sobre a rede de apoio e preparo das lideranças para identificar sinais de sofrimento.",
    source: "federal_law",
    legalRef: "Lei nº 15.199/2025",
    officialUrl:
      "https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/L15199.htm",
    category: "mental_health",
    suggestedPeriod: months("Setembro (10/09 e 17/09)", 9),
    suggestedAudience: "Todos; lideranças",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-SETEMBRO-VERDE",
    theme: "Doação de órgãos",
    description:
      "Informação sobre a doação de órgãos e a importância de comunicar a decisão à família.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/setembro`,
    category: "donation",
    suggestedPeriod: months("Setembro (27/09: Dia Nacional de Doação de Órgãos)", 9),
    suggestedAudience: "Todos",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-OUTUBRO-ROSA",
    theme: "Câncer de mama",
    description:
      "Conscientização sobre o câncer de mama, o rastreamento e o diagnóstico precoce.",
    source: "federal_law",
    legalRef: "Lei nº 13.733/2018",
    officialUrl:
      "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13733.htm",
    category: "cancer",
    suggestedPeriod: months("Outubro", 10),
    suggestedAudience: "Trabalhadoras; todos para conscientização",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-DIA-MUNDIAL-SAUDE-MENTAL",
    theme: "Saúde mental",
    description:
      "Promoção do cuidado com a saúde mental e divulgação dos canais de apoio disponíveis.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/outubro`,
    category: "mental_health",
    suggestedPeriod: months("10/10", 10),
    suggestedAudience: "Todos",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-DIA-NACIONAL-VACINACAO",
    theme: "Vacinação",
    description: "Incentivo à atualização do calendário vacinal.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/outubro`,
    category: "immunization",
    suggestedPeriod: months("17/10", 10),
    suggestedAudience: "Todos",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-NOVEMBRO-AZUL",
    theme: "Câncer de próstata e saúde do homem",
    description:
      "Cuidado integral com a saúde do homem e informação sobre o câncer de próstata.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/novembro`,
    category: "cancer",
    suggestedPeriod: months(
      "Novembro (17/11: Dia Nacional de Combate ao Câncer de Próstata)",
      11,
    ),
    suggestedAudience: "Trabalhadores homens",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-DEZEMBRO-VERMELHO",
    theme: "Prevenção ao HIV/AIDS e outras ISTs",
    description: "Prevenção, testagem e combate ao estigma do HIV/AIDS e de outras ISTs.",
    source: "federal_law",
    legalRef: "Lei nº 13.504/2017",
    officialUrl:
      "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2017/lei/l13504.htm",
    category: "infectious_disease",
    suggestedPeriod: months("Dezembro (01/12: Dia Mundial de Luta contra a Aids)", 12),
    suggestedAudience: "Todos",
    referenceYear: YEAR,
    mandatory: false,
  },
  {
    code: "MS-DEZEMBRO-LARANJA",
    theme: "Câncer de pele",
    description: "Proteção contra a radiação solar e atenção a lesões suspeitas na pele.",
    source: "ms_calendar",
    legalRef: null,
    officialUrl: `${MS}/dezembro`,
    category: "cancer",
    suggestedPeriod: months("Dezembro", 12),
    suggestedAudience: "Trabalhadores a céu aberto (radiação solar)",
    referenceYear: YEAR,
    mandatory: false,
  },
];

export function getHealthCampaignCatalogEntry(
  code: string,
): HealthCampaignCatalogEntry | null {
  return HEALTH_CAMPAIGN_CATALOG.find((entry) => entry.code === code) ?? null;
}

/** Rótulo curto da origem para o seletor (MS / lei federal / sugestão interna). */
export function healthCampaignSourceLabel(entry: HealthCampaignCatalogEntry): string {
  const base = HEALTH_CAMPAIGN_SOURCE_LABELS[entry.source];
  return entry.legalRef ? `${base} · ${entry.legalRef}` : base;
}

export const HEALTH_CAMPAIGN_VARIABLE_PERIOD_LABEL = "data variável — confirme o período";

/** Entrada de data variável fora do ano de referência: só o tema vem do catálogo. */
export const HEALTH_CAMPAIGN_COMPANY_PERIOD_LABEL =
  "tema do catálogo, período definido pela empresa";

/**
 * Como a entrada aparece na sugestão de um ano. Data variável só vale no ano de referência (com o
 * período a confirmar); em outro ano, a empresa define o período. Período fixo: o sugerido.
 */
export function catalogPeriodForYear(
  entry: HealthCampaignCatalogEntry,
  year: number,
): { label: string; needsPeriod: boolean } {
  if (entry.suggestedPeriod.kind === "months")
    return { label: entry.suggestedPeriod.label, needsPeriod: false };
  return year === entry.suggestedPeriod.referenceYear
    ? {
        label: `${entry.suggestedPeriod.label} · ${HEALTH_CAMPAIGN_VARIABLE_PERIOD_LABEL}`,
        needsPeriod: true,
      }
    : { label: HEALTH_CAMPAIGN_COMPANY_PERIOD_LABEL, needsPeriod: true };
}

const pad = (n: number) => String(n).padStart(2, "0");
function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Período sugerido para um ano: do 1º dia do primeiro mês ao último dia do último mês. Período
 * `variable` → `null` (as datas do ano de referência não valem para outro ano; quem planeja
 * confirma).
 */
export function suggestedPeriodForYear(
  entry: HealthCampaignCatalogEntry,
  year: number,
): { start: string; end: string } | null {
  if (entry.suggestedPeriod.kind === "variable") return null;
  const list = [...entry.suggestedPeriod.months].sort((a, b) => a - b);
  const first = list[0]!;
  const last = list[list.length - 1]!;
  return {
    start: `${year}-${pad(first)}-01`,
    end: `${year}-${pad(last)}-${pad(lastDayOfMonth(year, last))}`,
  };
}
