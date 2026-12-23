import { z } from "zod";

import { todayInSaoPaulo } from "@/shared/dates";
import { brDate, exemptionText } from "@/shared/domains/exemption/exemption-common";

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

const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

export const psychosocialEvaluationInputSchema = z
  .object({
    justification: exemptionText(
      PSYCHOSOCIAL_JUSTIFICATION_MIN,
      MAX_TEXT,
      "Justificativa",
    ),
    listeningMethod: z.enum(PSYCHOSOCIAL_LISTENING_METHODS, {
      error: "Escolha a forma de escuta registrada pelo sistema.",
    }),
    listeningDescription: z.preprocess(
      blankToUndefined,
      exemptionText(3, MAX_TEXT, "Descrição da escuta").optional(),
    ),
    campaignId: z.preprocess(
      blankToUndefined,
      requiredUuid("Campanha inválida.").optional(),
    ),
    confirmedBy: exemptionText(3, 200, "Quem confirmou (nome e função)"),
    confirmedOn: z.iso.date({
      error: (issue) =>
        issue.input === ""
          ? "Informe a data da confirmação com os trabalhadores."
          : "Data da confirmação inválida (AAAA-MM-DD).",
    }),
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

export type PsychosocialEvaluationInput = z.input<
  typeof psychosocialEvaluationInputSchema
>;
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
  if (record.listeningMethod === "other")
    return (record.listeningDescription ?? "").trim() !== "";
  return true;
}

export type PsychosocialEvaluationScreenRecord = PsychosocialEvaluationRecord & {
  recordedByName: string;
};

export function psychosocialEvaluationStatus(
  ges: { risks: readonly { agentType: string }[] },
  record: PsychosocialEvaluationCompleteness | null,
): PsychosocialEvaluationStatus {
  if (ges.risks.some((risk) => risk.agentType === PSYCHOSOCIAL_AGENT_TYPE))
    return "identified";
  return record && isPsychosocialEvaluationComplete(record)
    ? "not_identified"
    : "missing";
}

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
  const removedCampaign =
    record.listeningMethod === "campaign" ? "campanha removida" : null;
  const detail = record.campaignName ?? record.listeningDescription ?? removedCampaign;
  return detail ? `${label} (${detail})` : label;
}

function withFinalPeriod(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export function psychosocialDocumentLine(
  status: PsychosocialEvaluationStatus,
  record: PsychosocialEvaluationRecord | null,
): string | null {
  if (status === "identified")
    return "Fatores psicossociais: identificados no inventário";
  if (status !== "not_identified" || !record) return null;
  return `Fatores psicossociais: não identificados — escuta: ${psychosocialListeningDetail(record)}; confirmado por ${record.confirmedBy} em ${brDate(record.confirmedOn)}. Justificativa: ${withFinalPeriod(record.justification)}`;
}
