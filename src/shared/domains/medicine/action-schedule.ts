import { z } from "zod";

import { dateInSaoPaulo, todayInSaoPaulo } from "../../dates";

import { fiveWField } from "../safety/action-plan";
import { EXAM_TYPE_LABELS, EXAM_TYPES, type ExamType } from "../pgr/health-exams";
import { requiredUuid } from "../pgr/form-fields";
import { matchExamTargets, type TargetMatch } from "./action-schedule-realization";

type StatusTone = "green" | "amber" | "red" | "neutral";

/**
 * Cronograma anual de ações de saúde do PCMSO (NOB-110, F5a; NR-7 7.5.1, 7.5.4, 7.5.8 a 7.5.11,
 * 7.3.2 l, 7.6.2 e 7.6.5). Regras puras: ciclo de 12 meses com qualquer mês inicial, slots
 * (ação × mês original), programado original × atual (reprogramação é evento, nunca sobrescreve),
 * situação derivada, grade mês a mês, pendências e indicadores com denominador escrito.
 *
 * Nada clínico: só datas, códigos de procedimento e contagens. Nomes de trabalhador só entram nas
 * pendências (tela e CSV), lidos ao vivo, nunca no cadastro do cronograma.
 */

// ── Vocabulário ─────────────────────────────────────────────────────────────

export const ACTION_CATEGORIES = [
  "pcmso_elaboration",
  "pcmso_review",
  "occupational_exams",
  "complementary_exams",
  "campaign",
  "immunization",
  "educational",
  "inspection",
  "analytical_report",
  "report_presentation",
  "other",
] as const;
export type ActionCategory = (typeof ACTION_CATEGORIES)[number];

export const ACTION_SOURCE_KINDS = [
  "pcmso_signature",
  "nominal_exams",
  "on_demand_exams",
  "health_campaign",
  "manual",
  "analytical_report_finalized",
  "analytical_report_presented",
] as const;
export type ActionSourceKind = (typeof ACTION_SOURCE_KINDS)[number];

export const EXAM_SCOPES = ["clinical", "complementary"] as const;
export type ExamScope = (typeof EXAM_SCOPES)[number];

/** Fontes aceitas por categoria (§3.6). O banco repete a regra (CHECK). */
export const CATEGORY_SOURCES: Record<ActionCategory, readonly ActionSourceKind[]> = {
  pcmso_elaboration: ["pcmso_signature"],
  pcmso_review: ["pcmso_signature"],
  occupational_exams: ["nominal_exams", "on_demand_exams"],
  complementary_exams: ["nominal_exams"],
  campaign: ["health_campaign"],
  immunization: ["health_campaign", "manual"],
  educational: ["manual"],
  inspection: ["manual"],
  analytical_report: ["analytical_report_finalized"],
  report_presentation: ["analytical_report_presented"],
  other: ["manual"],
};

/** Tipos de exame da linha de metas nominais e da linha sob demanda. */
export const NOMINAL_EXAM_TYPES = ["admissional", "periodic"] as const;
export const ON_DEMAND_SCHEDULE_EXAM_TYPES = [
  "admissional",
  "return_to_work",
  "change_of_function",
  "dismissal",
] as const;

export const CATEGORY_LABELS: Record<ActionCategory, string> = {
  pcmso_elaboration: "Elaboração do PCMSO",
  pcmso_review: "Revisão do PCMSO",
  occupational_exams: "Exames ocupacionais",
  complementary_exams: "Exames complementares",
  campaign: "Campanha de saúde",
  immunization: "Imunização",
  educational: "Ação educativa",
  inspection: "Inspeção",
  analytical_report: "Elaboração do relatório analítico",
  report_presentation: "Apresentação do relatório analítico",
  other: "Outra ação",
};

export const SOURCE_LABELS: Record<ActionSourceKind, string> = {
  pcmso_signature: "PCMSO assinado arquivado",
  nominal_exams: "Metas nominais de exames (cronograma nominal)",
  on_demand_exams: "Exames registrados (sob demanda)",
  health_campaign: "Campanha de saúde vinculada",
  manual: "Registro manual com evidência",
  analytical_report_finalized: "Finalização do relatório analítico",
  analytical_report_presented: "Apresentação registrada do relatório analítico",
};

/** Fontes cujo realizado vem de fato do sistema: não aceitam registro manual de realização. */
export const AUTOMATIC_SOURCES: readonly ActionSourceKind[] = ACTION_SOURCE_KINDS.filter(
  (s) => s !== "manual",
);

export const CYCLE_STATUSES = ["draft", "baselined", "closed"] as const;
export type CycleStatus = (typeof CYCLE_STATUSES)[number];
export const CYCLE_STATUS_LABELS: Record<CycleStatus, string> = {
  draft: "Rascunho (programação não aprovada)",
  baselined: "Programação aprovada",
  closed: "Encerrado",
};
export const CYCLE_STATUS_TONES: Record<CycleStatus, StatusTone> = {
  draft: "amber",
  baselined: "green",
  closed: "neutral",
};

export const SCHEDULE_EVENT_KINDS = [
  "baselined",
  "closed",
  "action_added",
  "action_updated",
  "rescheduled",
  "performed",
  "justified",
  "cancelled",
  "note",
  "voided",
] as const;
export type ScheduleEventKind = (typeof SCHEDULE_EVENT_KINDS)[number];
export const SCHEDULE_EVENT_LABELS: Record<ScheduleEventKind, string> = {
  baselined: "Programação aprovada",
  closed: "Ciclo encerrado",
  action_added: "Ação acrescentada após a aprovação",
  action_updated: "Ação alterada",
  rescheduled: "Reprogramação",
  performed: "Realização registrada",
  justified: "Atraso justificado",
  cancelled: "Cancelamento",
  note: "Nota",
  voided: "Anulação de registro",
};
/** Eventos que o usuário registra numa ação (os demais são gravados pelo sistema). */
export const USER_EVENT_KINDS = [
  "rescheduled",
  "performed",
  "justified",
  "cancelled",
  "note",
] as const;
export type UserEventKind = (typeof USER_EVENT_KINDS)[number];
/** Eventos que podem ser anulados (com motivo). */
export const VOIDABLE_EVENT_KINDS: readonly ScheduleEventKind[] = USER_EVENT_KINDS;

export const SLOT_STATUSES = [
  "to_define",
  "on_demand",
  "planned",
  "due",
  "overdue_unjustified",
  "overdue_justified",
  "done_on_time",
  "done_rescheduled",
  "done_late",
  "done_early",
  "in_progress",
  "partial",
  "cancelled",
] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];

/** Rótulo sempre em texto (REQ-CR-04); a cor é só reforço. */
export const SLOT_STATUS_LABELS: Record<SlotStatus, string> = {
  to_define: "A definir",
  on_demand: "Sob demanda",
  planned: "Programado",
  due: "No mês",
  overdue_unjustified: "Atrasado sem justificativa",
  overdue_justified: "Atrasado com justificativa",
  done_on_time: "Realizado no mês",
  done_rescheduled: "Realizado no mês reprogramado",
  done_late: "Realizado com atraso",
  done_early: "Realizado antecipado",
  in_progress: "Em andamento",
  partial: "Parcial",
  cancelled: "Cancelado",
};
export const SLOT_STATUS_TONES: Record<SlotStatus, StatusTone> = {
  to_define: "neutral",
  on_demand: "neutral",
  planned: "neutral",
  due: "amber",
  overdue_unjustified: "red",
  overdue_justified: "amber",
  done_on_time: "green",
  done_rescheduled: "green",
  done_late: "amber",
  done_early: "green",
  in_progress: "amber",
  partial: "amber",
  cancelled: "neutral",
};

export const ACTION_SCHEDULE_NO_CLINICAL_DATA_NOTICE =
  "O cronograma anual guarda só ações, meses, responsáveis e referências de evidência. Nenhum resultado, aptidão ou diagnóstico é registrado aqui.";

export const CHANGE_OF_FUNCTION_NOTE =
  "Mudança de riscos ocupacionais: sob demanda. Cada troca de GES, função ou empresa fica no histórico de lotação; quando os riscos mudam (ou não há como comparar), o exame de mudança de riscos entra nas pendências com prazo até a data da mudança (NR-7 7.5.10).";

export const SCHEDULE_LEGEND =
  "Programado: P = programado no mês; P* = reprogramado para este mês; →MM/AA = saiu deste mês para o mês indicado; número = metas de exame previstas no mês. Realizado: R = realizado; R! = realizado com atraso; A = atrasado; E = em andamento; C = cancelado; número = metas do mês já realizadas (linhas de exames) ou exames registrados (sob demanda). Sem cor como único sinal.";

// ── Meses e ciclo ───────────────────────────────────────────────────────────

const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** "AAAA-MM" de uma data civil ou de um mês ("2027-03-15" → "2027-03"). */
export function monthOf(iso: string): string {
  return iso.slice(0, 7);
}

/** Mês seguinte ("2027-12" → "2028-01"). */
export function monthAfter(month: string): string {
  const [y, m] = month.slice(0, 7).split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** Primeiro dia do mês ("2027-03" ou "2027-03-15" → "2027-03-01"). */
export function monthStartDate(monthOrDate: string): string {
  return `${monthOf(monthOrDate)}-01`;
}

/** Soma meses a um "AAAA-MM". */
export function addMonthKey(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** Diferença em meses (b − a). */
export function monthDiff(a: string, b: string): number {
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return yb * 12 + mb - (ya * 12 + ma);
}

/** "MM/AA" ("2027-03" → "03/27"). */
export function monthLabel(month: string): string {
  return `${month.slice(5, 7)}/${month.slice(2, 4)}`;
}

/** "MM/AAAA" ("2027-03" → "03/2027"). */
export function monthLabelLong(month: string): string {
  return `${month.slice(5, 7)}/${month.slice(0, 4)}`;
}

/** "DD/MM/AAAA" de uma data civil (sem passar por fuso). */
export function dateLabel(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "—";
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** Exatamente 12 meses a partir de qualquer mês inicial (ex.: 03/27 … 02/28). */
export function actionCycleMonths(startMonth: string): { key: string; label: string }[] {
  const first = monthOf(startMonth);
  return Array.from({ length: 12 }, (_, i) => {
    const key = addMonthKey(first, i);
    return { key, label: monthLabel(key) };
  });
}

/** Último mês do ciclo ("2027-03" → "2028-02"). */
export function cycleEndMonth(startMonth: string): string {
  return addMonthKey(monthOf(startMonth), 11);
}

export function cycleContains(
  cycle: { startMonth: string },
  monthOrDate: string,
): boolean {
  const month = monthOf(monthOrDate);
  const start = monthOf(cycle.startMonth);
  return month >= start && month <= cycleEndMonth(start);
}

/** Último dia (data civil) do mês. */
export function monthEndDate(month: string): string {
  const [y, m] = monthOf(month).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${monthOf(month)}-${String(last).padStart(2, "0")}`;
}

/** Período civil do ciclo (primeiro dia do mês inicial ao último dia do 12º mês). */
export function cyclePeriod(startMonth: string): { start: string; end: string } {
  return {
    start: monthStartDate(startMonth),
    end: monthEndDate(cycleEndMonth(startMonth)),
  };
}

/**
 * Sugestão do mês inicial (D4): o mês do `cycleStart` da última prévia do PCMSO cujo ciclo ainda
 * vale em `today`; senão o mês atual. Só sugestão de tela.
 */
export function suggestCycleStartMonth(
  previews: readonly { cycleStart: string; cycleEnd: string }[],
  today: string,
): string {
  const current = previews
    .filter((p) => p.cycleStart <= today && p.cycleEnd >= today)
    .sort((a, b) => b.cycleStart.localeCompare(a.cycleStart))[0];
  return monthOf(current?.cycleStart ?? today);
}

// ── Zod ─────────────────────────────────────────────────────────────────────

const monthKeySchema = z
  .string({ error: "Informe o mês (AAAA-MM)." })
  .trim()
  .regex(MONTH_KEY, "Mês inválido (use AAAA-MM).")
  .refine((v) => {
    const y = Number(v.slice(0, 4));
    return y >= 2000 && y <= 2100;
  }, "Ano fora do intervalo aceito (2000 a 2100).");

const optionalText = (max: number, label: string) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z
      .string()
      .trim()
      .max(max, `${label} deve ter no máximo ${max} caracteres`)
      .nullable()
      .optional(),
  );

const reasonField = (label: string, min = 10) =>
  z
    .string({ error: `${label} é obrigatório.` })
    .trim()
    .min(min, `${label} deve ter pelo menos ${min} caracteres.`)
    .max(2000, `${label} deve ter no máximo 2000 caracteres.`);

export const actionCycleCreateSchema = z
  .object({
    startMonth: monthKeySchema,
    note: optionalText(2000, "Observação"),
  })
  .strict();
export type ActionCycleCreateValues = z.output<typeof actionCycleCreateSchema>;

export const actionCycleUpdateSchema = z
  .object({
    startMonth: monthKeySchema.optional(),
    note: optionalText(2000, "Observação"),
  })
  .strict();
export type ActionCycleUpdateValues = z.output<typeof actionCycleUpdateSchema>;

export const actionCycleBaselineSchema = z
  .object({
    confirm: z.literal(true, {
      error: "Confirme a aprovação da programação (confirm: true).",
    }),
  })
  .strict();

export const actionCycleCloseSchema = z
  .object({ note: optionalText(2000, "Observação") })
  .strict();

const plannedMonthsSchema = z
  .array(monthKeySchema)
  .max(12, "No máximo 12 meses programados.")
  .refine((list) => new Set(list).size === list.length, "Mês programado repetido.");

const responsibleSchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().max(200).nullable().optional(),
);

const fiveW = {
  what: fiveWField("O quê"),
  who: fiveWField("Quem"),
  how: fiveWField("Como"),
  where: fiveWField("Onde"),
  why: fiveWField("Por quê"),
};

const nullableEnum = <T extends readonly [string, ...string[]]>(values: T, msg: string) =>
  z.preprocess(
    (v) => (v === "" ? null : v),
    z.enum(values, { error: msg }).nullable().optional(),
  );

export const scheduleActionCreateSchema = z
  .object({
    category: z.enum(ACTION_CATEGORIES, { error: "Categoria inválida." }),
    sourceKind: z.enum(ACTION_SOURCE_KINDS, { error: "Fonte do realizado inválida." }),
    examType: nullableEnum(EXAM_TYPES, "Tipo de exame inválido."),
    examScope: nullableEnum(EXAM_SCOPES, "Escopo de exame inválido."),
    healthCampaignId: z.preprocess(
      (v) => (v === "" ? null : v),
      requiredUuid("Campanha inválida.").nullable().optional(),
    ),
    ...fiveW,
    responsibleUserId: responsibleSchema,
    plannedMonths: plannedMonthsSchema.default([]),
    notes: optionalText(2000, "Observações"),
  })
  .strict()
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (!CATEGORY_SOURCES[v.category].includes(v.sourceKind))
      issue(
        "sourceKind",
        `A fonte "${SOURCE_LABELS[v.sourceKind]}" não vale para "${CATEGORY_LABELS[v.category]}".`,
      );
    if (v.sourceKind === "health_campaign" && !v.healthCampaignId)
      issue("healthCampaignId", "Escolha a campanha de saúde vinculada.");
    if (v.sourceKind !== "health_campaign" && v.healthCampaignId)
      issue("healthCampaignId", "Só ação com fonte em campanha tem campanha vinculada.");
    const examSource =
      v.sourceKind === "nominal_exams" || v.sourceKind === "on_demand_exams";
    if (examSource && !v.examType) issue("examType", "Informe o tipo de exame.");
    if (!examSource && v.examType)
      issue("examType", "Só linha de exames tem tipo de exame.");
    if (v.sourceKind === "nominal_exams") {
      if (!v.examScope)
        issue("examScope", "Informe se o exame é clínico ou complementar.");
      if (v.examType && !(NOMINAL_EXAM_TYPES as readonly string[]).includes(v.examType))
        issue("examType", "Metas nominais só para exame admissional ou periódico.");
      if (v.category === "complementary_exams" && v.examScope === "clinical")
        issue("examScope", "Exames complementares têm escopo complementar.");
      if (v.category === "occupational_exams" && v.examScope === "complementary")
        issue("examScope", "Use a categoria Exames complementares.");
    } else if (v.examScope) issue("examScope", "Só metas nominais têm escopo de exame.");
    if (
      v.sourceKind === "on_demand_exams" &&
      v.examType &&
      !(ON_DEMAND_SCHEDULE_EXAM_TYPES as readonly string[]).includes(v.examType)
    )
      issue("examType", "Exame periódico não é sob demanda: use as metas nominais.");
    if (examSource && v.plannedMonths.length)
      issue(
        "plannedMonths",
        v.sourceKind === "on_demand_exams"
          ? "Exame sob demanda não tem mês programado."
          : "Os meses das metas de exame vêm do cronograma nominal na aprovação.",
      );
  });
export type ScheduleActionCreateValues = z.output<typeof scheduleActionCreateSchema>;

/** Alteração: textos sempre; meses só em rascunho (o servidor e o banco conferem). */
export const scheduleActionUpdateSchema = z
  .object({
    ...fiveW,
    responsibleUserId: responsibleSchema,
    plannedMonths: plannedMonthsSchema.optional(),
    notes: optionalText(2000, "Observações"),
  })
  .strict();
export type ScheduleActionUpdateValues = z.output<typeof scheduleActionUpdateSchema>;

export const scheduleEventInputSchema = z.discriminatedUnion(
  "kind",
  [
    z
      .object({
        kind: z.literal("rescheduled"),
        slotMonth: monthKeySchema,
        toMonth: monthKeySchema,
        reason: reasonField("Motivo"),
      })
      .strict(),
    z
      .object({
        kind: z.literal("performed"),
        slotMonth: monthKeySchema,
        performedOn: z.iso.date("Data inválida (use AAAA-MM-DD)."),
        evidenceReference: z
          .string({ error: "Informe a referência da evidência." })
          .trim()
          .min(5, "A referência da evidência deve ter pelo menos 5 caracteres.")
          .max(500, "A referência da evidência deve ter no máximo 500 caracteres."),
      })
      .strict(),
    z
      .object({
        kind: z.literal("justified"),
        slotMonth: monthKeySchema,
        reason: reasonField("Justificativa"),
      })
      .strict(),
    z
      .object({
        kind: z.literal("cancelled"),
        slotMonth: z.preprocess(
          (v) => (v === "" ? null : v),
          monthKeySchema.nullable().optional(),
        ),
        reason: reasonField("Motivo"),
      })
      .strict(),
    z
      .object({
        kind: z.literal("note"),
        slotMonth: z.preprocess(
          (v) => (v === "" ? null : v),
          monthKeySchema.nullable().optional(),
        ),
        reason: reasonField("Nota", 3),
      })
      .strict(),
  ],
  {
    error:
      "Tipo de registro inválido (rescheduled, performed, justified, cancelled, note).",
  },
);
export type ScheduleEventInput = z.output<typeof scheduleEventInputSchema>;

export const scheduleEventVoidSchema = z
  .object({ reason: reasonField("Motivo da anulação") })
  .strict();

export const PENDING_KINDS = [
  "overdue",
  "unjustified",
  "exam_targets",
  "on_demand",
] as const;
export type PendingKind = (typeof PENDING_KINDS)[number];
export const PENDING_KIND_LABELS: Record<PendingKind, string> = {
  overdue: "Ações atrasadas",
  unjustified: "Atrasos sem justificativa",
  exam_targets: "Metas de exame vencidas",
  on_demand: "Retornos, mudanças de riscos e demissionais com prazo",
};

export const scheduleViewQuerySchema = z
  .object({
    asOf: z.preprocess(
      (v) => (v === "" || v === null ? undefined : v),
      z.iso
        .date("Data de referência inválida (use AAAA-MM-DD).")
        // Mês que ainda não chegou não pode aparecer como atrasado.
        .refine((d) => d <= todayInSaoPaulo(), "Data de referência futura não é aceita.")
        .optional(),
    ),
    kind: z.preprocess(
      (v) => (v === "" || v === null ? undefined : v),
      z
        .enum(PENDING_KINDS, {
          error: "Tipo inválido (overdue, unjustified, exam_targets, on_demand).",
        })
        .optional(),
    ),
  })
  .strict();

// ── Entradas do cálculo ─────────────────────────────────────────────────────

export type CycleInput = {
  id: string;
  startMonth: string;
  endMonth: string;
  status: CycleStatus;
  baselinedAt: string | null;
  closedAt: string | null;
  baselineSha256: string | null;
};

export type ActionInput = {
  id: string;
  itemNumber: number;
  category: ActionCategory;
  sourceKind: ActionSourceKind;
  examType: ExamType | null;
  examScope: ExamScope | null;
  healthCampaignId: string | null;
  what: string;
  who: string;
  how: string;
  where: string;
  why: string;
  responsibleUserId: string | null;
  /** Programação original: datas (dia 1) ou "AAAA-MM". */
  plannedMonths: readonly string[];
  addedAfterBaseline: boolean;
  notes: string | null;
};

export type EventInput = {
  id: string;
  actionId: string | null;
  kind: ScheduleEventKind;
  slotMonth: string | null;
  fromMonth: string | null;
  toMonth: string | null;
  performedOn: string | null;
  evidenceReference: string | null;
  reason: string | null;
  voidsId: string | null;
  recordedBy: string;
  /** Instante ISO. */
  recordedAt: string;
};

export type TargetInput = {
  id: string;
  actionId: string;
  employeeId: string;
  examType: "admissional" | "periodic";
  procedureCode: string;
  otherDescription: string | null;
  occurrence: number;
  dueMonth: string;
  basis: "last_exam" | "admission";
  basisDate: string;
  carriedOver: boolean;
};

/** Fatos do sistema (só datas, tipos e códigos). */
export type ScheduleFacts = {
  exams: readonly { employeeId: string; examType: ExamType; performedAt: string }[];
  procedures: readonly {
    employeeId: string;
    procedureCode: string;
    otherDescription: string | null;
    performedAt: string;
  }[];
  campaigns: readonly {
    id: string;
    theme: string;
    status: "planned" | "in_progress" | "done" | "cancelled";
    performedOn: string | null;
  }[];
  pcmsoSignatures: readonly {
    signedOn: string;
    replaces: boolean;
    changeKind: string | null;
  }[];
  pcmsoPreviews: readonly { generatedOn: string }[];
  reportFinalizations: readonly { on: string }[];
  reportPresentations: readonly { on: string }[];
  reportPreviews: readonly { generatedOn: string }[];
  employees: readonly { id: string; status: string; dismissalDate: string | null }[];
};

export const EMPTY_FACTS: ScheduleFacts = {
  exams: [],
  procedures: [],
  campaigns: [],
  pcmsoSignatures: [],
  pcmsoPreviews: [],
  reportFinalizations: [],
  reportPresentations: [],
  reportPreviews: [],
  employees: [],
};

// ── Eventos ativos e slots ──────────────────────────────────────────────────

const byRecorded = (a: EventInput, b: EventInput) =>
  a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id);

/** Eventos não anulados (a anulação em si não é "ativa"). */
export function activeEvents(events: readonly EventInput[]): EventInput[] {
  const voided = new Set(
    events.filter((e) => e.kind === "voided" && e.voidsId).map((e) => e.voidsId!),
  );
  return events.filter((e) => e.kind !== "voided" && !voided.has(e.id)).sort(byRecorded);
}

/**
 * Registros que ainda podem ser anulados (espelho do gatilho `pcmso_schedule_event_guard`):
 * ativos e de tipo anulável; reprogramação só a última ativa do mesmo mês da mesma ação.
 */
export function voidableEventIds(
  events: readonly Pick<
    EventInput,
    "id" | "actionId" | "kind" | "slotMonth" | "voidsId" | "recordedAt"
  >[],
): Set<string> {
  const active = activeEvents(events as readonly EventInput[]);
  const lastReschedule = new Map<string, string>();
  for (const e of active)
    if (e.kind === "rescheduled")
      lastReschedule.set(`${e.actionId}|${e.slotMonth}`, e.id); // ordenados: fica o último
  return new Set(
    active
      .filter((e) => VOIDABLE_EVENT_KINDS.includes(e.kind))
      .filter(
        (e) =>
          e.kind !== "rescheduled" ||
          lastReschedule.get(`${e.actionId}|${e.slotMonth}`) === e.id,
      )
      .map((e) => e.id),
  );
}

export type SlotReschedule = {
  eventId: string;
  from: string;
  to: string;
  reason: string;
  recordedAt: string;
};

export type Slot = {
  actionId: string;
  /** Mês original ("AAAA-MM"), imutável depois da aprovação. */
  original: string;
  /** Mês atual: dobra das reprogramações ativas, na ordem de gravação. */
  current: string;
  reschedules: SlotReschedule[];
  cancelled: { reason: string; wholeAction: boolean } | null;
  justification: string | null;
  performed: { on: string; evidence: string; eventId: string } | null;
};

/** Registro gravado até a data (dia civil em São Paulo); sem data = tudo. */
export function recordedBy(e: Pick<EventInput, "recordedAt">, until: string | undefined) {
  return !until || (dateInSaoPaulo(e.recordedAt) ?? e.recordedAt.slice(0, 10)) <= until;
}

/**
 * Slots (ação × mês original) com o mês atual derivado dos eventos ativos da ação. Com `limits`
 * (visão numa data de referência): só os registros gravados até `recordedUntil` (inclusive a
 * anulação: anulado depois da referência ainda valia nela) e só a realização manual com data até
 * `performedUntil`. Sem `limits` (gatilhos e registro de eventos): todos os registros.
 */
export function buildSlots(
  action: ActionInput,
  events: readonly EventInput[],
  limits?: { recordedUntil: string; performedUntil: string },
): Slot[] {
  const mine = activeEvents(
    events.filter(
      (e) => e.actionId === action.id && recordedBy(e, limits?.recordedUntil),
    ),
  );
  const whole = mine.filter((e) => e.kind === "cancelled" && !e.slotMonth).at(-1);
  return [...new Set(action.plannedMonths.map(monthOf))].sort().map((original) => {
    const ofSlot = mine.filter((e) => e.slotMonth && monthOf(e.slotMonth) === original);
    let current = original;
    const reschedules: SlotReschedule[] = [];
    for (const e of ofSlot.filter((x) => x.kind === "rescheduled")) {
      const to = monthOf(e.toMonth!);
      reschedules.push({
        eventId: e.id,
        from: monthOf(e.fromMonth ?? current),
        to,
        reason: e.reason ?? "",
        recordedAt: e.recordedAt,
      });
      current = to;
    }
    const cancel = ofSlot.filter((x) => x.kind === "cancelled").at(-1) ?? whole;
    const justified = ofSlot.filter((x) => x.kind === "justified").at(-1);
    const performed = ofSlot
      .filter(
        (x) =>
          x.kind === "performed" &&
          (!limits || (x.performedOn ?? "") <= limits.performedUntil),
      )
      .at(-1);
    return {
      actionId: action.id,
      original,
      current,
      reschedules,
      cancelled: cancel
        ? { reason: cancel.reason ?? "", wholeAction: !cancel.slotMonth }
        : null,
      justification: justified?.reason ?? null,
      performed: performed
        ? {
            on: performed.performedOn!,
            evidence: performed.evidenceReference ?? "",
            eventId: performed.id,
          }
        : null,
    };
  });
}

/** Mês atual do slot (o mesmo cálculo do gatilho do banco). */
export function currentSlotMonth(
  action: ActionInput,
  events: readonly EventInput[],
  slotMonth: string,
): string | null {
  return (
    buildSlots(action, events).find((s) => s.original === monthOf(slotMonth))?.current ??
    null
  );
}

/**
 * Situação de um slot (derivada, nunca persistida; §4.6). `realizedMonth` dentro de `window`
 * (campanha que cobre vários meses) conta como no mês do slot. Mês corrente não é atraso: o
 * mês só fica vencido quando termina.
 */
export function slotStatus(input: {
  original: string;
  current: string;
  realizedMonth: string | null;
  window?: { from: string; to: string } | null;
  cancelled: boolean;
  justified: boolean;
  inProgress: boolean;
  refMonth: string;
}): SlotStatus {
  const { original, current, refMonth } = input;
  if (input.realizedMonth) {
    const inWindow =
      input.window &&
      input.realizedMonth >= input.window.from &&
      input.realizedMonth <= input.window.to;
    const realized = inWindow ? current : input.realizedMonth;
    if (realized === original) return "done_on_time";
    if (realized === current) return "done_rescheduled";
    return realized > current ? "done_late" : "done_early";
  }
  if (input.cancelled) return "cancelled";
  if (input.inProgress) return "in_progress";
  if (current > refMonth) return "planned";
  if (current === refMonth) return "due";
  return input.justified ? "overdue_justified" : "overdue_unjustified";
}

export const isDone = (s: SlotStatus) => s.startsWith("done_");
export const isOverdue = (s: SlotStatus) =>
  s === "overdue_unjustified" || s === "overdue_justified";

// ── Casamento das metas de exame (§4.4): `action-schedule-realization.ts` ────

export { matchExamTargets, type TargetMatch };

// ── Visão mês a mês (§7.1) ──────────────────────────────────────────────────

export type SlotView = {
  original: string;
  current: string;
  status: SlotStatus;
  statusLabel: string;
  realizedOn: string | null;
  realizedMonth: string | null;
  evidence: string | null;
  justification: string | null;
  cancelReason: string | null;
  reschedules: SlotReschedule[];
};

export type ScheduleCell = { month: string; programmed: string; realized: string };

export type ExamRowSummary = {
  targets: number;
  carriedOver: number;
  carriedOverRealized: number;
  dismissedBeforeDue: number;
  onLeave: number;
  dueUntilRef: number;
  realizedUntilRef: number;
};

export type ScheduleRow = {
  actionId: string;
  item: number;
  category: ActionCategory;
  categoryLabel: string;
  sourceKind: ActionSourceKind;
  sourceLabel: string;
  examType: ExamType | null;
  examScope: ExamScope | null;
  healthCampaignId: string | null;
  what: string;
  who: string;
  how: string;
  where: string;
  why: string;
  responsibleUserId: string | null;
  notes: string | null;
  addedAfterBaseline: boolean;
  /** "Quando" (programação original), em texto. */
  whenOriginal: string;
  /** Programação atual, em texto. */
  whenCurrent: string;
  /** Realizado, em texto. */
  realizedText: string;
  status: SlotStatus;
  statusLabel: string;
  slots: SlotView[];
  cells: ScheduleCell[];
  evidence: string[];
  reschedules: (SlotReschedule & { slot: string })[];
  exam: ExamRowSummary | null;
  /** Fonte automática: realização manual não é aceita. */
  automatic: boolean;
};

export type Indicator = {
  key: string;
  label: string;
  numerator: number | null;
  denominator: number | null;
  denominatorLabel: string;
  percent: number | null;
  text: string;
  /** Itens à parte (cancelados, desligados), com contagem. */
  apart: string[];
  breakdown?: { label: string; text: string }[];
};

export type PendingItem = {
  kind:
    | "overdue_slot"
    | "exam_target"
    | "return_to_work"
    | "dismissal"
    | "change_of_function";
  deadline: string | null;
  deadlineLabel: string;
  actionItem: number | null;
  what: string;
  employeeId: string | null;
  worker: string | null;
  functionAndGes: string | null;
  exam: string | null;
  justified: boolean;
  detail: string;
};

export type ActionScheduleView = {
  cycle: CycleInput & { months: { key: string; label: string }[] };
  asOf: string;
  refMonth: string;
  rows: ScheduleRow[];
  indicators: Indicator[];
  basis: string | null;
  legend: string;
  onDemandNote: string;
  unplannedRealized: { clinical: number; complementary: number };
  warnings: string[];
};

const ORDER: SlotStatus[] = [
  "overdue_unjustified",
  "overdue_justified",
  "partial",
  "due",
  "in_progress",
  "planned",
  "done_late",
  "done_rescheduled",
  "done_early",
  "done_on_time",
  "cancelled",
  "to_define",
  "on_demand",
];

/** Situação da linha: a mais relevante entre as dos slots (atraso antes de tudo). */
export function aggregateStatus(statuses: readonly SlotStatus[]): SlotStatus {
  if (!statuses.length) return "to_define";
  if (statuses.every((s) => s === "cancelled")) return "cancelled";
  if (statuses.every(isDone)) {
    return ORDER.find((s) => isDone(s) && statuses.includes(s)) ?? "done_on_time";
  }
  return (
    ORDER.find((s) => !isDone(s) && s !== "cancelled" && statuses.includes(s)) ??
    statuses[0]
  );
}

type Realization = { on: string; month: string } | null;

/** Atribui fatos ordenados aos slots ordenados pelo mês atual (o k-ésimo fato, o k-ésimo slot). */
function assignFacts(
  slots: readonly Slot[],
  dates: readonly string[],
): Map<string, string> {
  const open = slots
    .filter((s) => !s.cancelled)
    .sort(
      (a, b) =>
        a.current.localeCompare(b.current) || a.original.localeCompare(b.original),
    );
  const sorted = [...dates].sort();
  const out = new Map<string, string>();
  open.forEach((slot, i) => {
    if (sorted[i]) out.set(slot.original, sorted[i]);
  });
  return out;
}

const within = (date: string, from: string, to: string) => date >= from && date <= to;

/** Constrói a visão mês a mês, as situações, os indicadores e as pendências (puro). */
export function buildActionScheduleView(input: {
  cycle: CycleInput;
  actions: readonly ActionInput[];
  events: readonly EventInput[];
  targets: readonly TargetInput[];
  facts: ScheduleFacts;
  asOf: string;
  /** Data da aprovação e data-limite dos fatos usados na linha de base (§4.3). */
  basis?: { factsBefore: string; activeOn: string } | null;
}): ActionScheduleView {
  const { cycle, facts } = input;
  const months = actionCycleMonths(cycle.startMonth);
  const period = cyclePeriod(cycle.startMonth);
  const endKey = months[11].key;
  const asOfMonth = monthOf(input.asOf);
  const refMonth = asOfMonth > endKey ? endKey : asOfMonth;
  // Mês da SITUAÇÃO: depois do fim do ciclo todos os meses terminaram, inclusive o último; o
  // programado não realizado fica vencido (não "a vencer" para sempre). `refMonth` continua
  // limitado ao ciclo para os rótulos e os recortes "até o mês de referência".
  const statusMonth = asOfMonth > endKey ? monthAfter(endKey) : asOfMonth;
  const factLimit = input.asOf < period.end ? input.asOf : period.end;
  const inCycleFact = (d: string) => within(d, period.start, factLimit);
  const match = matchExamTargets(input.targets, facts, input.asOf);
  const employees = new Map(facts.employees.map((e) => [e.id, e]));
  // Ação acrescentada depois da referência ainda não existia nela.
  const addedLater = new Set(
    activeEvents(input.events)
      .filter(
        (e) => e.kind === "action_added" && e.actionId && !recordedBy(e, input.asOf),
      )
      .map((e) => e.actionId!),
  );
  const actions = [...input.actions]
    .filter((a) => !addedLater.has(a.id))
    .sort((a, b) => a.itemNumber - b.itemNumber);

  const rows: ScheduleRow[] = actions.map((action) => {
    const base = {
      actionId: action.id,
      item: action.itemNumber,
      category: action.category,
      categoryLabel: CATEGORY_LABELS[action.category],
      sourceKind: action.sourceKind,
      sourceLabel: SOURCE_LABELS[action.sourceKind],
      examType: action.examType,
      examScope: action.examScope,
      healthCampaignId: action.healthCampaignId,
      what: action.what,
      who: action.who,
      how: action.how,
      where: action.where,
      why: action.why,
      responsibleUserId: action.responsibleUserId,
      notes: action.notes,
      addedAfterBaseline: action.addedAfterBaseline,
      automatic: action.sourceKind !== "manual",
    };
    if (action.sourceKind === "on_demand_exams")
      return onDemandRow(base, action, facts, months, inCycleFact);
    if (action.sourceKind === "nominal_exams")
      return examTargetsRow(
        base,
        action,
        input.targets,
        match,
        employees,
        months,
        refMonth,
        statusMonth,
        cycle,
      );

    // Só o que estava registrado na data de referência (o anexo do relatório é arquivado).
    const slots = buildSlots(action, input.events, {
      recordedUntil: input.asOf,
      performedUntil: factLimit,
    });
    const realization = new Map<string, Realization>();
    const inProgress = new Set<string>();
    let window: { from: string; to: string } | null = null;
    if (action.sourceKind === "manual") {
      for (const s of slots)
        realization.set(
          s.original,
          s.performed ? { on: s.performed.on, month: monthOf(s.performed.on) } : null,
        );
    } else if (action.sourceKind === "health_campaign") {
      const campaign = facts.campaigns.find((c) => c.id === action.healthCampaignId);
      const currents = slots.map((s) => s.current).sort();
      if (currents.length) window = { from: currents[0], to: currents.at(-1)! };
      for (const s of slots) {
        // Só conta execução dentro do período do ciclo (até a data de referência): campanha que
        // cruza dois ciclos realiza só o ciclo em que foi executada.
        if (
          campaign?.status === "done" &&
          campaign.performedOn &&
          inCycleFact(campaign.performedOn)
        )
          realization.set(s.original, {
            on: campaign.performedOn,
            month: monthOf(campaign.performedOn),
          });
        else if (campaign?.status === "in_progress") inProgress.add(s.original);
      }
      if (campaign?.status === "cancelled")
        for (const s of slots)
          if (!s.cancelled)
            s.cancelled = {
              reason: "Campanha cancelada no cadastro de campanhas.",
              wholeAction: true,
            };
    } else {
      const { dates, inProgressFrom } = automaticFacts(action, facts, inCycleFact);
      const assigned = assignFacts(slots, dates);
      for (const s of slots) {
        const on = assigned.get(s.original);
        realization.set(s.original, on ? { on, month: monthOf(on) } : null);
      }
      if (inProgressFrom) {
        const firstOpen = slots
          .filter((s) => !s.cancelled && !realization.get(s.original))
          .sort((a, b) => a.current.localeCompare(b.current))[0];
        if (firstOpen) inProgress.add(firstOpen.original);
      }
    }
    const slotViews: SlotView[] = slots.map((s) => {
      const r = realization.get(s.original) ?? null;
      const status = slotStatus({
        original: s.original,
        current: s.current,
        realizedMonth: r?.month ?? null,
        window,
        cancelled: !!s.cancelled,
        justified: !!s.justification,
        inProgress: inProgress.has(s.original),
        refMonth: statusMonth,
      });
      return {
        original: s.original,
        current: s.current,
        status,
        statusLabel: SLOT_STATUS_LABELS[status],
        realizedOn: r?.on ?? null,
        realizedMonth: r?.month ?? null,
        evidence: s.performed?.evidence ?? null,
        justification: s.justification,
        cancelReason: s.cancelled?.reason ?? null,
        reschedules: s.reschedules,
      };
    });
    const status = slotViews.length
      ? aggregateStatus(slotViews.map((s) => s.status))
      : "to_define";
    const cells = months.map(({ key }) => {
      const programmed: string[] = [];
      const realized: string[] = [];
      for (const s of slotViews) {
        if (s.current === key) programmed.push(s.original === key ? "P" : "P*");
        else if (s.original === key) programmed.push(`→${monthLabel(s.current)}`);
        if (s.realizedMonth === key) realized.push(s.status === "done_late" ? "R!" : "R");
        if (s.current === key && !s.realizedMonth) {
          if (isOverdue(s.status)) realized.push("A");
          else if (s.status === "in_progress") realized.push("E");
          else if (s.status === "cancelled") realized.push("C");
        }
      }
      return {
        month: key,
        programmed: programmed.join(" "),
        realized: realized.join(" "),
      };
    });
    return {
      ...base,
      whenOriginal: slotViews.length
        ? slotViews.map((s) => monthLabel(s.original)).join(", ")
        : "A definir",
      whenCurrent: slotViews.length
        ? slotViews.map((s) => monthLabel(s.current)).join(", ")
        : "A definir",
      realizedText: slotViews.some((s) => s.realizedOn)
        ? slotViews
            .filter((s) => s.realizedOn)
            .map((s) => dateLabel(s.realizedOn))
            .join(", ")
        : "—",
      status,
      statusLabel: SLOT_STATUS_LABELS[status],
      slots: slotViews,
      cells,
      evidence: slotViews.map((s) => s.evidence).filter((e): e is string => !!e),
      reschedules: slotViews.flatMap((s) =>
        s.reschedules.map((r) => ({ ...r, slot: s.original })),
      ),
      exam: null,
    };
  });

  const warnings: string[] = [];
  if (cycle.status === "draft")
    warnings.push(
      "Programação não aprovada: o programado original só fica guardado (e os indicadores da programação original só são calculados) depois da aprovação.",
    );
  const toDefine = rows.filter(
    (r) => r.status === "to_define" && r.sourceKind !== "nominal_exams",
  );
  if (toDefine.length)
    warnings.push(
      `${toDefine.length} ação(ões) sem mês programado ("a definir"): ${toDefine.map((r) => `item ${r.item}`).join(", ")}.`,
    );

  return {
    cycle: { ...cycle, months },
    asOf: input.asOf,
    refMonth,
    rows,
    indicators: buildIndicators(rows, input.targets, match, employees, cycle, refMonth),
    basis: input.basis ? basisText(input.basis) : null,
    legend: SCHEDULE_LEGEND,
    onDemandNote: CHANGE_OF_FUNCTION_NOTE,
    unplannedRealized: match.unplanned(cycle, input.asOf),
    warnings,
  };
}

/** Frase da base declarada (§4.3), na tela e no PDF. */
export function basisText(basis: { factsBefore: string; activeOn: string }): string {
  return `Programação de exames calculada com os registros anteriores a ${dateLabel(basis.factsBefore)} e os trabalhadores ativos em ${dateLabel(basis.activeOn)}.`;
}

type RowBase = Omit<
  ScheduleRow,
  | "whenOriginal"
  | "whenCurrent"
  | "realizedText"
  | "status"
  | "statusLabel"
  | "slots"
  | "cells"
  | "evidence"
  | "reschedules"
  | "exam"
>;

function onDemandRow(
  base: RowBase,
  action: ActionInput,
  facts: ScheduleFacts,
  months: { key: string }[],
  inCycleFact: (d: string) => boolean,
): ScheduleRow {
  const done = facts.exams.filter(
    (e) => e.examType === action.examType && inCycleFact(e.performedAt),
  );
  const cells = months.map(({ key }) => {
    const n = done.filter((e) => monthOf(e.performedAt) === key).length;
    return { month: key, programmed: "", realized: n ? String(n) : "" };
  });
  return {
    ...base,
    whenOriginal: "Sob demanda",
    whenCurrent: "Sob demanda",
    realizedText: `${done.length} exame(s) ${action.examType ? EXAM_TYPE_LABELS[action.examType].toLowerCase() : ""} registrado(s) no ciclo (não se aplica percentual)`,
    status: "on_demand",
    statusLabel: SLOT_STATUS_LABELS.on_demand,
    slots: [],
    cells,
    evidence: [],
    reschedules: [],
    exam: null,
  };
}

/** Desligado antes do mês previsto: sai do denominador (D7). */
function dismissedBefore(
  employee: { dismissalDate: string | null } | undefined,
  dueMonth: string,
) {
  return !!employee?.dismissalDate && monthOf(employee.dismissalDate) < monthOf(dueMonth);
}

function examTargetsRow(
  base: RowBase,
  action: ActionInput,
  allTargets: readonly TargetInput[],
  match: ReturnType<typeof matchExamTargets>,
  employees: Map<string, { status: string; dismissalDate: string | null }>,
  months: { key: string }[],
  refMonth: string,
  statusMonth: string,
  cycle: CycleInput,
): ScheduleRow {
  const targets = allTargets.filter((t) => t.actionId === action.id);
  const counted = targets.filter(
    (t) => !dismissedBefore(employees.get(t.employeeId), t.dueMonth),
  );
  const cells = months.map(({ key }) => {
    const due = counted.filter((t) => monthOf(t.dueMonth) === key);
    const realized = due.filter((t) => match.byTarget.has(t.id)).length;
    return {
      month: key,
      programmed: due.length ? String(due.length) : "",
      // Mês depois da referência ainda não aconteceu: "0" leria como "nada feito". Só aparece
      // número se houve realização antecipada.
      realized: due.length && (key <= refMonth || realized > 0) ? String(realized) : "",
    };
  });
  const carried = counted.filter((t) => t.carriedOver);
  const dueUntilRef = counted.filter(
    (t) => !t.carriedOver && monthOf(t.dueMonth) <= refMonth,
  );
  const realizedUntilRef = dueUntilRef.filter((t) => match.byTarget.has(t.id)).length;
  const summary: ExamRowSummary = {
    targets: targets.length,
    carriedOver: carried.length,
    carriedOverRealized: carried.filter((t) => match.byTarget.has(t.id)).length,
    dismissedBeforeDue: targets.length - counted.length,
    onLeave: counted.filter((t) => employees.get(t.employeeId)?.status === "on_leave")
      .length,
    dueUntilRef: dueUntilRef.length,
    realizedUntilRef,
  };
  let status: SlotStatus;
  if (!targets.length) status = cycle.status === "draft" ? "to_define" : "planned";
  else if (dueUntilRef.length === 0) status = "planned";
  else if (realizedUntilRef < dueUntilRef.length)
    status = dueUntilRef.some(
      (t) => monthOf(t.dueMonth) < statusMonth && !match.byTarget.has(t.id),
    )
      ? "partial"
      : "due";
  else status = "done_on_time";
  const monthsWithTargets = [
    ...new Set(counted.filter((t) => !t.carriedOver).map((t) => monthOf(t.dueMonth))),
  ].sort();
  const when = !targets.length
    ? cycle.status === "draft"
      ? "Metas calculadas na aprovação (cronograma nominal)"
      : "Nenhuma meta na linha de base"
    : monthsWithTargets.map(monthLabel).join(", ") || "Só atrasados herdados";
  return {
    ...base,
    whenOriginal: when,
    whenCurrent: when,
    realizedText: targets.length
      ? `${realizedUntilRef} de ${dueUntilRef.length} metas previstas até ${monthLabelLong(refMonth)}; herdados: ${summary.carriedOverRealized} de ${summary.carriedOver}`
      : "—",
    status,
    statusLabel: SLOT_STATUS_LABELS[status],
    slots: [],
    cells,
    evidence: [],
    reschedules: [],
    exam: summary,
  };
}

/** Datas dos fatos automáticos da ação (dentro do ciclo e até a referência). */
function automaticFacts(
  action: ActionInput,
  facts: ScheduleFacts,
  inCycleFact: (d: string) => boolean,
): { dates: string[]; inProgressFrom: string | null } {
  let dates: string[] = [];
  let previews: string[] = [];
  if (action.sourceKind === "pcmso_signature") {
    // Elaboração: nova emissão assinada. Revisão: nova emissão ou substituição por revisão
    // clínica ou atualização documental (correção e mudança administrativa não contam).
    const review = action.category === "pcmso_review";
    dates = facts.pcmsoSignatures
      .filter(
        (s) =>
          !s.replaces ||
          (review &&
            (s.changeKind === "clinical_revision" ||
              s.changeKind === "documentary_update")),
      )
      .map((s) => s.signedOn)
      .filter(inCycleFact);
    previews = facts.pcmsoPreviews.map((p) => p.generatedOn).filter(inCycleFact);
  } else if (action.sourceKind === "analytical_report_finalized") {
    dates = facts.reportFinalizations.map((f) => f.on).filter(inCycleFact);
    previews = facts.reportPreviews.map((p) => p.generatedOn).filter(inCycleFact);
  } else if (action.sourceKind === "analytical_report_presented") {
    dates = facts.reportPresentations.map((f) => f.on).filter(inCycleFact);
  }
  const last = [...dates].sort().at(-1) ?? "";
  // Prévia gerada (ou relatório gerado) depois do último fato e ainda sem ele: "em andamento".
  const pending = previews.filter((p) => p > last).sort()[0] ?? null;
  return { dates, inProgressFrom: pending };
}

// ── Indicadores (§4.7) ──────────────────────────────────────────────────────

function pct(n: number, d: number) {
  return Math.round((n / d) * 1000) / 10;
}

export function formatIndicator(
  numerator: number,
  denominator: number,
  denominatorLabel: string,
  refMonth: string,
): { percent: number | null; text: string } {
  if (denominator === 0)
    return {
      percent: null,
      text: `não se aplica (nada programado até ${monthLabelLong(refMonth)})`,
    };
  const percent = pct(numerator, denominator);
  return {
    percent,
    text: `${percent.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} % (${numerator} ÷ ${denominator}, sobre ${denominatorLabel})`,
  };
}

function indicator(
  key: string,
  label: string,
  n: number,
  d: number,
  denominatorLabel: string,
  refMonth: string,
  apart: string[] = [],
): Indicator {
  return {
    key,
    label,
    numerator: n,
    denominator: d,
    denominatorLabel,
    ...formatIndicator(n, d, denominatorLabel, refMonth),
    apart,
  };
}

function buildIndicators(
  rows: readonly ScheduleRow[],
  targets: readonly TargetInput[],
  match: ReturnType<typeof matchExamTargets>,
  employees: Map<string, { status: string; dismissalDate: string | null }>,
  cycle: CycleInput,
  refMonth: string,
): Indicator[] {
  const ref = monthLabelLong(refMonth);
  const slotRows = rows.filter((r) => r.slots.length);
  const original = slotRows
    .filter((r) => !r.addedAfterBaseline)
    .flatMap((r) => r.slots)
    .filter((s) => s.original <= refMonth);
  const cancelledOriginal = original.filter((s) => s.status === "cancelled").length;
  const denom1 = original.filter((s) => s.status !== "cancelled");
  const baselined = cycle.status !== "draft";
  const apartCancelled = cancelledOriginal
    ? [`${cancelledOriginal} slot(s) cancelado(s) com motivo, fora do denominador`]
    : [];
  const i1Label = `ações da programação original com mês original até ${ref}, exceto canceladas`;
  const i1 = baselined
    ? indicator(
        "I1",
        "Execução da programação original",
        denom1.filter((s) => isDone(s.status)).length,
        denom1.length,
        i1Label,
        refMonth,
        apartCancelled,
      )
    : notBaselined("I1", "Execução da programação original", i1Label);
  const i2 = baselined
    ? indicator(
        "I2",
        "Pontualidade",
        denom1.filter((s) => s.status === "done_on_time").length,
        denom1.length,
        i1Label,
        refMonth,
        apartCancelled,
      )
    : notBaselined("I2", "Pontualidade", i1Label);
  const currentSlots = slotRows
    .flatMap((r) => r.slots)
    .filter((s) => s.current <= refMonth && s.status !== "cancelled");
  const added = slotRows
    .filter((r) => r.addedAfterBaseline)
    .flatMap((r) => r.slots).length;
  const i3 = indicator(
    "I3",
    "Execução da programação atual",
    currentSlots.filter((s) => isDone(s.status)).length,
    currentSlots.length,
    `ações da programação atual (com reprogramadas e acrescentadas) com mês atual até ${ref}, exceto canceladas`,
    refMonth,
    added
      ? [
          `${added} slot(s) de ação acrescentada depois da aprovação (só na programação atual)`,
        ]
      : [],
  );
  const live = targets.filter(
    (t) => !dismissedBefore(employees.get(t.employeeId), t.dueMonth),
  );
  // "À parte" de cada indicador conta só as metas do próprio escopo (clínico × complementar).
  const dismissedApart = (clinicalScope: boolean) => {
    const n = targets.filter(
      (t) =>
        (t.procedureCode === "0295") === clinicalScope &&
        !t.carriedOver &&
        monthOf(t.dueMonth) <= refMonth &&
        dismissedBefore(employees.get(t.employeeId), t.dueMonth),
    ).length;
    return n
      ? [`${n} meta(s) de desligados antes do mês previsto, fora do denominador`]
      : [];
  };
  const dueTargets = live.filter(
    (t) => !t.carriedOver && monthOf(t.dueMonth) <= refMonth,
  );
  const clinical = dueTargets.filter((t) => t.procedureCode === "0295");
  const complementary = dueTargets.filter((t) => t.procedureCode !== "0295");
  const realized = (list: readonly TargetInput[]) =>
    list.filter((t) => match.byTarget.has(t.id)).length;
  const i4 = indicator(
    "I4",
    "Exames clínicos programados",
    realized(clinical),
    clinical.length,
    `metas de exame clínico com mês previsto até ${ref}, sem herdados e sem desligados`,
    refMonth,
    dismissedApart(true),
  );
  const byProcedure = new Map<string, TargetInput[]>();
  for (const t of complementary) {
    const key =
      t.procedureCode === "9999"
        ? `9999 ${t.otherDescription ?? ""}`.trim()
        : t.procedureCode;
    byProcedure.set(key, [...(byProcedure.get(key) ?? []), t]);
  }
  const i5: Indicator = {
    ...indicator(
      "I5",
      "Exames complementares programados",
      realized(complementary),
      complementary.length,
      `metas de exame complementar com mês previsto até ${ref}, sem herdados e sem desligados`,
      refMonth,
      dismissedApart(false),
    ),
    breakdown: [...byProcedure.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, list]) => ({
        label: code,
        text: formatIndicator(
          realized(list),
          list.length,
          `metas do procedimento ${code}`,
          refMonth,
        ).text,
      })),
  };
  const carried = live.filter((t) => t.carriedOver);
  const i6 = indicator(
    "I6",
    "Atrasados herdados",
    realized(carried),
    carried.length,
    "metas vencidas antes do início do ciclo (atrasados herdados)",
    refMonth,
  );
  const campaignRows = rows.filter((r) => r.sourceKind === "health_campaign");
  const programmedCampaigns = campaignRows.filter((r) =>
    r.slots.some((s) => s.current <= refMonth),
  );
  const cancelledCampaigns = programmedCampaigns.filter((r) => r.status === "cancelled");
  const consideredCampaigns = programmedCampaigns.filter((r) => r.status !== "cancelled");
  const i7 = indicator(
    "I7",
    "Campanhas",
    consideredCampaigns.filter((r) => r.slots.some((s) => isDone(s.status))).length,
    consideredCampaigns.length,
    `campanhas vinculadas programadas até ${ref}, exceto canceladas`,
    refMonth,
    cancelledCampaigns.length
      ? [`${cancelledCampaigns.length} campanha(s) cancelada(s), fora do denominador`]
      : [],
  );
  const unjustified = slotRows
    .flatMap((r) => r.slots)
    .filter((s) => s.status === "overdue_unjustified").length;
  const i8: Indicator = {
    key: "I8",
    label: "Atrasos sem justificativa",
    numerator: unjustified,
    denominator: null,
    denominatorLabel: "contagem, sem percentual",
    percent: null,
    text: `${unjustified} ação(ões) atrasada(s) sem justificativa até ${ref} (contagem, sem percentual)`,
    apart: [],
  };
  const moved = slotRows.flatMap((r) => r.slots).filter((s) => s.current !== s.original);
  const shift = moved.length
    ? moved.reduce((sum, s) => sum + Math.abs(monthDiff(s.original, s.current)), 0) /
      moved.length
    : 0;
  const i9: Indicator = {
    key: "I9",
    label: "Reprogramações",
    numerator: moved.length,
    denominator: null,
    denominatorLabel: "contagem, sem percentual",
    percent: null,
    text: moved.length
      ? `${moved.length} ação(ões) reprogramada(s); deslocamento médio de ${shift.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mês(es) (contagem, sem percentual)`
      : "Nenhuma reprogramação (contagem, sem percentual)",
    apart: [],
  };
  return [i1, i2, i3, i4, i5, i6, i7, i8, i9];
}

function notBaselined(key: string, label: string, denominatorLabel: string): Indicator {
  return {
    key,
    label,
    numerator: null,
    denominator: null,
    denominatorLabel,
    percent: null,
    text: "não se aplica (programação não aprovada)",
    apart: [],
  };
}

// ── Pendências (§7.2) ───────────────────────────────────────────────────────

export type PendingPerson = { name: string; functionAndGes: string };

export type OnDemandPending = {
  kind: "return_to_work" | "dismissal" | "change_of_function";
  employeeId: string;
  deadline: string | null;
  detail: string;
};

export function buildPending(input: {
  view: ActionScheduleView;
  targets: readonly TargetInput[];
  match: ReturnType<typeof matchExamTargets>;
  employees: readonly { id: string; status: string; dismissalDate: string | null }[];
  people: Readonly<Record<string, PendingPerson>>;
  onDemand: readonly OnDemandPending[];
  kind?: PendingKind;
}): PendingItem[] {
  const { view, kind } = input;
  const items: PendingItem[] = [];
  const employees = new Map(input.employees.map((e) => [e.id, e]));
  if (!kind || kind === "overdue" || kind === "unjustified")
    for (const row of view.rows)
      for (const s of row.slots) {
        if (!isOverdue(s.status)) continue;
        if (kind === "unjustified" && s.status !== "overdue_unjustified") continue;
        items.push({
          kind: "overdue_slot",
          deadline: monthEndDate(s.current),
          deadlineLabel: monthLabelLong(s.current),
          actionItem: row.item,
          what: row.what,
          employeeId: null,
          worker: null,
          functionAndGes: null,
          exam: null,
          justified: s.status === "overdue_justified",
          detail:
            s.status === "overdue_justified"
              ? `Justificado: ${s.justification ?? ""}`
              : `Programado para ${monthLabelLong(s.original)}${s.current !== s.original ? `, reprogramado para ${monthLabelLong(s.current)}` : ""}; sem realização e sem justificativa.`,
        });
      }
  if (!kind || kind === "exam_targets") {
    const actions = new Map(view.rows.map((r) => [r.actionId, r]));
    for (const t of input.targets) {
      if (input.match.byTarget.has(t.id)) continue;
      if (monthOf(t.dueMonth) >= view.refMonth) continue;
      if (dismissedBefore(employees.get(t.employeeId), t.dueMonth)) continue;
      const row = actions.get(t.actionId);
      const person = input.people[t.employeeId];
      items.push({
        kind: "exam_target",
        deadline: monthEndDate(t.dueMonth),
        deadlineLabel: monthLabelLong(t.dueMonth),
        actionItem: row?.item ?? null,
        what: row?.what ?? "Metas de exame",
        employeeId: t.employeeId,
        worker: person?.name ?? "Trabalhador",
        functionAndGes: person?.functionAndGes ?? null,
        exam: `${t.procedureCode}${t.otherDescription ? ` ${t.otherDescription}` : ""} · ${EXAM_TYPE_LABELS[t.examType]}`,
        justified: false,
        detail:
          [
            t.carriedOver ? "Atrasado herdado (vencido antes do início do ciclo)." : "",
            employees.get(t.employeeId)?.status === "on_leave"
              ? "Afastado no mês previsto."
              : "",
          ]
            .filter(Boolean)
            .join(" ") || "Meta vencida sem exame registrado.",
      });
    }
  }
  if (!kind || kind === "on_demand")
    for (const p of input.onDemand) {
      const person = input.people[p.employeeId];
      items.push({
        kind: p.kind,
        deadline: p.deadline,
        deadlineLabel: p.deadline ? dateLabel(p.deadline) : "sem data conhecida",
        actionItem: null,
        what:
          p.kind === "return_to_work"
            ? "Exame de retorno ao trabalho"
            : p.kind === "change_of_function"
              ? "Exame de mudança de riscos ocupacionais"
              : "Exame demissional",
        employeeId: p.employeeId,
        worker: person?.name ?? "Trabalhador",
        functionAndGes: person?.functionAndGes ?? null,
        exam: EXAM_TYPE_LABELS[p.kind],
        justified: false,
        detail: p.detail,
      });
    }
  return items.sort(
    (a, b) =>
      (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") ||
      (a.actionItem ?? 9999) - (b.actionItem ?? 9999) ||
      (a.worker ?? "").localeCompare(b.worker ?? "", "pt-BR"),
  );
}

export const PENDING_KIND_ITEM_LABELS: Record<PendingItem["kind"], string> = {
  overdue_slot: "Ação atrasada",
  exam_target: "Meta de exame vencida",
  return_to_work: "Retorno ao trabalho",
  dismissal: "Demissional",
  change_of_function: "Mudança de riscos",
};

/** Célula de CSV com a mesma proteção de fórmula do cronograma nominal. */
const csvCell = (raw: string) => {
  const value = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[";\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
};

export function pendingCsv(items: readonly PendingItem[]): string {
  const header = [
    "Tipo",
    "Prazo",
    "Item",
    "Ação",
    "Trabalhador",
    "Função + GES",
    "Exame",
    "Detalhe",
  ];
  const lines = items.map((i) =>
    [
      PENDING_KIND_ITEM_LABELS[i.kind],
      i.deadlineLabel,
      i.actionItem === null ? "" : String(i.actionItem),
      i.what,
      i.worker ?? "",
      i.functionAndGes ?? "",
      i.exam ?? "",
      i.detail,
    ]
      .map(csvCell)
      .join(";"),
  );
  return `﻿${[header.join(";"), ...lines].join("\r\n")}\r\n`;
}

export function isExamType(value: unknown): value is ExamType {
  return typeof value === "string" && (EXAM_TYPES as readonly string[]).includes(value);
}
