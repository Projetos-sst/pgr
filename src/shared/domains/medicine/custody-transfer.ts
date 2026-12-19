/**
 * Transferência formal de prontuários (NOB-110, F6b, lacuna 3; NR-7 7.6.1.2): substituído o médico
 * responsável pelo PCMSO, os prontuários são formalmente transferidos ao sucessor. Regras puras.
 *
 * Padrão conservador do desenho 08 §4: o termo nasce na mesma transação da troca do coordenador
 * (R9); nada é copiado nem movido (o acesso já segue o coordenador em vigor); o inventário conta só
 * o que o owner vê sem abrir conteúdo clínico (trabalhadores e exames da empresa); o aceite é do
 * sucessor pela conta vinculada; sem sucessor, a organização declara a guarda (D3.1); sem prazo que
 * bloqueie (D3.3); a lista nominal é do owner e dos médicos anterior e sucessor (D3.4); acervo
 * físico como texto (D3.5). Troca de empresa do trabalhador não transfere (D3.2, MED-07).
 */
import { z } from "zod";

import { requiredUuid } from "@/shared/domains/pgr/form-fields";

import { containsCpf } from "./pgr-communication";

/** Eventos que a conta registra pela tela ou pelo REST. */
export const CUSTODY_EVENT_KINDS = [
  "accepted",
  "accepted_with_reservations",
  "not_received",
  "custody_by_organization",
  "cancelled",
] as const;
export type CustodyEventKind = (typeof CUSTODY_EVENT_KINDS)[number];
/**
 * Todos os eventos gravados: os acima e `successor_designated`, que o sistema registra quando o
 * owner designa o novo coordenador depois de encerrar o anterior (o termo nasceu sem sucessor).
 */
export type StoredCustodyEventKind = CustodyEventKind | "successor_designated";
export const CUSTODY_EVENT_LABELS: Record<StoredCustodyEventKind, string> = {
  successor_designated: "Sucessor designado",
  accepted: "Recebimento aceito pelo sucessor",
  accepted_with_reservations: "Aceito com ressalvas",
  not_received: "Não recebido ou insuficiente",
  custody_by_organization: "Guarda pela organização",
  cancelled: "Termo cancelado",
};

export const CUSTODY_STATUSES = [
  "pending_acceptance",
  "pending_custody",
  ...CUSTODY_EVENT_KINDS,
] as const;
export type CustodyStatus = (typeof CUSTODY_STATUSES)[number];
export const CUSTODY_STATUS_LABELS: Record<CustodyStatus, string> = {
  pending_acceptance: "Aguardando o aceite do sucessor",
  pending_custody: "Sem sucessor: aguardando a declaração de guarda",
  accepted: "Aceito pelo sucessor",
  accepted_with_reservations: "Aceito com ressalvas",
  not_received: "Não recebido ou insuficiente",
  custody_by_organization: "Guarda pela organização",
  cancelled: "Cancelado",
};

/** Eventos do sucessor (conta clínica ligada ao médico da nova designação). */
export const SUCCESSOR_EVENTS: readonly CustodyEventKind[] = [
  "accepted",
  "accepted_with_reservations",
  "not_received",
];
/** Eventos do owner. */
export const OWNER_EVENTS: readonly CustodyEventKind[] = [
  "custody_by_organization",
  "cancelled",
];

/** O termo tem sucessor: o da designação ligada na abertura ou o ligado depois por evento. */
export function hasCustodySuccessor(
  toAssignmentId: string | null,
  events: readonly { kind: StoredCustodyEventKind }[],
): boolean {
  return toAssignmentId !== null || events.some((e) => e.kind === "successor_designated");
}

export function deriveCustodyStatus(
  hasSuccessor: boolean,
  events: readonly { kind: StoredCustodyEventKind }[],
): CustodyStatus {
  const last = events.at(-1);
  if (last && last.kind !== "successor_designated") return last.kind;
  return hasSuccessor ? "pending_acceptance" : "pending_custody";
}

/**
 * O sucessor pode ser ligado ao termo sem sucessor: automaticamente na designação quando o termo
 * não tem evento; pelo termo manual também depois da guarda pela organização (o gatilho do banco
 * aplica a mesma regra).
 */
export function canLinkSuccessor(
  hasSuccessor: boolean,
  events: readonly { kind: StoredCustodyEventKind }[],
  mode: "automatic" | "manual",
): boolean {
  if (hasSuccessor) return false;
  const last = events.at(-1)?.kind;
  if (last === undefined) return true;
  return mode === "manual" && last === "custody_by_organization";
}

/** Transições possíveis (o gatilho do banco aplica a mesma tabela). */
export function allowedCustodyEvents(
  status: CustodyStatus,
  hasSuccessor: boolean,
): CustodyEventKind[] {
  if (hasSuccessor) {
    if (status === "pending_acceptance")
      return ["accepted", "accepted_with_reservations", "not_received", "cancelled"];
    if (status === "not_received")
      return ["accepted", "accepted_with_reservations", "cancelled"];
    return [];
  }
  return status === "pending_custody" ? ["custody_by_organization", "cancelled"] : [];
}

const optionalText = (field: string, max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z
      .string()
      .trim()
      .max(max, `${field} com no máximo ${max} caracteres.`)
      .refine((v) => !containsCpf(v), `${field} não pode conter CPF.`)
      .optional(),
  );

export const CUSTODY_NOTE_MIN = 10;
export const CUSTODY_NOTE_MAX = 2000;

export const custodyEventSchema = z
  .object({
    kind: z.enum(CUSTODY_EVENT_KINDS, { error: "Evento inválido." }),
    note: optionalText("A nota", CUSTODY_NOTE_MAX),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === "accepted") return;
    if (!value.note || value.note.length < CUSTODY_NOTE_MIN)
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: `Descreva com pelo menos ${CUSTODY_NOTE_MIN} caracteres (ressalva, falta, local e responsável pela guarda ou motivo).`,
      });
  });
export type CustodyEventValues = z.output<typeof custodyEventSchema>;

/** Termo manual para designação encerrada antes da F6b (sem termo). Só o owner. */
export const openCustodyTransferSchema = z
  .object({
    fromAssignmentId: requiredUuid("Designação inválida."),
    physicalArchiveNote: optionalText("O acervo físico", 1000),
    custodianNote: optionalText("O guardião", 1000),
  })
  .strict();
export type OpenCustodyTransferValues = z.output<typeof openCustodyTransferSchema>;

/**
 * Dica dos campos livres do termo (acervo físico e guarda): o texto vai para o termo e o PDF, que
 * não trazem dado clínico. Só orienta; a regra continua sendo a recusa do CPF.
 */
export const CUSTODY_TERM_NOTE_HINT =
  "Acervo físico e guarda vão para o termo e o PDF: descreva local e responsável; não cite trabalhador nem dado clínico.";

/** Campos do termo aceitos na troca e no encerramento do coordenador (opcionais). */
export const custodyTermFields = {
  physicalArchiveNote: optionalText("O acervo físico", 1000),
  custodianNote: optionalText("O guardião", 1000),
};

export type InventoryRow = { employeeId: string; examCount: number };

export function inventoryCounts(rows: readonly InventoryRow[]) {
  return {
    employees: rows.length,
    exams: rows.reduce((sum, r) => sum + r.examCount, 0),
  };
}

/** Texto canônico do inventário (ordenado por trabalhador) para o SHA-256 do termo. */
export function inventoryDigestSource(rows: readonly InventoryRow[]): string {
  return [...rows]
    .sort((a, b) =>
      a.employeeId < b.employeeId ? -1 : a.employeeId > b.employeeId ? 1 : 0,
    )
    .map((r) => `${r.employeeId}:${r.examCount}`)
    .join("\n");
}

export type CustodyTransferView = {
  id: string;
  companyId: string;
  fromMedicoName: string;
  toMedicoName: string | null;
  transferOn: string;
  counts: { employees: number; exams: number };
  inventorySha256: string;
  physicalArchiveNote: string | null;
  custodianNote: string | null;
  openedAt: string;
  status: CustodyStatus;
  statusLabel: string;
  events: {
    kind: StoredCustodyEventKind;
    label: string;
    note: string | null;
    recordedAt: string;
  }[];
  /** Lista nominal: só owner e os médicos anterior e sucessor (D3.4); `null` para os demais. */
  items: { employeeId: string; employeeName: string; examCount: number }[] | null;
  /** Eventos que a conta pode registrar agora (a tela só mostra estes). */
  availableEvents: CustodyEventKind[];
};
