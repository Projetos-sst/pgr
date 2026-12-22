import { z } from "zod";

import { todayInSaoPaulo } from "@/shared/dates";

import { requiredUuid } from "./form-fields";

export const PSYCHOSOCIAL_EVALUATION_OUTCOMES = ["not_identified"] as const;
export type PsychosocialEvaluationOutcome =
  (typeof PSYCHOSOCIAL_EVALUATION_OUTCOMES)[number];

export const PSYCHOSOCIAL_LISTENING_METHODS = [
  "campaign",
  "interview",
  "meeting",
  "questionnaire",
  "other",
] as const;
export type PsychosocialListeningMethod = (typeof PSYCHOSOCIAL_LISTENING_METHODS)[number];

export const PSYCHOSOCIAL_LISTENING_METHOD_LABELS: Record<
  PsychosocialListeningMethod,
  string
> = {
  campaign: "Campanha psicossocial",
  interview: "Entrevistas",
  meeting: "Reunião com os trabalhadores",
  questionnaire: "Questionário",
  other: "Outra forma",
};

export const PSYCHOSOCIAL_JUSTIFICATION_MIN = 20;

const MAX_TEXT = 2000;

function requiredText(label: string, min: number, max: number) {
  return z
    .string({ error: `${label}: informe o texto.` })
    .trim()
    .min(min, `${label}: mínimo de ${min} caracteres.`)
    .max(max, `${label}: máximo de ${max} caracteres.`);
}

const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

export const psychosocialEvaluationInputSchema = z
  .object({
    justification: requiredText(
      "Justificativa",
      PSYCHOSOCIAL_JUSTIFICATION_MIN,
      MAX_TEXT,
    ),
    listeningMethod: z.enum(PSYCHOSOCIAL_LISTENING_METHODS, {
      error: "Escolha a forma de escuta registrada pelo sistema.",
    }),
    listeningDescription: z.preprocess(
      blankToUndefined,
      requiredText("Descrição da escuta", 3, MAX_TEXT).optional(),
    ),
    campaignId: z.preprocess(
      blankToUndefined,
      requiredUuid("Campanha inválida.").optional(),
    ),
    confirmedBy: requiredText("Quem confirmou (nome e função)", 3, 200),
    confirmedOn: z.iso.date("Data da confirmação inválida (AAAA-MM-DD)."),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.listeningMethod === "campaign" && !value.campaignId)
      ctx.addIssue({
        code: "custom",
        path: ["campaignId"],
        message: "Escolha a campanha usada na escuta.",
      });
    if (value.listeningMethod === "other" && !value.listeningDescription)
      ctx.addIssue({
        code: "custom",
        path: ["listeningDescription"],
        message: "Descreva a forma de escuta usada.",
      });
    if (value.confirmedOn > todayInSaoPaulo())
      ctx.addIssue({
        code: "custom",
        path: ["confirmedOn"],
        message: "A data da confirmação não pode ser futura.",
      });
  });

export type PsychosocialEvaluationInput = z.input<typeof psychosocialEvaluationInputSchema>;
export type PsychosocialEvaluationValues = z.output<
  typeof psychosocialEvaluationInputSchema
>;

export type PsychosocialEvaluationRecord = {
  outcome: PsychosocialEvaluationOutcome;
  justification: string;
  listeningMethod: PsychosocialListeningMethod;
  listeningDescription: string | null;
  campaignId: string | null;
  campaignName: string | null;
  confirmedBy: string;
  confirmedOn: string;
  recordedBy: string;
  recordedAt: string;
};

export type PsychosocialEvaluationStatus = "identified" | "not_identified" | "missing";

export const PSYCHOSOCIAL_AGENT_TYPE = "psychosocial";

type PsychosocialEvaluationCompleteness = {
  justification: string;
  listeningMethod: PsychosocialListeningMethod;
  listeningDescription: string | null;
  campaignId: string | null;
  confirmedBy: string;
  confirmedOn: string;
};

export function isPsychosocialEvaluationComplete(
  record: PsychosocialEvaluationCompleteness,
): boolean {
  if (record.justification.trim().length < PSYCHOSOCIAL_JUSTIFICATION_MIN) return false;
  if (record.confirmedBy.trim() === "" || record.confirmedOn === "") return false;
  if (record.listeningMethod === "campaign") return record.campaignId !== null;
  if (record.listeningMethod === "other")
    return (record.listeningDescription ?? "").trim() !== "";
  return true;
}

export function psychosocialEvaluationStatus(
  ges: { risks: readonly { agentType: string }[] },
  record: PsychosocialEvaluationCompleteness | null,
): PsychosocialEvaluationStatus {
  if (ges.risks.some((risk) => risk.agentType === PSYCHOSOCIAL_AGENT_TYPE))
    return "identified";
  return record && isPsychosocialEvaluationComplete(record) ? "not_identified" : "missing";
}

const brDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function psychosocialEvaluationStatusLabel(
  status: PsychosocialEvaluationStatus,
  record: { confirmedOn: string } | null,
): string {
  if (status === "identified") return "Psicossocial: fatores identificados";
  if (status === "not_identified" && record)
    return `Psicossocial: não identificados (confirmado em ${brDate(record.confirmedOn)})`;
  return "Psicossocial: avaliação pendente";
}

export function psychosocialListeningDetail(record: {
  listeningMethod: PsychosocialListeningMethod;
  listeningDescription: string | null;
  campaignName: string | null;
}): string {
  const label = PSYCHOSOCIAL_LISTENING_METHOD_LABELS[record.listeningMethod];
  const detail = record.campaignName ?? record.listeningDescription;
  return detail ? `${label} (${detail})` : label;
}

export function psychosocialDocumentLine(
  status: PsychosocialEvaluationStatus,
  record: PsychosocialEvaluationRecord | null,
): string | null {
  if (status === "identified")
    return "Fatores psicossociais: identificados no inventário";
  if (status !== "not_identified" || !record) return null;
  return `Fatores psicossociais: não identificados — escuta: ${psychosocialListeningDetail(record)}; confirmado por ${record.confirmedBy} em ${brDate(record.confirmedOn)}. Justificativa: ${record.justification}.`;
}
