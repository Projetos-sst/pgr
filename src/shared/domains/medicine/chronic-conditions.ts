/**
 * Condições crônicas no prontuário segregado (NOB-143). Regras puras: validação das entradas e a
 * periodicidade de acompanhamento, que só vale confirmada por médico.
 *
 * O sistema não cria critério clínico: não diagnostica, não decide aptidão e não calcula
 * periodicidade. Todo texto e todo número são escritos pelo médico; a periodicidade entra como
 * sugestão e só passa a valer com a confirmação explícita de um médico (NR-7 7.5.8 II a 1: "a
 * cada ano ou em intervalos menores, a critério do médico responsável" vale para o exame clínico
 * ocupacional e não é aplicada aqui). Dado de saúde sensível (LGPD art. 11): nunca vai ao ASO, ao
 * PCMSO, ao relatório analítico, a exportação, a IA ou a log.
 */
import { z } from "zod";

import { todayInSaoPaulo } from "@/shared/dates";

export const CHRONIC_CONDITION_STATUSES = ["active", "controlled", "resolved"] as const;
export type ChronicConditionStatus = (typeof CHRONIC_CONDITION_STATUSES)[number];

export const CHRONIC_CONDITION_STATUS_LABELS: Record<ChronicConditionStatus, string> = {
  active: "Ativa",
  controlled: "Controlada",
  resolved: "Resolvida",
};

export const CHRONIC_DESCRIPTION_MAX = 500;
export const CHRONIC_NOTES_MAX = 5000;
/** Limite técnico de formato do campo (não é critério clínico). */
export const FOLLOW_UP_PERIODICITY_MAX_MONTHS = 60;

/** CID-10 só no formato (letra, dois dígitos, subcategoria opcional). Sem consulta a catálogo. */
export const ICD10_FORMAT = /^[A-Z][0-9]{2}(\.[0-9A-Z]{1,2})?$/;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validIso = (v: string) =>
  ISO.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

const emptyToNull = (v: unknown) =>
  v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? null : v;

const icd10Code = z.preprocess(
  emptyToNull,
  z
    .string({ error: "CID-10 inválido (ex.: E11 ou I10)." })
    .trim()
    .toUpperCase()
    .regex(ICD10_FORMAT, "CID-10 inválido (ex.: E11 ou I10).")
    .nullable(),
);

const diagnosedOn = z.preprocess(
  emptyToNull,
  z
    .string({ error: "Data do diagnóstico inválida." })
    .refine(validIso, "Data do diagnóstico inválida.")
    .refine(
      (v) => v <= todayInSaoPaulo(),
      "A data do diagnóstico não pode ser no futuro.",
    )
    .nullable(),
);

const notes = z.preprocess(
  emptyToNull,
  z
    .string({ error: "Observações inválidas." })
    .trim()
    .max(
      CHRONIC_NOTES_MAX,
      `Observações: máximo de ${CHRONIC_NOTES_MAX.toLocaleString("pt-BR")} caracteres.`,
    )
    .nullable(),
);

const months = z.coerce
  .number({ error: "Periodicidade inválida (meses)." })
  .int("A periodicidade é um número inteiro de meses.")
  .min(1, "A periodicidade mínima é 1 mês.")
  .max(
    FOLLOW_UP_PERIODICITY_MAX_MONTHS,
    `A periodicidade máxima é de ${FOLLOW_UP_PERIODICITY_MAX_MONTHS} meses.`,
  );

const followUpPeriodicityMonths = z.preprocess(emptyToNull, months.nullable());

/** Cadastro e edição (substituição completa dos campos clínicos). */
export const chronicConditionInputSchema = z
  .object({
    description: z
      .string({ error: "Descreva a condição." })
      .trim()
      .min(1, "Descreva a condição.")
      .max(
        CHRONIC_DESCRIPTION_MAX,
        `Descrição: máximo de ${CHRONIC_DESCRIPTION_MAX} caracteres.`,
      ),
    icd10Code: icd10Code.optional().default(null),
    diagnosedOn: diagnosedOn.optional().default(null),
    status: z
      .enum(CHRONIC_CONDITION_STATUSES, { error: "Situação inválida." })
      .optional()
      .default("active"),
    notes: notes.optional().default(null),
    followUpPeriodicityMonths: followUpPeriodicityMonths.optional().default(null),
  })
  .strict();

export type ChronicConditionValues = z.output<typeof chronicConditionInputSchema>;

/**
 * Confirmação da periodicidade sugerida: o médico confirma o valor que está vendo. Se o valor
 * registrado mudou nesse meio-tempo, a confirmação é recusada (nada é confirmado por engano).
 */
export const periodicityConfirmationSchema = z
  .object({ followUpPeriodicityMonths: months })
  .strict();

export type PeriodicityState = {
  followUpPeriodicityMonths: number | null;
  periodicityConfirmedAt: Date | string | null;
};

/** Periodicidade que vale: só a confirmada por médico; sugestão sem confirmação não conta. */
export function effectiveFollowUpPeriodicity(row: PeriodicityState): number | null {
  return row.followUpPeriodicityMonths !== null && row.periodicityConfirmedAt
    ? row.followUpPeriodicityMonths
    : null;
}

/**
 * Edição: mudar a periodicidade sugerida desfaz a confirmação; manter o valor mantém a
 * confirmação existente.
 */
export function keepsPeriodicityConfirmation(
  current: PeriodicityState,
  nextMonths: number | null,
): boolean {
  return (
    !!current.periodicityConfirmedAt && current.followUpPeriodicityMonths === nextMonths
  );
}

export type ConfirmationCheck =
  | { ok: true }
  | { ok: false; reason: "no_suggestion" | "value_changed" };

/** A confirmação vale para o valor registrado agora, e só se houver valor sugerido. */
export function checkPeriodicityConfirmation(
  current: PeriodicityState,
  confirmedMonths: number,
): ConfirmationCheck {
  if (current.followUpPeriodicityMonths === null)
    return { ok: false, reason: "no_suggestion" };
  if (current.followUpPeriodicityMonths !== confirmedMonths)
    return { ok: false, reason: "value_changed" };
  return { ok: true };
}

export const PERIODICITY_CONFIRMATION_MESSAGES = {
  no_suggestion: "Não há periodicidade sugerida para confirmar.",
  value_changed:
    "A periodicidade registrada mudou. Confira o valor atual antes de confirmar.",
} as const;

export type ChronicConditionView = {
  id: string;
  description: string;
  icd10Code: string | null;
  diagnosedOn: string | null;
  status: ChronicConditionStatus;
  notes: string | null;
  followUpPeriodicity: {
    suggestedMonths: number | null;
    confirmed: boolean;
    confirmedAt: string | null;
    confirmedByName: string | null;
    /** Só a confirmada por médico; `null` = sem periodicidade em vigor. */
    effectiveMonths: number | null;
  };
  createdByName: string | null;
  createdAt: string;
  updatedByName: string | null;
  updatedAt: string;
};

export type ChronicConditionEventView = {
  id: string;
  kind: "created" | "updated" | "periodicity_confirmed";
  snapshot: Record<string, unknown>;
  medicoName: string | null;
  occurredAt: string;
};

export const CHRONIC_EVENT_LABELS: Record<ChronicConditionEventView["kind"], string> = {
  created: "Registrada",
  updated: "Atualizada",
  periodicity_confirmed: "Periodicidade confirmada",
};
