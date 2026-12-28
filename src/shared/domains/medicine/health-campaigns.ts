import { z } from "zod";

import { optionalIsoDate, optionalString, requiredString } from "../pgr/form-fields";
import {
  catalogPeriodForYear,
  getHealthCampaignCatalogEntry,
  HEALTH_CAMPAIGN_CATALOG,
  HEALTH_CAMPAIGN_COMPANY_PERIOD_LABEL,
  HEALTH_CAMPAIGN_SOURCE_LABELS,
  HEALTH_CAMPAIGN_VARIABLE_PERIOD_LABEL,
  suggestedPeriodForYear,
} from "./health-campaign-catalog";

/**
 * Campanhas e ações de saúde da empresa (NOB-108; resposta do médico, P5). O calendário do
 * Ministério da Saúde é sugestão; cada empresa planeja as suas com cinco campos obrigatórios:
 * tema, período (mês/período), público-alvo, responsável e — ao concluir — o registro da
 * realização. Ação administrativa de promoção da saúde: sem dado clínico individual.
 */
export const HEALTH_CAMPAIGN_STATUSES = [
  "planned",
  "in_progress",
  "done",
  "cancelled",
] as const;
export type HealthCampaignStatus = (typeof HEALTH_CAMPAIGN_STATUSES)[number];

export const HEALTH_CAMPAIGN_STATUS_LABELS: Record<HealthCampaignStatus, string> = {
  planned: "Planejada",
  in_progress: "Em andamento",
  done: "Realizada",
  cancelled: "Cancelada",
};

export const HEALTH_CAMPAIGN_STATUS_TONES: Record<
  HealthCampaignStatus,
  "green" | "amber" | "red" | "neutral"
> = {
  planned: "neutral",
  in_progress: "amber",
  done: "green",
  cancelled: "red",
};

/** Aviso de privacidade mostrado nos formulários (sem dado clínico individual). */
export const HEALTH_CAMPAIGN_NO_CLINICAL_DATA_NOTICE =
  "Campanha de promoção da saúde é ação coletiva e administrativa: não registre nome de trabalhador, diagnóstico, resultado de exame nem outro dado clínico individual. Informe só o que foi feito e o número de participantes.";

export const HEALTH_CAMPAIGN_DELETE_ONLY_PLANNED_MESSAGE =
  "Só campanha planejada pode ser excluída. Campanha iniciada, realizada ou cancelada fica no histórico: cancele em vez de excluir.";

export const HEALTH_CAMPAIGN_DUPLICATE_MESSAGE =
  "A empresa já tem esta campanha do catálogo planejada neste ano.";

/**
 * Transições de situação permitidas (a trigger `trg_company_health_campaigns_status` repete no
 * banco). Realizada é final: o registro da realização só é corrigido pelo registro da realização.
 * Cancelada só volta a planejada; não vira realizada sem passar por planejada ou em andamento.
 */
export const HEALTH_CAMPAIGN_TRANSITIONS: Record<
  HealthCampaignStatus,
  readonly HealthCampaignStatus[]
> = {
  planned: ["in_progress", "done", "cancelled"],
  in_progress: ["done", "cancelled", "planned"],
  cancelled: ["planned"],
  done: [],
};

/** Manter a mesma situação é sempre permitido; mudar segue `HEALTH_CAMPAIGN_TRANSITIONS`. */
export function canChangeHealthCampaignStatus(
  from: HealthCampaignStatus,
  to: HealthCampaignStatus,
): boolean {
  return from === to || HEALTH_CAMPAIGN_TRANSITIONS[from].includes(to);
}

/** Situações oferecidas no formulário: a atual e as permitidas a partir dela. */
export function healthCampaignStatusOptions(
  current: HealthCampaignStatus,
): HealthCampaignStatus[] {
  return [current, ...HEALTH_CAMPAIGN_TRANSITIONS[current]];
}

export function healthCampaignTransitionMessage(
  from: HealthCampaignStatus,
  to: HealthCampaignStatus,
): string {
  if (from === "done")
    return "Campanha realizada é final: a situação não muda. Para corrigir o registro, use o registro da realização.";
  if (from === "cancelled" && to === "done")
    return "Campanha cancelada não vira realizada direto: volte a situação para planejada antes.";
  return `Mudança de situação não permitida: ${HEALTH_CAMPAIGN_STATUS_LABELS[from]} → ${HEALTH_CAMPAIGN_STATUS_LABELS[to]}.`;
}

export const HEALTH_CAMPAIGN_EXECUTION_LOCKED_MESSAGE =
  "Campanha realizada: data, registro, participantes e evidência só mudam pelo registro da realização.";

export const HEALTH_CAMPAIGN_RESPONSIBLE_MESSAGE =
  "O responsável indicado precisa ser da equipe do escritório (administrador ou colaborador) com acesso a esta empresa.";

/** Papéis de domínio da equipe do escritório que podem ser responsáveis por campanha. */
const STAFF_ROLES = new Set(["owner", "collaborator"]);

/**
 * Membro do escritório elegível como responsável: administrador ou colaborador, sem restrição de
 * empresa ou restrito a esta mesma empresa. `role` já normalizado (`toDomainRole`).
 */
export function isEligibleCampaignResponsible(
  member: { role: string; scopedCompanyId: string | null },
  companyId: string,
): boolean {
  return (
    STAFF_ROLES.has(member.role) &&
    (member.scopedCompanyId === null || member.scopedCompanyId === companyId)
  );
}

/** `null` (GET → PUT) vale o mesmo que ausente: os opcionais aceitam o próprio retorno da API. */
const nullAsAbsent = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === null ? undefined : value), schema);

const limited = (max: number) =>
  nullAsAbsent(
    optionalString.pipe(z.string().max(max, `Máximo de ${max} caracteres.`).optional()),
  );

const nullableDate = nullAsAbsent(optionalIsoDate);

const requiredLimited = (message: string, max: number) =>
  requiredString(message).pipe(z.string().max(max, `Máximo de ${max} caracteres.`));

const requiredDate = (message: string) =>
  z
    .string({ error: message })
    .trim()
    .min(1, message)
    .pipe(z.iso.date("Data inválida (use AAAA-MM-DD)."));

const optionalCount = z.preprocess(
  (value) =>
    value === null || (typeof value === "string" && value.trim() === "")
      ? undefined
      : typeof value === "string"
        ? Number(value)
        : value,
  z
    .number({ error: "Informe um número inteiro." })
    .int("Informe um número inteiro.")
    .min(0, "O número de participantes não pode ser negativo.")
    .max(1_000_000, "Número de participantes acima do permitido.")
    .optional(),
);

/**
 * Código do catálogo, com três estados no PUT: chave ausente → mantém o vínculo atual; `null` ou
 * texto vazio → desvincula de propósito (campanha própria); código → vincula ao catálogo.
 */
const catalogCodeSchema = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? null : value),
  z
    .string()
    .trim()
    .refine((code) => getHealthCampaignCatalogEntry(code) !== null, {
      message: "Campanha do catálogo inexistente.",
    })
    .nullable()
    .optional(),
);

const yearOf = (isoDate: string) => Number(isoDate.slice(0, 4));

/** Cadastro e edição da campanha (mesmo esquema na Server Action e no REST). */
export const healthCampaignInputSchema = z
  .object({
    catalogCode: catalogCodeSchema,
    theme: requiredLimited("Informe o tema da campanha.", 200),
    periodStart: requiredDate("Informe o início do período."),
    periodEnd: requiredDate("Informe o fim do período."),
    targetAudience: requiredLimited("Informe o público-alvo.", 500),
    responsibleName: requiredLimited("Informe o responsável pela campanha.", 200),
    responsibleUserId: limited(200),
    status: nullAsAbsent(
      z
        .enum(HEALTH_CAMPAIGN_STATUSES, { error: "Situação inválida." })
        .default("planned"),
    ),
    objective: limited(1000),
    goal: limited(1000),
    indicator: limited(1000),
    notes: limited(2000),
    performedOn: nullableDate,
    executionRecord: limited(4000),
    participantsCount: optionalCount,
    evidencePath: limited(500),
  })
  .superRefine((value, ctx) => {
    if (value.periodEnd < value.periodStart)
      ctx.addIssue({
        code: "custom",
        path: ["periodEnd"],
        message: "O fim do período não pode ser anterior ao início.",
      });
    const year = yearOf(value.periodStart);
    if (year < 2000 || year > 2100)
      ctx.addIssue({
        code: "custom",
        path: ["periodStart"],
        message: "Ano do período fora do permitido.",
      });
    if (value.status === "done") {
      if (!value.performedOn)
        ctx.addIssue({
          code: "custom",
          path: ["performedOn"],
          message: "Campanha realizada exige a data da realização.",
        });
      if (!value.executionRecord)
        ctx.addIssue({
          code: "custom",
          path: ["executionRecord"],
          message: "Campanha realizada exige o registro do que foi feito.",
        });
    }
  });
export type HealthCampaignInput = z.input<typeof healthCampaignInputSchema>;
export type HealthCampaignValues = z.output<typeof healthCampaignInputSchema>;

/** Registro da realização (P5): conclui a campanha. */
export const healthCampaignExecutionSchema = z.object({
  performedOn: requiredDate("Informe a data da realização."),
  executionRecord: requiredLimited("Registre o que foi feito na campanha.", 4000),
  participantsCount: optionalCount,
  evidencePath: limited(500),
});
export type HealthCampaignExecutionInput = z.input<typeof healthCampaignExecutionSchema>;
export type HealthCampaignExecutionValues = z.output<
  typeof healthCampaignExecutionSchema
>;

/** Filtros da listagem: ano do planejamento e situação. */
export const healthCampaignListFilterSchema = z.object({
  year: z.preprocess(
    (value) =>
      value === null || value === undefined || value === "" ? undefined : Number(value),
    z.number().int().min(2000).max(2100).optional(),
  ),
  status: z.preprocess(
    (value) => (value === null || value === "" ? undefined : value),
    z.enum(HEALTH_CAMPAIGN_STATUSES, { error: "Situação inválida." }).optional(),
  ),
});
export type HealthCampaignListFilter = z.output<typeof healthCampaignListFilterSchema>;

/**
 * "Sugerir a partir do catálogo": cria campanhas planejadas para os códigos escolhidos num ano,
 * idempotente por (empresa, código, ano). Período `variable` exige o período confirmado.
 */
export const healthCampaignSuggestionSchema = z
  .object({
    year: z.coerce
      .number({ error: "Informe o ano." })
      .int("Informe o ano.")
      .min(2000, "Ano fora do permitido.")
      .max(2100, "Ano fora do permitido."),
    responsibleName: requiredLimited("Informe o responsável pelas campanhas.", 200),
    items: z
      .array(
        z.object({
          code: z.string({ error: "Código inválido." }).trim().min(1, "Código inválido."),
          periodStart: optionalIsoDate,
          periodEnd: optionalIsoDate,
        }),
        { error: "Escolha ao menos uma campanha do catálogo." },
      )
      .min(1, "Escolha ao menos uma campanha do catálogo.")
      .max(HEALTH_CAMPAIGN_CATALOG.length, "Campanhas demais."),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.items.forEach((item, index) => {
      const entry = getHealthCampaignCatalogEntry(item.code);
      if (!entry) {
        ctx.addIssue({
          code: "custom",
          path: ["items", index, "code"],
          message: "Campanha do catálogo inexistente.",
        });
        return;
      }
      if (seen.has(item.code))
        ctx.addIssue({
          code: "custom",
          path: ["items", index, "code"],
          message: "Campanha repetida na seleção.",
        });
      seen.add(item.code);
      const explicit = item.periodStart || item.periodEnd;
      const period = catalogPeriodForYear(entry, value.year);
      if (period.needsPeriod && !explicit)
        ctx.addIssue({
          code: "custom",
          path: ["items", index, "periodStart"],
          message:
            entry.suggestedPeriod.kind === "variable" &&
            entry.suggestedPeriod.referenceYear === value.year
              ? `${entry.theme}: ${HEALTH_CAMPAIGN_VARIABLE_PERIOD_LABEL} para ${value.year}.`
              : `${entry.theme}: ${HEALTH_CAMPAIGN_COMPANY_PERIOD_LABEL} — informe o período de ${value.year}.`,
        });
      if (explicit) {
        if (!item.periodStart || !item.periodEnd) {
          ctx.addIssue({
            code: "custom",
            path: ["items", index, item.periodStart ? "periodEnd" : "periodStart"],
            message: "Informe o início e o fim do período.",
          });
          return;
        }
        if (yearOf(item.periodStart) !== value.year)
          ctx.addIssue({
            code: "custom",
            path: ["items", index, "periodStart"],
            message: `O período precisa começar em ${value.year}.`,
          });
        if (item.periodEnd < item.periodStart)
          ctx.addIssue({
            code: "custom",
            path: ["items", index, "periodEnd"],
            message: "O fim do período não pode ser anterior ao início.",
          });
      }
    });
  });
export type HealthCampaignSuggestionInput = z.input<
  typeof healthCampaignSuggestionSchema
>;
export type HealthCampaignSuggestionValues = z.output<
  typeof healthCampaignSuggestionSchema
>;

/** Linhas a criar a partir da sugestão validada (período do catálogo ou confirmado). */
export function suggestionRows(values: HealthCampaignSuggestionValues) {
  return values.items.map((item) => {
    const entry = getHealthCampaignCatalogEntry(item.code)!;
    const period =
      item.periodStart && item.periodEnd
        ? { start: item.periodStart, end: item.periodEnd }
        : suggestedPeriodForYear(entry, values.year)!;
    return {
      catalogCode: entry.code,
      theme: entry.theme,
      periodStart: period.start,
      periodEnd: period.end,
      targetAudience: entry.suggestedAudience,
      responsibleName: values.responsibleName,
    };
  });
}

export function healthCampaignReferenceYear(periodStart: string): number {
  return yearOf(periodStart);
}

/** Origem da campanha para listas e para o PCMSO. */
export function healthCampaignOriginLabel(catalogCode: string | null): string {
  if (!catalogCode) return "Campanha própria da empresa";
  const entry = getHealthCampaignCatalogEntry(catalogCode);
  return entry
    ? `Sugestão do catálogo (${HEALTH_CAMPAIGN_SOURCE_LABELS[entry.source]})`
    : "Sugestão do catálogo";
}

export type HealthCampaignForCycle = {
  catalogCode: string | null;
  theme: string;
  periodStart: string;
  periodEnd: string;
  targetAudience: string;
  responsibleName: string;
  status: HealthCampaignStatus;
};

/** O período da campanha cruza o ciclo de planejamento (datas ISO, limites inclusivos). */
export function campaignOverlapsCycle(
  campaign: { periodStart: string; periodEnd: string },
  cycle: { start: string; end: string },
): boolean {
  return campaign.periodStart <= cycle.end && campaign.periodEnd >= cycle.start;
}

/**
 * Campanhas da empresa no ciclo do PCMSO: só as persistidas, não canceladas, que cruzam o ciclo,
 * por data de início e tema. Nunca o catálogo inteiro.
 */
export function campaignsInCycle<T extends HealthCampaignForCycle>(
  campaigns: readonly T[],
  cycle: { start: string; end: string },
): T[] {
  return campaigns
    .filter((c) => c.status !== "cancelled" && campaignOverlapsCycle(c, cycle))
    .sort(
      (a, b) =>
        a.periodStart.localeCompare(b.periodStart) ||
        a.theme.localeCompare(b.theme, "pt-BR"),
    );
}

const MONTHS_PT = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
];

/** "03/03/2027" ou "01/04/2027 a 31/05/2027". */
export function formatCampaignPeriod(start: string, end: string): string {
  const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  return start === end ? br(start) : `${br(start)} a ${br(end)}`;
}

/** Rótulo do mês de início ("mar/2027"), para agrupar a lista por mês. */
export function campaignMonthLabel(periodStart: string): string {
  return `${MONTHS_PT[Number(periodStart.slice(5, 7)) - 1]}/${periodStart.slice(0, 4)}`;
}
