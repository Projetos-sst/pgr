import { z } from "zod";

import { dateInSaoPaulo, saoPauloLocalToInstant, todayInSaoPaulo } from "@/shared/dates";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

import { CLINICAL_EXAM_PROCEDURE_CODE } from "./exam-rules";
import { procedureSelectionSchema } from "./procedure-catalog";

/**
 * Complementar realizado SEM exame clínico e recibo de entrega do resultado (NOB-110, F2d; NR-7
 * 7.5.19.3: "o empregador deve emitir recibo de entrega do resultado do exame complementar
 * realizado sem exame clínico [...], em meio físico quando solicitado").
 *
 * O que o sistema guarda e mostra (e nunca presume):
 * - só a indicação do procedimento (Tabela 27), a data e a SITUAÇÃO do resultado (pendente ou
 *   disponível). Nunca o resultado, a interpretação, a aptidão, o CID ou texto clínico (CEM art. 73
 *   e 76; CFM 2.323/2022 art. 6º V, por analogia): o recibo diz que o trabalhador RECEBEU o
 *   resultado, não qual é;
 * - sem exame clínico não há ASO nem aptidão (NR-7 7.5.19): o registro não gera ASO e não entra na
 *   readiness, nas impressões digitais, no S-2220 nem no aproveitamento do ASO (D1.5);
 * - sem interpretação nem alerta automático nesta fase (D1.4);
 * - entrega só com resultado disponível (D1.3); pedido de via física a qualquer momento;
 * - "comprovada" só com recibo assinado pelo trabalhador anexado (D1.6); a assinatura é manual,
 *   no papel: o sistema nunca simula assinatura.
 */

export const STANDALONE_RESULT_STATUSES = ["pending", "available"] as const;
export type StandaloneResultStatusValue = (typeof STANDALONE_RESULT_STATUSES)[number];
export const STANDALONE_RESULT_STATUS_LABELS: Record<
  StandaloneResultStatusValue,
  string
> = {
  pending: "Resultado pendente",
  available: "Resultado disponível",
};

export const RESULT_RECEIPT_METHODS = ["physical_copy", "digital_copy"] as const;
export type ResultReceiptMethodValue = (typeof RESULT_RECEIPT_METHODS)[number];
export const RESULT_RECEIPT_METHOD_LABELS: Record<ResultReceiptMethodValue, string> = {
  physical_copy: "Via física entregue ao trabalhador",
  digital_copy: "Cópia digital por canal informado",
};

export const RESULT_RECEIPT_DELIVERED_BY_KINDS = [
  "health_team",
  "clinic",
  "office",
] as const;
export type ResultReceiptDeliveredByKindValue =
  (typeof RESULT_RECEIPT_DELIVERED_BY_KINDS)[number];
export const RESULT_RECEIPT_DELIVERED_BY_LABELS: Record<
  ResultReceiptDeliveredByKindValue,
  string
> = {
  health_team: "Equipe de saúde",
  clinic: "Clínica",
  office: "Escritório",
};

export const RESULT_RECEIPT_EVIDENCE_KINDS = [
  "signed_receipt",
  "channel_confirmation",
] as const;
export type ResultReceiptEvidenceKindValue =
  (typeof RESULT_RECEIPT_EVIDENCE_KINDS)[number];
export const RESULT_RECEIPT_EVIDENCE_LABELS: Record<
  ResultReceiptEvidenceKindValue,
  string
> = {
  signed_receipt: "Recibo assinado pelo trabalhador (digitalizado)",
  channel_confirmation: "Comprovante do canal (ex.: confirmação de envio ou leitura)",
};

export const STANDALONE_NO_ASO_NOTICE = "Este registro não gera ASO nem aptidão.";
export const RESULT_RECEIPT_EVIDENCE_WARNING =
  "Anexe o recibo assinado, nunca o laudo: o resultado não é guardado aqui.";
export const CLINICAL_EXAM_NOT_STANDALONE_MESSAGE =
  "O exame clínico (0295) não é complementar avulso: registre um exame ocupacional.";
export const RESULT_PENDING_DELIVERY_MESSAGE =
  "O resultado ainda está pendente: a entrega só é registrada com o resultado disponível. O pedido de via física pode ser registrado a qualquer momento.";
export const STANDALONE_ANNULLED_MESSAGE =
  "O registro deste complementar foi anulado: nada é registrado nele.";
export const RESULT_ALREADY_DELIVERED_MESSAGE =
  "O resultado já foi entregue ao trabalhador: a situação e a data do resultado não mudam. Corrija a entrega antes.";

const optionalTrimmed = (max: number, message = `Máximo de ${max} caracteres.`) =>
  z
    .string()
    .trim()
    .max(max, message)
    .optional()
    .transform((v) => (v ? v : null));

const isoDate = z.iso.date("Data inválida (use AAAA-MM-DD)");
const notFuture = (message: string) =>
  isoDate.refine((value) => value <= todayInSaoPaulo(), { message });

const optionalDate = z.preprocess(
  (v) => (v === "" || v === null ? undefined : v),
  notFuture("A data do resultado disponível não pode ser futura.").optional(),
);
const optionalClinic = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  requiredUuid("Clínica inválida.").nullable().optional(),
);

/** Situação do resultado e a data em que ficou disponível (obrigatória com "disponível"). */
function refineResult(
  value: {
    resultStatus: StandaloneResultStatusValue;
    resultAvailableOn?: string | undefined;
    performedAt?: string;
  },
  ctx: z.RefinementCtx,
) {
  if (value.resultStatus === "available" && !value.resultAvailableOn)
    ctx.addIssue({
      code: "custom",
      path: ["resultAvailableOn"],
      message: "Informe a data em que o resultado ficou disponível.",
    });
  if (value.resultStatus === "pending" && value.resultAvailableOn)
    ctx.addIssue({
      code: "custom",
      path: ["resultAvailableOn"],
      message: "Resultado pendente não tem data de disponibilidade.",
    });
  if (
    value.performedAt &&
    value.resultAvailableOn &&
    value.resultAvailableOn < value.performedAt
  )
    ctx.addIssue({
      code: "custom",
      path: ["resultAvailableOn"],
      message: "O resultado não pode ficar disponível antes da realização do exame.",
    });
}

export const standaloneProcedureInputSchema = z
  .object({
    employeeId: requiredUuid("Selecione o trabalhador."),
    code: procedureSelectionSchema.shape.code.refine(
      (code) => code !== CLINICAL_EXAM_PROCEDURE_CODE,
      CLINICAL_EXAM_NOT_STANDALONE_MESSAGE,
    ),
    otherDescription: z
      .string()
      .trim()
      .max(500, "Máximo de 500 caracteres.")
      .transform((v) => (v === "" ? undefined : v))
      .optional(),
    performedAt: notFuture("Data de realização não pode ser no futuro"),
    clinicId: optionalClinic,
    resultStatus: z
      .enum(STANDALONE_RESULT_STATUSES, { error: "Situação do resultado inválida." })
      .default("pending"),
    resultAvailableOn: optionalDate,
  })
  .strict()
  .superRefine((value, ctx) => {
    const parsed = procedureSelectionSchema.safeParse({
      code: value.code,
      otherDescription: value.otherDescription,
    });
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        if (issue.path[0] === "otherDescription")
          ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
    refineResult(value, ctx);
  });
export type StandaloneProcedureValues = z.output<typeof standaloneProcedureInputSchema>;

/** Alteração permitida: situação do resultado (com a data) e clínica. O resto não muda. */
export const standaloneProcedureUpdateSchema = z
  .object({
    resultStatus: z.enum(STANDALONE_RESULT_STATUSES, {
      error: "Situação do resultado inválida.",
    }),
    resultAvailableOn: optionalDate,
    clinicId: optionalClinic,
  })
  .strict()
  .superRefine((value, ctx) => refineResult(value, ctx));
export type StandaloneProcedureUpdate = z.output<typeof standaloneProcedureUpdateSchema>;

/** Data e hora local de São Paulo → instante, pela regra IANA de America/Sao_Paulo. */
const localDateTime = z
  .string({ error: "Informe data e hora." })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Informe data e hora.")
  .transform((v) => saoPauloLocalToInstant(v) ?? new Date(Number.NaN))
  .refine((d) => !Number.isNaN(d.getTime()), "Data e hora inválidas.");

export const resultReceiptInputSchema = z
  .object({
    kind: z.enum(["delivered", "physical_copy_requested"], {
      error: "Informe se é uma entrega do resultado ou um pedido de via física.",
    }),
    occurredAt: localDateTime,
    method: z
      .enum(RESULT_RECEIPT_METHODS, { error: "Forma de entrega inválida." })
      .optional(),
    channelDescription: optionalTrimmed(300),
    deliveredByKind: z
      .enum(RESULT_RECEIPT_DELIVERED_BY_KINDS, { error: "Informe quem entregou." })
      .optional(),
    deliveredByName: optionalTrimmed(200),
    evidenceKind: z
      .enum(RESULT_RECEIPT_EVIDENCE_KINDS, { error: "Tipo de comprovante inválido." })
      .optional()
      .or(z.literal("").transform(() => undefined)),
  })
  .strict()
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (v.kind === "delivered") {
      if (!v.method) issue("method", "Informe a forma de entrega.");
      if (
        v.method === "digital_copy" &&
        (!v.channelDescription || v.channelDescription.length < 5)
      )
        issue(
          "channelDescription",
          "Na cópia digital, informe o canal usado (mínimo de 5 caracteres).",
        );
      if (v.method !== "digital_copy" && v.channelDescription)
        issue("channelDescription", "O canal só é informado na cópia digital.");
      if (!v.deliveredByKind) issue("deliveredByKind", "Informe quem entregou.");
      if (!v.deliveredByName || v.deliveredByName.length < 2)
        issue(
          "deliveredByName",
          "Informe o nome de quem entregou (mínimo de 2 caracteres).",
        );
    } else {
      if (v.method) issue("method", "Pedido de via física não tem forma de entrega.");
      if (v.channelDescription)
        issue("channelDescription", "Pedido de via física não tem canal.");
      if (v.deliveredByKind || v.deliveredByName)
        issue("deliveredByKind", "Pedido de via física não tem quem entregou.");
      if (v.evidenceKind) issue("evidenceKind", "Comprovante só acompanha uma entrega.");
    }
  });
export type ResultReceiptInput = z.output<typeof resultReceiptInputSchema>;

export const resultReceiptVoidSchema = z
  .object({
    reason: z
      .string({ error: "Explique a correção." })
      .trim()
      .min(10, "Explique a correção em pelo menos 10 caracteres.")
      .max(1000, "Máximo de 1.000 caracteres."),
  })
  .strict();

export const standaloneAnnulmentSchema = z
  .object({
    reason: z
      .string({ error: "Informe o motivo da anulação." })
      .trim()
      .min(10, "Explique a anulação em pelo menos 10 caracteres.")
      .max(2000, "Máximo de 2.000 caracteres."),
  })
  .strict();

/**
 * Momento do registro: não futuro (tolerância de 5 min) e não anterior à realização; a entrega,
 * também não anterior ao dia em que o resultado ficou disponível. O banco confere de novo.
 */
export function receiptOccurredAtProblem(
  kind: ResultReceiptInput["kind"],
  occurredAt: Date,
  procedure: { performedAt: string; resultAvailableOn: string | null },
  now: Date,
): string | null {
  if (occurredAt.getTime() > now.getTime() + 5 * 60 * 1000)
    return "A data do registro não pode ser futura.";
  const local = dateInSaoPaulo(occurredAt) ?? "";
  if (local < procedure.performedAt)
    return "O registro não pode ser anterior à realização do exame.";
  if (
    kind === "delivered" &&
    procedure.resultAvailableOn &&
    local < procedure.resultAvailableOn
  )
    return "A entrega não pode ser anterior à data em que o resultado ficou disponível.";
  return null;
}

export type StandaloneProcedureState =
  | "annulled"
  | "pending_result"
  | "awaiting_delivery"
  | "physical_copy_requested"
  | "delivered_registered"
  | "delivered_proven";

export const STANDALONE_STATES = [
  "annulled",
  "pending_result",
  "awaiting_delivery",
  "physical_copy_requested",
  "delivered_registered",
  "delivered_proven",
] as const satisfies readonly StandaloneProcedureState[];

export const STANDALONE_STATE_LABELS: Record<StandaloneProcedureState, string> = {
  annulled: "Registro anulado",
  pending_result: "Resultado pendente",
  awaiting_delivery: "Aguardando entrega do resultado",
  physical_copy_requested: "Via física pedida, ainda não entregue",
  delivered_registered: "Entrega registrada, sem recibo assinado anexado",
  delivered_proven: "Entrega comprovada por recibo assinado",
};

export type ResultReceiptEvent = {
  id: string;
  kind: "delivered" | "physical_copy_requested" | "voided";
  method: ResultReceiptMethodValue | null;
  occurredAt: string;
  evidenceKind: ResultReceiptEvidenceKindValue | null;
  voidsId: string | null;
};

export type StandaloneProcedureSummary = {
  state: StandaloneProcedureState;
  /** Há pedido de via física (não corrigido) sem via física entregue depois dele. */
  physicalCopyPending: boolean;
  /** Entrega registrada (não corrigida). */
  delivered: boolean;
  /** Motivo de a entrega não poder ser registrada agora; `null` = pode. */
  deliveryBlockedReason: string | null;
};

/**
 * Situação do avulso a partir da situação do resultado, da anulação e dos eventos (registros
 * corrigidos não contam). Precedência: anulado; resultado pendente; via física pedida e não
 * entregue; entrega comprovada; entrega registrada; aguardando entrega. Espelhada em SQL no
 * filtro da listagem (`repositories/standalone-procedures.ts`).
 */
export function summarizeStandaloneProcedure(
  procedure: { resultStatus: StandaloneResultStatusValue; annulled: boolean },
  events: readonly ResultReceiptEvent[],
): StandaloneProcedureSummary {
  const voided = new Set(events.filter((e) => e.kind === "voided").map((e) => e.voidsId));
  const effective = events.filter((e) => e.kind !== "voided" && !voided.has(e.id));
  const deliveries = effective.filter((e) => e.kind === "delivered");
  const lastRequest = effective
    .filter((e) => e.kind === "physical_copy_requested")
    .map((e) => e.occurredAt)
    .sort()
    .at(-1);
  const physicalCopyPending = lastRequest
    ? !deliveries.some(
        (e) =>
          e.method === "physical_copy" &&
          new Date(e.occurredAt).getTime() >= new Date(lastRequest).getTime(),
      )
    : false;
  const proven = deliveries.some((e) => e.evidenceKind === "signed_receipt");
  const state: StandaloneProcedureState = procedure.annulled
    ? "annulled"
    : procedure.resultStatus === "pending"
      ? "pending_result"
      : physicalCopyPending
        ? "physical_copy_requested"
        : proven
          ? "delivered_proven"
          : deliveries.length
            ? "delivered_registered"
            : "awaiting_delivery";
  const deliveryBlockedReason = procedure.annulled
    ? STANDALONE_ANNULLED_MESSAGE
    : procedure.resultStatus === "pending"
      ? RESULT_PENDING_DELIVERY_MESSAGE
      : null;
  return {
    state,
    physicalCopyPending: !procedure.annulled && physicalCopyPending,
    delivered: deliveries.length > 0,
    deliveryBlockedReason,
  };
}
