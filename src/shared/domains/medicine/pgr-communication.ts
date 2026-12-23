/**
 * Comunicação da Medicina ao PGR (NOB-110, F6b, lacuna 9). Regras puras.
 *
 * - NR-7 7.5.5: o médico do PCMSO que vê inconsistência no inventário de riscos reavalia com os
 *   responsáveis pelo PGR;
 * - NR-7 7.5.19.4: possível exposição excessiva (Quadro 1) é informada aos responsáveis pelo PGR;
 * - NR-7 7.5.19.5 d: doença do trabalho ou disfunção leva a organização a reavaliar o PGR.
 *
 * Padrão conservador do desenho 08 §10: a comunicação é ato do coordenador do PCMSO em vigor
 * (D9.1), fala de GRUPO (GES, função ou unidade; nunca trabalhador, D9.2), avisa grupo pequeno sem
 * bloquear (D9.3) e nunca é automática (D9.6). Texto livre com CPF é recusado (R6); nomes não são
 * barrados por regra (limitação declarada). Nada de diagnóstico, CID ou resultado individual.
 */
import { z } from "zod";

import { requiredUuid } from "@/shared/domains/pgr/form-fields";

export const COMMUNICATION_BASES = [
  "inventory_inconsistency",
  "excessive_exposure",
  "disease_reassessment",
  "other",
] as const;
export type CommunicationBasis = (typeof COMMUNICATION_BASES)[number];

export const COMMUNICATION_BASIS_LABELS: Record<CommunicationBasis, string> = {
  inventory_inconsistency: "Inconsistência no inventário de riscos (NR-7 7.5.5)",
  excessive_exposure: "Possível exposição excessiva (NR-7 7.5.19.4)",
  disease_reassessment: "Reavaliação do PGR por doença ou disfunção (NR-7 7.5.19.5 d)",
  other: "Outro motivo",
};

export const COMMUNICATION_SCOPE_KINDS = ["ges", "job_role", "work_unit"] as const;
export type CommunicationScopeKind = (typeof COMMUNICATION_SCOPE_KINDS)[number];
export const COMMUNICATION_SCOPE_LABELS: Record<CommunicationScopeKind, string> = {
  ges: "GES",
  job_role: "Função",
  work_unit: "Unidade",
};

export const COMMUNICATION_DESTINATIONS = ["internal_pgr", "external_pgr"] as const;
export type CommunicationDestination = (typeof COMMUNICATION_DESTINATIONS)[number];
export const COMMUNICATION_DESTINATION_LABELS: Record<CommunicationDestination, string> =
  {
    internal_pgr: "PGR no sistema",
    external_pgr: "PGR externo (envio registrado fora do sistema)",
  };

export const COMMUNICATION_EVENT_KINDS = [
  "acknowledged",
  "responded",
  "delivered_externally",
  "closed",
  "cancelled",
] as const;
export type CommunicationEventKind = (typeof COMMUNICATION_EVENT_KINDS)[number];
export const COMMUNICATION_EVENT_LABELS: Record<CommunicationEventKind, string> = {
  acknowledged: "Ciência da equipe do PGR",
  responded: "Resposta da equipe do PGR",
  delivered_externally: "Envio ao PGR externo registrado",
  closed: "Encerrada",
  cancelled: "Cancelada pelo autor",
};

export const COMMUNICATION_STATUSES = [
  "sent",
  "acknowledged",
  "responded",
  "delivered",
  "closed",
  "cancelled",
] as const;
export type CommunicationStatus = (typeof COMMUNICATION_STATUSES)[number];
export const COMMUNICATION_STATUS_LABELS: Record<CommunicationStatus, string> = {
  sent: "Enviada, sem ciência",
  acknowledged: "Ciência registrada",
  responded: "Respondida",
  delivered: "Enviada ao PGR externo",
  closed: "Encerrada",
  cancelled: "Cancelada",
};
/** Situações que ainda pedem ação da organização (pendência). */
export const OPEN_COMMUNICATION_STATUSES: readonly CommunicationStatus[] = [
  "sent",
  "acknowledged",
  "responded",
  "delivered",
];

export const SUBJECT_MIN = 5;
export const SUBJECT_MAX = 200;
export const DESCRIPTION_MIN = 20;
export const DESCRIPTION_MAX = 4000;
export const EVENT_NOTE_MIN = 10;
export const EVENT_NOTE_MAX = 2000;
/** D9.3: grupo com menos ativos do que isso pode identificar o trabalhador. */
export const SMALL_GROUP_THRESHOLD = 3;

/**
 * Padrão de CPF (com ou sem pontuação). Mesmo texto do CHECK do banco (`0117`): o banco é o
 * backstop, a aplicação dá a mensagem.
 */
export const CPF_PATTERN_SOURCE = String.raw`\d{3}\.?\d{3}\.?\d{3}-?\d{2}`;
const CPF_PATTERN = new RegExp(CPF_PATTERN_SOURCE);
export function containsCpf(text: string): boolean {
  return CPF_PATTERN.test(text);
}

const CPF_MESSAGE =
  "Não informe CPF: a comunicação ao PGR fala de grupo ou risco, nunca de um trabalhador.";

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

export const pgrCommunicationInputSchema = z
  .object({
    basis: z.enum(COMMUNICATION_BASES, { error: "Informe o fundamento da comunicação." }),
    scopeKind: z.enum(COMMUNICATION_SCOPE_KINDS, {
      error: "Informe o grupo: GES, função ou unidade (nunca um trabalhador).",
    }),
    scopeId: requiredUuid("Escolha o GES, a função ou a unidade."),
    subject: z
      .string({ error: "Escreva o assunto." })
      .trim()
      .min(SUBJECT_MIN, `Assunto: mínimo de ${SUBJECT_MIN} caracteres.`)
      .max(SUBJECT_MAX, `Assunto: máximo de ${SUBJECT_MAX} caracteres.`)
      .refine((v) => !containsCpf(v), CPF_MESSAGE),
    description: z
      .string({ error: "Escreva a descrição." })
      .trim()
      .min(DESCRIPTION_MIN, `Descrição: mínimo de ${DESCRIPTION_MIN} caracteres.`)
      .max(DESCRIPTION_MAX, `Descrição: máximo de ${DESCRIPTION_MAX} caracteres.`)
      .refine((v) => !containsCpf(v), CPF_MESSAGE),
    destination: z.enum(COMMUNICATION_DESTINATIONS, {
      error: "Informe se o PGR é do sistema ou externo.",
    }),
  })
  .strict();
export type PgrCommunicationValues = z.output<typeof pgrCommunicationInputSchema>;

export const pgrCommunicationEventSchema = z
  .object({
    kind: z.enum(COMMUNICATION_EVENT_KINDS, { error: "Evento inválido." }),
    note: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .min(EVENT_NOTE_MIN, `Nota: mínimo de ${EVENT_NOTE_MIN} caracteres.`)
        .max(EVENT_NOTE_MAX, `Nota: máximo de ${EVENT_NOTE_MAX} caracteres.`)
        .refine((v) => !containsCpf(v), CPF_MESSAGE)
        .optional(),
    ),
    actionPlanId: z.preprocess(
      emptyToUndefined,
      requiredUuid("Plano de ação inválido.").optional(),
    ),
    deliveredOn: z.preprocess(
      emptyToUndefined,
      isoDate("Data do envio inválida.").optional(),
    ),
  })
  .strict()
  .superRefine((v, ctx) => {
    if ((v.kind === "responded" || v.kind === "delivered_externally") && !v.note)
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message:
          v.kind === "responded"
            ? "Escreva a resposta da equipe do PGR."
            : "Informe o meio e o destinatário do envio.",
      });
    if (v.kind === "delivered_externally" && !v.deliveredOn)
      ctx.addIssue({
        code: "custom",
        path: ["deliveredOn"],
        message: "Informe a data do envio ao PGR externo.",
      });
    if (v.kind !== "delivered_externally" && v.deliveredOn)
      ctx.addIssue({
        code: "custom",
        path: ["deliveredOn"],
        message: "A data do envio é só do envio ao PGR externo.",
      });
    if (v.kind !== "responded" && v.actionPlanId)
      ctx.addIssue({
        code: "custom",
        path: ["actionPlanId"],
        message: "O plano de ação acompanha só a resposta.",
      });
  });
export type PgrCommunicationEventValues = z.output<typeof pgrCommunicationEventSchema>;

/**
 * Situação derivada na leitura (nunca persistida). Eventos terminais (`cancelled`, `closed`)
 * prevalecem; depois resposta, envio externo e ciência.
 */
export function deriveCommunicationStatus(
  events: readonly { kind: CommunicationEventKind | string }[],
): CommunicationStatus {
  const has = (k: CommunicationEventKind) => events.some((e) => e.kind === k);
  if (has("cancelled")) return "cancelled";
  if (has("closed")) return "closed";
  if (has("responded")) return "responded";
  if (has("delivered_externally")) return "delivered";
  if (has("acknowledged")) return "acknowledged";
  return "sent";
}

/**
 * Próximos eventos possíveis pela situação e pelo destino (mesma tabela do gatilho de guarda do
 * banco). Quem pode registrar cada um é regra de papel (RLS + núcleo), não daqui.
 * - PGR no sistema: ciência (uma vez), resposta (com ou sem ciência antes), encerramento depois
 *   da ciência ou da resposta;
 * - PGR externo: envio registrado (uma vez), encerramento depois do envio;
 * - cancelamento pelo autor só antes de qualquer ciência, resposta ou envio.
 */
export function allowedCommunicationEvents(
  status: CommunicationStatus,
  destination: CommunicationDestination,
): CommunicationEventKind[] {
  if (status === "closed" || status === "cancelled") return [];
  if (destination === "internal_pgr") {
    if (status === "sent") return ["acknowledged", "responded", "cancelled"];
    if (status === "acknowledged") return ["responded", "closed"];
    if (status === "responded") return ["responded", "closed"];
    return [];
  }
  if (status === "sent") return ["delivered_externally", "cancelled"];
  if (status === "delivered") return ["closed"];
  return [];
}

/** D9.3: aviso (não bloqueio) para grupo com poucos ativos. */
export function smallGroupWarning(activeCount: number): string | null {
  if (activeCount >= SMALL_GROUP_THRESHOLD) return null;
  return `O grupo tem ${activeCount} trabalhador(es) ativo(s), menos de ${SMALL_GROUP_THRESHOLD}: a comunicação pode identificar o trabalhador. Escreva sobre o risco e o grupo, sem detalhe individual.`;
}

/** Visão segura da comunicação (o que a equipe do PGR e a da Medicina veem). Sem trabalhador. */
export type PgrCommunicationView = {
  id: string;
  companyId: string;
  basis: CommunicationBasis;
  basisLabel: string;
  scopeKind: CommunicationScopeKind;
  scopeId: string | null;
  scopeLabel: string;
  subject: string;
  description: string;
  destination: CommunicationDestination;
  authorName: string | null;
  createdAt: string;
  status: CommunicationStatus;
  statusLabel: string;
  smallGroupWarning: string | null;
  events: {
    id: string;
    kind: CommunicationEventKind;
    label: string;
    note: string | null;
    actionPlanId: string | null;
    deliveredOn: string | null;
    recordedAt: string;
  }[];
};
