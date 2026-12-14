import { createHash } from "node:crypto";

import { z } from "zod";

import type { ExamType } from "../pgr/health-exams";
import {
  buildActionScheduleView,
  EMPTY_FACTS,
  type ActionInput,
  type CycleInput,
  type EventInput,
  type TargetInput,
} from "./action-schedule";
import {
  pcmsoDerivedAnnualSchedule,
  pcmsoRegisteredAnnualSchedule,
} from "./action-schedule-documents";
import { examPlanByType } from "./exam-plan";
import { CLINICAL_EXAM_NOTE, isClinicalExamProcedure } from "./exam-rules";
import {
  buildNominalSchedule,
  freezeNominalSchedule,
  type NominalScheduleEmployee,
  type NominalScheduleExam,
  type NominalScheduleProcedure,
} from "./nominal-schedule";
import { addDays, addMonths } from "./nr7-schedule-rules";
import type { PcmsoReadinessItem } from "./pcmso-readiness";
import { criteriaCoverage, type CurrentCriterion } from "./interpretation-criteria";
import {
  CRITICAL_ACTIVITY_REFERENCE,
  getSpecificActivity,
  SPECIFIC_ACTIVITY_CODES,
  SPECIFIC_ACTIVITY_REFERENCE,
} from "./specific-aptitudes";
import { getProcedure } from "./procedure-catalog";
import {
  campaignsInCycle,
  HEALTH_CAMPAIGN_STATUS_LABELS,
  healthCampaignOriginLabel,
  type HealthCampaignForCycle,
} from "./health-campaigns";
import {
  ANALYTICAL_REPORT_OWNERSHIP,
  pcmsoAnnualActionSchedule,
  pcmsoEstablishments,
  pcmsoGesAnnexes,
  pcmsoHeadcount,
  pcmsoIdentification,
  pcmsoRecordRetention,
  pcmsoRevisionHistory,
  pcmsoWorkSchedules,
  type PcmsoIdentificationSource,
  type PcmsoRiskInventorySource,
  type PcmsoSignedRevisionSource,
  type PcmsoStructureSources,
} from "./pcmso-definitive";
import {
  PCMSO_TEXT_TEMPLATE_VERSION,
  resolvePcmsoTextBlocks,
  withCurrentHealthActionsDefault,
  type CurrentPcmsoTextBlock,
} from "./pcmso-text-template";

/**
 * Composição do PCMSO (NOB-151) a partir do que já foi validado e aprovado: empresa, coordenador
 * (NOB-144), riscos validados de fonte vigente com possíveis agravos (NR-7 7.5.4 a), exames e
 * periodicidades do plano **aprovado pelo coordenador** (NOB-150; 7.5.4 b) e ciclo de planejamento
 * de 12 meses a partir da data-base (MED-14), distinto da revisão (7.5.1) e do relatório anual (7.6.2). Sai sempre como **prévia**: sem assinatura verificável não há
 * documento oficial (MED-12). Seções que o sistema ainda não tem entram como pendentes, nunca
 * com texto inventado. O leiaute final depende do modelo do Dr. Alcides (MED-08), não enviado.
 */
// v2 (NOB-153): critérios de interpretação; v3 (NOB-154): referência ao relatório analítico;
// v4 (NOB-109): texto-base (blocos fixos e editáveis do coordenador), logo da empresa (só o
// caminho) e citação só de relatório analítico FINALIZADO; v5 (NOB-109, questionário P2): plano por
// tipo de exame (`examPlanByType`) e cronograma nominal congelado (`schedule`); v6 (NOB-108):
// campanhas de saúde planejadas pela empresa no ciclo (`healthCampaigns`), no lugar da seção pendente.
// NOB-110 (aditivo, sem mudar a versão): `criticalActivities` só aparece quando o plano aprovado
// declara atividade crítica (NR-7 7.5.3); sem declaração a chave não existe e o hash não muda.
// v7 (PCMSO definitivo; matriz dos modelos do médico, seção 6): identificação completa, unidades,
// jornadas, efetivo por GES e função, anexos por GES, controle de revisões, guarda (240 meses),
// cronograma anual de ações e a natureza do relatório analítico. Chaves novas, as antigas intactas.
// v8 (NOB-110, F5b §8.1): o cronograma anual de ações vem do ciclo cadastrado da empresa que começa
// no mês da data-base (`source: "registered_cycle"`, só o programado, com o plano 5W1H); sem ciclo,
// a programação derivada da v7 com o aviso (`source: "derived"`). Só `annualActionSchedule` muda;
// as prévias v1 a v7 arquivadas não são recompostas e renderizam como antes.
/**
 * Fonte de riscos usada no PCMSO, com a origem explícita (NOB-111): "PGR interno" ou "PGR externo
 * validado". Externa sem risco validado nunca recebe o rótulo de validada.
 */
export type PcmsoRiskSource = {
  id: string;
  kind: string;
  origin: string;
  title: string;
  version: string;
  reference?: string;
  documentDate?: string | null;
  preparedBy?: string | null;
  validatedRisks?: number;
  lastValidatedOn?: string | null;
};

/** Resumo da origem da base de riscos do documento. */
export function riskBasisOrigin(sources: readonly PcmsoRiskSource[]): string {
  const labels = [
    ...new Set(sources.filter((s) => (s.validatedRisks ?? 1) > 0).map((s) => s.origin)),
  ];
  return labels.length ? labels.join(" e ") : "Nenhuma fonte com risco validado";
}

export const PCMSO_CONTENT_SCHEMA_VERSION = 8;
export const PCMSO_PREVIEW_NOTICE =
  "PRÉVIA — documento sem assinatura do médico responsável e sem validade legal (MED-12).";

// Data de calendário real (dia que existe no mês, inclusive ano bissexto). `Date.parse` aceitava
// "2026-02-31" (rola para março) e o banco recusava com SQLSTATE 22008, virando erro 500.
export const pcmsoGenerationSchema = z
  .object({
    cycleStart: z
      .string({ error: "Informe a data-base (AAAA-MM-DD)." })
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data-base (AAAA-MM-DD).")
      .pipe(z.iso.date("Data-base inválida: informe um dia que exista no calendário.")),
  })
  .strict();
export type PcmsoGenerationValues = z.infer<typeof pcmsoGenerationSchema>;

export type PcmsoCompositionInput = {
  cycleStart: string;
  company: {
    razaoSocial: string;
    cnpj: string;
    /**
     * NOB-110 (F6c1): só com a inscrição por CAEPF escolhida no cadastro (empregador pessoa física).
     * Ausentes na empresa com CNPJ: o conteúdo e o hash dela não mudam (nenhuma versão nova).
     */
    registrationType?: "caepf";
    registration?: string;
    cnae: string;
    mainActivity: string;
    riskGrade: number;
    activeEmployees: number;
  };
  coordinator: {
    name: string;
    crm: string;
    registrationUf: string | null;
    rqe: string | null;
    rqeExceptionReason: string | null;
    startsOn: string;
  };
  riskSources: PcmsoRiskSource[];
  risks: {
    exposureGroup: string;
    jobRole: string;
    description: string;
    agentType: string;
    possibleInjuries: string | null;
  }[];
  plan: {
    id: string;
    version: number;
    approvedAt: string;
    approvedByName: string;
    items: {
      exposureGroup: string;
      jobRole: string;
      procedureCode: string;
      otherDescription: string | null;
      decision: "kept" | "removed";
      periodicity: string;
      origin: "suggested" | "added";
      /** Cronograma por tipo (v5); ausentes/nulos = a definir (plano anterior). */
      examTypes?: readonly ExamType[] | null;
      periodicityMonths?: number | null;
      clinicName?: string | null;
      gesId?: string | null;
    }[];
    /** Atividades críticas declaradas pela coordenadora na versão aprovada (NOB-110). */
    criticalActivities?: readonly {
      exposureGroup: string;
      jobRole: string;
      activityCode: string;
    }[];
  };
  /**
   * Fontes do cronograma nominal (v5): trabalhadores da empresa, exames de cada um e a data de
   * referência (hoje, America/Sao_Paulo). Ausente = cronograma não composto (`schedule: null`).
   */
  scheduleSources?: {
    companyId: string;
    today: string;
    employees: readonly NominalScheduleEmployee[];
    examsByEmployee: Readonly<Record<string, readonly NominalScheduleExam[]>>;
    /** Último de cada complementar por trabalhador; ausente = nenhum registrado. */
    proceduresByEmployee?: Readonly<Record<string, readonly NominalScheduleProcedure[]>>;
  } | null;
  examiners: { name: string; registration: string }[];
  /**
   * Logo cadastrado da empresa (só o caminho, já conferido no leiaute do upload do tenant); o PDF
   * lê o arquivo ao imprimir. Ausente/`null` = sem logo.
   */
  companyLogo?: { path: string } | null;
  /** Versões vigentes dos blocos editáveis do texto-base (NOB-109); ausentes = texto padrão. */
  textBlocks?: CurrentPcmsoTextBlock[];
  /** Critérios vigentes do médico coordenador (NR-7 7.5.4 c; NOB-153). */
  interpretationCriteria: CurrentCriterion[];
  /**
   * Último relatório analítico FINALIZADO pelo médico responsável e não corrigido (NOB-154,
   * NOB-109); `null` se não houver. Prévia não finalizada nunca é citada.
   */
  analyticalReport: {
    id: string;
    version: number;
    periodStart: string;
    periodEnd: string;
    contentSha256: string;
    finalizedOn?: string | null;
  } | null;
  /**
   * Campanhas de saúde persistidas da empresa (v6; NOB-108). Entram só as não canceladas que cruzam
   * o ciclo; nunca o catálogo de sugestões. Ausente = nenhuma.
   */
  healthCampaigns?: readonly HealthCampaignForCycle[] | null;
  /** v7: nome fantasia, endereço e telefone do cadastro da empresa; ausente = sem dado. */
  identification?: PcmsoIdentificationSource | null;
  /** v7: unidades, GES e vínculos GES × função (efetivo previsto e jornada); ausente = sem dado. */
  structure?: PcmsoStructureSources | null;
  /**
   * v7: inventário de riscos além dos validados (fontes não substituídas, riscos aguardando
   * validação e declarações de inexistência de fonte vigente), para a situação de cada GES nos
   * anexos. Ausente = só as fontes informadas; nenhuma inexistência é declarada.
   */
  riskInventory?: PcmsoRiskInventorySource | null;
  /** v7: PCMSOs assinados registrados da empresa, do mais antigo ao mais recente. */
  signedRevisions?: readonly PcmsoSignedRevisionSource[] | null;
  /**
   * v8: ciclo cadastrado do cronograma anual de ações que começa no mês da data-base (F5b §8.1).
   * Ausente/`null` = sem ciclo: programação derivada (v7) com o aviso.
   */
  actionCycle?: PcmsoActionCycleSource | null;
  pendingSections: PcmsoReadinessItem[];
};

/**
 * Ciclo cadastrado para o PCMSO v8: as mesmas entradas da visão da F5a (`buildActionScheduleView`).
 * Rascunho: metas provisórias (as que a aprovação congelaria na data da prévia). Só ids, datas e
 * códigos; nenhuma meta individual vai para o conteúdo (só a contagem por mês).
 */
export type PcmsoActionCycleSource = {
  cycle: CycleInput;
  actions: readonly ActionInput[];
  events: readonly EventInput[];
  targets: readonly TargetInput[];
  basis: { factsBefore: string; activeOn: string } | null;
  /** Data da prévia (America/Sao_Paulo). */
  asOf: string;
};

export type PcmsoContent = ReturnType<typeof composePcmso>;

/** Cronograma anual do PCMSO v8: o ciclo cadastrado (só o programado) ou o derivado com aviso. */
function annualActionScheduleV8(
  input: PcmsoCompositionInput,
  derived: () => ReturnType<typeof pcmsoAnnualActionSchedule>,
) {
  const source = input.actionCycle;
  if (!source) return pcmsoDerivedAnnualSchedule(derived());
  // Só o programado: os fatos não entram (EMPTY_FACTS); o realizado fica no acompanhamento e no
  // relatório analítico.
  return pcmsoRegisteredAnnualSchedule(
    buildActionScheduleView({
      cycle: source.cycle,
      actions: source.actions,
      events: source.events,
      targets: source.targets,
      facts: EMPTY_FACTS,
      asOf: source.asOf,
      basis: source.basis,
    }),
  );
}

/** Ciclo de planejamento de 12 meses a partir da data-base (MED-14), limites inclusivos. */
export function planningCycleFor(cycleStart: string): { start: string; end: string } {
  return { start: cycleStart, end: addDays(addMonths(cycleStart, 12), -1) };
}

const groupKey = (group: string, role: string) => `${group}\u0000${role}`;

export function composePcmso(input: PcmsoCompositionInput) {
  const groups = new Map<
    string,
    {
      exposureGroup: string;
      jobRole: string;
      risks: {
        description: string;
        agentType: string;
        possibleInjuries: string | null;
      }[];
      exams: {
        procedureCode: string;
        description: string;
        periodicity: string;
        origin: "suggested" | "added";
      }[];
    }
  >();
  const group = (exposureGroup: string, jobRole: string) => {
    const key = groupKey(exposureGroup, jobRole);
    if (!groups.has(key))
      groups.set(key, { exposureGroup, jobRole, risks: [], exams: [] });
    return groups.get(key)!;
  };
  for (const risk of input.risks)
    group(risk.exposureGroup, risk.jobRole).risks.push({
      description: risk.description,
      agentType: risk.agentType,
      possibleInjuries: risk.possibleInjuries,
    });
  for (const item of input.plan.items) {
    if (item.decision !== "kept") continue;
    // A tabela por GES lista os complementares; o exame clínico está na tabela por tipo.
    if (isClinicalExamProcedure(item.procedureCode)) continue;
    group(item.exposureGroup, item.jobRole).exams.push({
      procedureCode: item.procedureCode,
      description:
        item.otherDescription ??
        getProcedure(item.procedureCode)?.description ??
        item.procedureCode,
      periodicity: item.periodicity,
      origin: item.origin,
    });
  }
  const planningCycle = planningCycleFor(input.cycleStart);
  const sources = input.scheduleSources;
  const built = sources
    ? buildNominalSchedule({
        companyId: sources.companyId,
        today: sources.today,
        cycle: planningCycle,
        employees: sources.employees,
        lastExamsByEmployee: sources.examsByEmployee,
        lastProceduresByEmployee: sources.proceduresByEmployee,
        planItems: input.plan.items.map((item) => ({
          exposureGroup: item.exposureGroup,
          jobRole: item.jobRole,
          gesId: item.gesId ?? null,
          procedureCode: item.procedureCode,
          otherDescription: item.otherDescription,
          decision: item.decision,
          examTypes: item.examTypes ?? null,
          periodicityMonths: item.periodicityMonths ?? null,
          clinicName: item.clinicName ?? null,
        })),
      })
    : null;
  const schedule = built ? freezeNominalSchedule(built) : null;
  const campaigns = campaignsInCycle(input.healthCampaigns ?? [], planningCycle).map(
    (c) => ({
      catalogCode: c.catalogCode,
      origin: healthCampaignOriginLabel(c.catalogCode),
      theme: c.theme,
      periodStart: c.periodStart,
      periodEnd: c.periodEnd,
      targetAudience: c.targetAudience,
      responsibleName: c.responsibleName,
      status: c.status,
      statusLabel: HEALTH_CAMPAIGN_STATUS_LABELS[c.status],
    }),
  );
  const structure = input.structure ?? null;
  return {
    schemaVersion: PCMSO_CONTENT_SCHEMA_VERSION,
    status: "preview" as const,
    notice: PCMSO_PREVIEW_NOTICE,
    // Três conceitos distintos; a NR-7 não fixa prazo de validade do PCMSO.
    planningCycle: {
      ...planningCycle,
      basis:
        "Ciclo de planejamento de 12 meses a partir da data-base, conforme a resposta do médico coordenador (MED-14). Não é prazo de validade normativo: a NR-7 não fixa validade do PCMSO.",
    },
    revision: {
      triggers: [
        "Mudança nos riscos identificados e classificados pelo PGR (NR-7 7.5.1; MED-14: risco novo).",
        "Inconsistência no inventário de riscos reavaliada com os responsáveis pelo PGR (NR-7 7.5.5).",
      ],
      administrativeUpdate:
        "Troca do médico responsável é atualização administrativa do PCMSO, não revisão do programa (MED-14).",
    },
    analyticalReport: input.analyticalReport
      ? {
          frequency: "Anual, considerando a data do último relatório (NR-7 7.6.2).",
          status: "available" as const,
          reportId: input.analyticalReport.id,
          version: input.analyticalReport.version,
          periodStart: input.analyticalReport.periodStart,
          periodEnd: input.analyticalReport.periodEnd,
          contentSha256: input.analyticalReport.contentSha256,
          finalizedOn: input.analyticalReport.finalizedOn ?? null,
          note: "Último relatório analítico finalizado pelo médico responsável (documento próprio; NR-7 7.5.4 e; 7.6.2).",
        }
      : {
          frequency: "Anual, considerando a data do último relatório (NR-7 7.6.2).",
          status: "pending" as const,
          note: "Pendente: nenhum relatório analítico finalizado pelo médico responsável. Prévias de relatório não finalizadas não são citadas.",
        },
    company: { ...input.company, logo: input.companyLogo ?? null },
    textTemplate: {
      version: PCMSO_TEXT_TEMPLATE_VERSION,
      // v6: o padrão antigo de health_actions ("pendente") vira o atual; texto editado fica.
      blocks: withCurrentHealthActionsDefault(
        resolvePcmsoTextBlocks(input.textBlocks ?? []),
      ),
    },
    coordinator: { ...input.coordinator, reference: "NR-7 7.4.1 c; 7.5.2" },
    riskBasis: {
      origin: riskBasisOrigin(input.riskSources),
      sources: input.riskSources,
      reference: "NR-7 7.5.1 (riscos identificados e classificados pelo PGR)",
    },
    examPlan: {
      id: input.plan.id,
      version: input.plan.version,
      approvedAt: input.plan.approvedAt,
      approvedBy: input.plan.approvedByName,
      reference: "NR-7 7.5.4 b; MED-15",
    },
    clinicalExam: CLINICAL_EXAM_NOTE,
    interpretation: {
      reference: "NR-7 7.5.4 c",
      authorship:
        "Critérios e condutas definidos pelo médico coordenador do PCMSO; o sistema não gera nem sugere texto clínico (DT-23).",
      items: criteriaCoverage(
        input.plan.items.filter((item) => item.decision === "kept"),
        input.interpretationCriteria,
      )
        .rows.filter((row) => row.inApprovedPlan)
        .map((row) =>
          row.current
            ? {
                procedureCode: row.procedureCode,
                description: row.description,
                status: "defined" as const,
                criteria: row.current.criteria,
                conduct: row.current.conduct,
                author: row.current.authorName,
                version: row.current.version,
                authoredAt: row.current.authoredAt,
              }
            : {
                procedureCode: row.procedureCode,
                description: row.description,
                status: "pending" as const,
                note: "Pendente de definição pelo médico coordenador.",
              },
        ),
    },
    groups: [...groups.values()].sort(
      (a, b) =>
        a.exposureGroup.localeCompare(b.exposureGroup, "pt-BR") ||
        a.jobRole.localeCompare(b.jobRole, "pt-BR"),
    ),
    examPlanByType: examPlanByType(input.plan.items),
    ...pcmsoCriticalActivities(input.plan.criticalActivities ?? []),
    schedule,
    healthCampaigns: {
      reference: "NR-7 (ações de saúde do programa); MED-08",
      basis:
        "Campanhas e ações de saúde planejadas pela empresa para o ciclo, com tema, período, público-alvo, responsável e situação. O calendário do Ministério da Saúde é usado como sugestão, não como obrigação; ação coletiva, sem dado clínico individual.",
      items: campaigns,
    },
    examiners: input.examiners,
    // ── v7: PCMSO definitivo ──
    identification: pcmsoIdentification(input.identification),
    establishments: structure ? pcmsoEstablishments(structure) : null,
    workSchedules: structure ? pcmsoWorkSchedules(structure) : null,
    headcount: structure
      ? pcmsoHeadcount({
          structure,
          scheduleEmployees: sources
            ? sources.employees.filter((e) => e.status === "active")
            : null,
          characterizationCount: input.company.activeEmployees,
          scheduleActiveCount: built ? built.summary.employees : null,
          referenceDate: sources?.today ?? null,
        })
      : null,
    gesAnnexes: pcmsoGesAnnexes({
      structure,
      risks: input.risks,
      planItems: input.plan.items,
      // Sem o inventário completo (pendentes e declarações), a fonte é a das fontes informadas e
      // nenhum GES ganha a inexistência de riscos.
      inventory: input.riskInventory ?? {
        sourceCount: input.riskSources.length,
        pendingRisks: [],
        absenceDeclarations: [],
      },
    }),
    revisionHistory: pcmsoRevisionHistory(input.signedRevisions ?? []),
    recordRetention: pcmsoRecordRetention(),
    annualActionSchedule: annualActionScheduleV8(input, () =>
      pcmsoAnnualActionSchedule({
        cycle: planningCycle,
        scheduleRows: built ? built.rows : null,
        campaigns,
        lastFinalizedReportPeriodEnd: input.analyticalReport?.periodEnd ?? null,
      }),
    ),
    analyticalReportOwnership: ANALYTICAL_REPORT_OWNERSHIP,
    pendingSections: input.pendingSections.map(({ code, message, reference }) => ({
      code,
      message,
      reference,
    })),
  };
}

/**
 * Atividades críticas por GES/função com a aptidão que o ASO consigna (NR-7 7.5.3 e 7.5.19.2).
 * Vazio = sem chave: o conteúdo de quem não declarou nada fica idêntico ao de antes.
 */
function pcmsoCriticalActivities(
  activities: readonly { exposureGroup: string; jobRole: string; activityCode: string }[],
) {
  const items = activities
    .map((a) => {
      const activity = getSpecificActivity(a.activityCode);
      return activity
        ? {
            exposureGroup: a.exposureGroup,
            jobRole: a.jobRole,
            activityCode: activity.code,
            label: activity.label,
            reference: activity.reference,
          }
        : null;
    })
    .filter((a): a is NonNullable<typeof a> => a !== null)
    .sort(
      (a, b) =>
        a.exposureGroup.localeCompare(b.exposureGroup, "pt-BR") ||
        a.jobRole.localeCompare(b.jobRole, "pt-BR") ||
        SPECIFIC_ACTIVITY_CODES.indexOf(a.activityCode) -
          SPECIFIC_ACTIVITY_CODES.indexOf(b.activityCode),
    );
  if (!items.length) return {};
  return {
    criticalActivities: {
      reference: `${CRITICAL_ACTIVITY_REFERENCE}; ${SPECIFIC_ACTIVITY_REFERENCE}`,
      basis:
        "Atividades críticas definidas pelo médico coordenador no plano aprovado. O ASO dos trabalhadores do grupo consigna a aptidão para cada uma; o sistema não infere aptidão.",
      items,
    },
  };
}

/** JSON com chaves ordenadas: o mesmo conteúdo gera sempre o mesmo hash. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value);
}

export function pcmsoContentHash(content: PcmsoContent): string {
  return createHash("sha256").update(stableStringify(content)).digest("hex");
}
