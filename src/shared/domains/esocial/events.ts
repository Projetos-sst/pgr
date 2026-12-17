import { z } from "zod";

import type {
  EsocialEvent,
  EsocialEventStatus,
  EsocialEventType,
} from "@/shared/db/schema";

import {
  ESOCIAL_LEGACY_RECORD_LABEL,
  ESOCIAL_SIMULATION_LABEL,
  ESOCIAL_SIMULATION_PROTOCOL_PREFIX,
  type EsocialTransmissionStatus,
} from "./transmission";

export const EVENT_TYPES: EsocialEventType[] = [
  "S-2190",
  "S-2200",
  "S-2210",
  "S-2220",
  "S-2221",
  "S-2240",
  "S-2300",
];

export const EVENT_TYPE_LABELS: Record<EsocialEventType, string> = {
  "S-2190": "S-2190 · Registro Preliminar de Admissão",
  "S-2200": "S-2200 · Admissão / Cadastramento Inicial",
  "S-2210": "S-2210 · Comunicação de Acidente (CAT)",
  "S-2220": "S-2220 · Monitoramento da Saúde (ASO)",
  "S-2221": "S-2221 · Exame Toxicológico",
  "S-2240": "S-2240 · Condições Ambientais (Agentes Nocivos)",
  "S-2300": "S-2300 · Trabalhador Sem Vínculo",
};

export function eventTypeLabel(value: string): string {
  return EVENT_TYPE_LABELS[value as EsocialEventType] ?? value;
}

export const EVENT_STATUS_LABELS: Record<EsocialEventStatus, string> = {
  draft: "Rascunho",
  pending: "Pendente",
  // Revisão F12R: não há transmissão ao eSocial; os status pós-envio nunca dizem "Enviado"/
  // "Aceito". Estes rótulos servem ao filtro (sem protocolo); a linha usa `esocialEventStatusView`.
  sent: "Em lote (não transmitido)",
  accepted: "Retorno registrado (não transmitido)",
  rejected: "Marcado como rejeitado (não transmitido)",
  error: "Marcado com erro (não transmitido)",
};

export function eventStatusLabel(value: string): string {
  return EVENT_STATUS_LABELS[value as EsocialEventStatus] ?? value;
}

// ── Rótulo honesto do status (revisão F12R, P1) ─────────────────────────────
// Não existe transmissão real ao eSocial: nenhum evento foi enviado, aceito, rejeitado ou
// devolvido com erro pelo governo. Os status pós-envio só podem vir da simulação local (lote
// `SIMULADO-…`) ou do fluxo falso antigo (lote `PROT-…`, sem prefixo). O banco guarda o status
// como está (sem migration); a leitura é que rotula. Fonte ÚNICA para tela, painel, detalhe,
// relatório PDF e comentários do XML.

/** Status que, na leitura antiga, afirmariam um envio ou um retorno do governo. */
const POST_TRANSMISSION_STATUSES = new Set<string>([
  "sent",
  "accepted",
  "rejected",
  "error",
]);

export type EsocialStatusOrigin = "local" | "simulation" | "legacy";
export type EsocialStatusTone = "neutral" | "amber";

export type EsocialEventStatusView = {
  label: string;
  /** Nunca verde: nada foi aceito pelo governo. */
  tone: EsocialStatusTone;
  origin: EsocialStatusOrigin;
};

export function isSimulationProtocol(protocolNumber: string | null | undefined): boolean {
  return Boolean(protocolNumber?.startsWith(ESOCIAL_SIMULATION_PROTOCOL_PREFIX));
}

export function esocialEventStatusView(input: {
  status: string;
  protocolNumber?: string | null;
}): EsocialEventStatusView {
  if (!POST_TRANSMISSION_STATUSES.has(input.status))
    return {
      label: eventStatusLabel(input.status),
      tone: input.status === "pending" ? "amber" : "neutral",
      origin: "local",
    };
  if (isSimulationProtocol(input.protocolNumber))
    return { label: ESOCIAL_SIMULATION_LABEL, tone: "amber", origin: "simulation" };
  return { label: ESOCIAL_LEGACY_RECORD_LABEL, tone: "neutral", origin: "legacy" };
}

/**
 * Texto do bloco "Registro do sistema" do detalhe. No registro antigo o texto gravado afirmava
 * um aceite do governo que não houve: não é repetido. Na simulação o texto já vem rotulado.
 */
export function esocialSystemRecordText(input: {
  status: string;
  protocolNumber?: string | null;
  governmentResponse: string | null;
}): string | null {
  const view = esocialEventStatusView(input);
  if (view.origin === "legacy") return `${ESOCIAL_LEGACY_RECORD_LABEL} ao eSocial.`;
  return input.governmentResponse;
}

/**
 * KPI "Conformidade" do painel. Sem transmissão contratada não há retorno do governo: o
 * percentual seria calculado sobre registros fictícios (fluxo antigo ou simulação). Mostra "—".
 */
export function esocialConformityView(transmission: EsocialTransmissionStatus): {
  value: string;
  hint: string;
} {
  return transmission === "simulation"
    ? { value: "—", hint: "Simulação local: sem retorno do eSocial" }
    : { value: "—", hint: "Sem retorno do eSocial: transmissão não contratada" };
}

/**
 * Descrição curta do evento (coluna "Descrição" do redesign) — separada do
 * código (`S-22xx`) que vai na coluna "Evento". Fonte ÚNICA do texto: a UI e o
 * painel consomem daqui, nunca redeclaram.
 */
export const EVENT_TYPE_DESCRIPTIONS: Record<EsocialEventType, string> = {
  "S-2190": "Registro Preliminar de Admissão",
  "S-2200": "Admissão / Cadastramento Inicial",
  "S-2210": "CAT — Comunicação de Acidente de Trabalho",
  "S-2220": "Monitoramento da Saúde do Trabalhador",
  "S-2221": "Exame Toxicológico do Motorista",
  "S-2240": "Condições Ambientais do Trabalho",
  "S-2300": "Trabalhador Sem Vínculo — Início",
};

export function eventTypeDescription(value: string): string {
  return EVENT_TYPE_DESCRIPTIONS[value as EsocialEventType] ?? value;
}

/**
 * A que entidade o `reference_id` (polimórfico, sem FK) aponta em cada tipo.
 * S-2240 referencia um RISCO (agente nocivo), não um funcionário — por isso a
 * coluna "Funcionário" fica vazia nesse tipo em vez de inventar um nome.
 */
export type EsocialReferenceKind = "employee" | "risk" | "none";

const REFERENCE_KIND: Record<EsocialEventType, EsocialReferenceKind> = {
  "S-2190": "employee",
  "S-2200": "employee",
  "S-2210": "employee",
  "S-2220": "employee",
  "S-2221": "employee",
  "S-2240": "risk",
  "S-2300": "employee",
};

export function esocialReferenceKind(eventType: string): EsocialReferenceKind {
  return REFERENCE_KIND[eventType as EsocialEventType] ?? "none";
}

// ── Painel (#218) — buckets de KPI e conformidade ───────────────────────────
// Partição COMPLETA dos 6 status (nenhum evento fica de fora nem é contado 2x).
export type EventStatusBucket = "pending" | "transmitted" | "failed";

export function eventStatusBucket(status: string): EventStatusBucket {
  if (status === "draft" || status === "pending") return "pending";
  if (status === "sent" || status === "accepted") return "transmitted";
  return "failed"; // rejected | error
}

export type EsocialDashboardCounts = {
  transmitted: number;
  pending: number;
  failed: number;
  total: number;
  /** Sempre `null` hoje (revisão F12R): sem transmissão contratada não há veredito do governo. */
  conformityPercent: number | null;
};

/**
 * Conformidade = aceitos ÷ eventos COM VEREDITO (aceito + rejeitado + erro).
 * Eventos ainda em trânsito (`sent`) e não enviados (`draft`/`pending`) não
 * entram no denominador — não seria honesto penalizar o que o governo ainda não
 * respondeu. Sem veredito → `null` (a UI mostra "—", nunca 0% ou 100% falso).
 */
export function computeConformityPercent(counts: {
  accepted: number;
  rejected: number;
  error: number;
}): number | null {
  const decided = counts.accepted + counts.rejected + counts.error;
  if (decided <= 0) return null;
  return Math.round((counts.accepted / decided) * 100);
}

export const eventTypeSchema = z.enum([
  "S-2190",
  "S-2200",
  "S-2210",
  "S-2220",
  "S-2221",
  "S-2240",
  "S-2300",
]);

// Filtros da listagem (Data Inicial/Final/Status).
export const listFiltersSchema = z.object({
  status: z
    .enum(["draft", "pending", "sent", "accepted", "rejected", "error"])
    .optional(),
  eventType: eventTypeSchema.optional(),
  dateFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  dateTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type ListFilters = z.infer<typeof listFiltersSchema>;

// Transições de status permitidas (não volta de accepted/rejected para draft).
const EVENT_STATUS_TRANSITIONS: Record<EsocialEventStatus, EsocialEventStatus[]> = {
  draft: ["pending"],
  pending: ["sent"],
  sent: ["accepted", "rejected", "error"],
  accepted: [],
  rejected: ["pending"],
  error: ["pending"],
};

export function canTransitionEventStatus(
  from: EsocialEventStatus,
  to: EsocialEventStatus,
): boolean {
  if (from === to) return true;
  return EVENT_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

// Só eventos `pending` podem ser enviados em lote.
export function canSendEvent(status: EsocialEventStatus): boolean {
  return status === "pending";
}

export type EventListItem = {
  id: string;
  eventType: string;
  eventTypeLabel: string;
  /** Coluna "Descrição" — derivada do tipo. */
  description: string;
  status: string;
  /** Rótulo honesto (`esocialEventStatusView`): nunca "Enviado"/"Aceito" sem transmissão. */
  statusLabel: string;
  statusTone: EsocialStatusTone;
  referenceId: string | null;
  /** Coluna "Funcionário" — `null` quando o tipo não referencia funcionário
   *  (ex.: S-2240 aponta para risco) ou o registro não existe mais. */
  employeeName: string | null;
  batchId: string | null;
  /** Coluna "Data Envio" — do lote (`esocial_batches.sent_at`); `null` sem lote. */
  sentAt: string | null;
  /** Coluna "Protocolo" — do lote; `null` enquanto não transmitido. */
  protocolNumber: string | null;
  createdAt: string;
};

/** Linha do feed "eventos recentes" do painel (#218). */
export type EsocialRecentEvent = {
  id: string;
  eventType: string;
  description: string;
  status: string;
  statusLabel: string;
  statusTone: EsocialStatusTone;
  employeeName: string | null;
  createdAt: string;
};

/** Contagem por tipo do bloco "Eventos por Tipo" (#218). */
export type EsocialTypeCount = {
  eventType: string;
  description: string;
  count: number;
};

export type EsocialDashboard = EsocialDashboardCounts & {
  byType: EsocialTypeCount[];
  recent: EsocialRecentEvent[];
};

function toIso(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

export function toEventListItem(row: {
  id: string;
  eventType: string;
  status: string;
  referenceId: string | null;
  batchId: string | null;
  createdAt: Date | string;
  /** Vem do LEFT JOIN em `employees` (só faz sentido nos tipos de funcionário). */
  employeeName?: string | null;
  /** Vêm do LEFT JOIN em `esocial_batches` (many-to-one → sem duplicar linha). */
  sentAt?: Date | string | null;
  protocolNumber?: string | null;
}): EventListItem {
  // Só expõe funcionário quando o tipo de evento de fato referencia um: em
  // S-2240 o `reference_id` é um risco — a coluna fica vazia, sem inventar dado.
  const employeeName =
    esocialReferenceKind(row.eventType) === "employee"
      ? (row.employeeName ?? null)
      : null;
  const status = esocialEventStatusView(row);
  return {
    id: row.id,
    eventType: row.eventType,
    eventTypeLabel: eventTypeLabel(row.eventType),
    description: eventTypeDescription(row.eventType),
    status: row.status,
    statusLabel: status.label,
    statusTone: status.tone,
    referenceId: row.referenceId,
    employeeName,
    batchId: row.batchId,
    sentAt: toIso(row.sentAt),
    protocolNumber: row.protocolNumber ?? null,
    createdAt:
      row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}

export type EsocialEventDetail = EsocialEvent;
