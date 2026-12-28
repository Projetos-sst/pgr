/**
 * Indicação de CAT pelo médico (NOB-110, F6b, lacuna 10). Regras puras.
 *
 * - NR-7 7.5.19.5 a–c: constatada doença do trabalho ou disfunção, a ORGANIZAÇÃO emite a CAT,
 *   afasta o trabalhador quando necessário e o encaminha à Previdência se o afastamento passar de
 *   15 dias;
 * - NR-7 7.5.19.6: o médico avalia examinar outros trabalhadores na mesma situação.
 *
 * Padrão conservador do desenho 08 §11: a indicação é ato explícito do médico (examinador do exame
 * ou coordenador em vigor, D10.1), nunca inferida; NÃO emite a CAT, não gera S-2210 e não transmite
 * nada (R7). Conteúdo mínimo (D10.2): trabalhador, data do evento, natureza e indicações de
 * afastamento e de encaminhamento ao INSS. Sem CID e sem diagnóstico (a nota recusa padrão de CID
 * e CPF). Não é registro de doença relacionada ao trabalho (D10.4).
 */
import { z } from "zod";

import { requiredUuid } from "@/shared/domains/pgr/form-fields";

import { containsCpf, CPF_PATTERN_SOURCE } from "./pgr-communication";

export const CAT_NATURES = ["occupational_disease", "work_accident"] as const;
export type CatNature = (typeof CAT_NATURES)[number];
export const CAT_NATURE_LABELS: Record<CatNature, string> = {
  occupational_disease: "Doença do trabalho ou disfunção",
  work_accident: "Acidente de trabalho",
};

export const CAT_EVENT_KINDS = ["cat_registered", "not_issued", "cancelled"] as const;
export type CatEventKind = (typeof CAT_EVENT_KINDS)[number];
export const CAT_EVENT_LABELS: Record<CatEventKind, string> = {
  cat_registered: "CAT registrada pela organização",
  not_issued: "CAT não emitida pela organização",
  cancelled: "Indicação cancelada pelo médico",
};

export const CAT_NOTICE_STATUSES = [
  "pending_employer",
  "cat_registered",
  "not_issued",
  "cancelled",
] as const;
export type CatNoticeStatus = (typeof CAT_NOTICE_STATUSES)[number];
export const CAT_NOTICE_STATUS_LABELS: Record<CatNoticeStatus, string> = {
  pending_employer: "Indicada, aguardando a organização",
  cat_registered: "CAT registrada",
  not_issued: "Não emitida (motivo registrado)",
  cancelled: "Cancelada",
};

export const CAT_NOTE_MAX = 1000;
export const CAT_EVENT_NOTE_MIN = 10;

/** Textos normativos mostrados ao médico na indicação (sem interpretação). */
export const CAT_NOTICE_GUIDANCE =
  "NR-7 7.5.19.5: constatada doença do trabalho ou disfunção, cabe à organização emitir a CAT, afastar o trabalhador quando necessário e encaminhá-lo à Previdência Social se o afastamento passar de 15 dias. NR-7 7.5.19.6: avalie a necessidade de examinar outros trabalhadores na mesma situação. Esta indicação não emite a CAT nem transmite nada: avisa a organização, sem CID e sem diagnóstico.";

/** Padrão de CID-10 (letra, exceto U, e dois dígitos), início de palavra, sem distinção de caixa. */
export const CID_PATTERN_SOURCE = String.raw`(^|[^A-Za-z0-9])[A-TV-Z][0-9]{2}`;
const CID_PATTERN = new RegExp(CID_PATTERN_SOURCE, "i");
export function containsCid(text: string): boolean {
  return CID_PATTERN.test(text);
}
export { CPF_PATTERN_SOURCE, containsCpf };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isoDate = (message: string) =>
  z
    .string({ error: message })
    .regex(ISO, message)
    .refine(
      (v) =>
        !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
        new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v,
      message,
    );
const emptyToUndefined = (v: unknown) =>
  v === "" || v === null || (typeof v === "string" && v.trim() === "") ? undefined : v;

const safeNote = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min, `Nota: mínimo de ${min} caracteres.`)
    .max(max, `Nota: máximo de ${max} caracteres.`)
    .refine(
      (v) => !containsCid(v),
      "Não informe CID nem diagnóstico: a indicação leva só o necessário à emissão da CAT.",
    )
    .refine((v) => !containsCpf(v), "Não informe CPF na nota.");

export const catNoticeInputSchema = z
  .object({
    employeeId: requiredUuid("Funcionário inválido."),
    healthExamId: z.preprocess(
      emptyToUndefined,
      requiredUuid("Exame inválido.").optional(),
    ),
    absenceId: z.preprocess(
      emptyToUndefined,
      requiredUuid("Afastamento inválido.").optional(),
    ),
    nature: z.enum(CAT_NATURES, { error: "Informe a natureza do evento." }),
    eventOn: isoDate("Data do evento inválida."),
    leaveRecommended: z.boolean({ error: "Informe se o afastamento é indicado." }),
    socialSecurityReferralRecommended: z.boolean({
      error: "Informe se o encaminhamento à Previdência é indicado.",
    }),
    note: z.preprocess(emptyToUndefined, safeNote(CAT_NOTE_MAX).optional()),
  })
  .strict();
export type CatNoticeValues = z.output<typeof catNoticeInputSchema>;

export const catNoticeEventSchema = z
  .object({
    kind: z.enum(CAT_EVENT_KINDS, { error: "Evento inválido." }),
    accidentId: z.preprocess(
      emptyToUndefined,
      requiredUuid("Acidente inválido.").optional(),
    ),
    note: z.preprocess(
      emptyToUndefined,
      safeNote(CAT_NOTE_MAX, CAT_EVENT_NOTE_MIN).optional(),
    ),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === "cat_registered" && !v.accidentId)
      ctx.addIssue({
        code: "custom",
        path: ["accidentId"],
        message: "Ligue o registro do acidente com a CAT (módulo de Incidentes).",
      });
    if (v.kind !== "cat_registered" && v.accidentId)
      ctx.addIssue({
        code: "custom",
        path: ["accidentId"],
        message: "O acidente acompanha só a CAT registrada.",
      });
    if (v.kind === "not_issued" && !v.note)
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: "Informe o motivo da organização para não emitir a CAT.",
      });
  });
export type CatNoticeEventValues = z.output<typeof catNoticeEventSchema>;

/** Situação derivada: um único evento decide (o banco aceita só um por indicação). */
export function deriveCatNoticeStatus(
  events: readonly { kind: CatEventKind | string }[],
): CatNoticeStatus {
  const last = events.at(-1)?.kind;
  if (last === "cat_registered" || last === "not_issued" || last === "cancelled")
    return last;
  return "pending_employer";
}

export type CatNoticeView = {
  id: string;
  companyId: string;
  employeeId: string;
  employeeName: string | null;
  healthExamId: string | null;
  absenceId: string | null;
  nature: CatNature;
  natureLabel: string;
  eventOn: string;
  leaveRecommended: boolean;
  socialSecurityReferralRecommended: boolean;
  note: string | null;
  authorName: string | null;
  createdAt: string;
  status: CatNoticeStatus;
  statusLabel: string;
  event: {
    kind: CatEventKind;
    label: string;
    accidentId: string | null;
    note: string | null;
    recordedAt: string;
  } | null;
  /** Eventos que a conta pode registrar agora (a tela só mostra estes). */
  availableEvents: CatEventKind[];
};
