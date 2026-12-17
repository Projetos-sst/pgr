import type { EpiSignatureStatus } from "@/shared/domains/pgr/validation";
import type { SignatureStatusView } from "@/shared/domains/signatures/types";
import {
  TRAIL_WAITING_LABELS,
  type TrailActor,
} from "@/shared/domains/platform/success-trail";

import type { DocumentValidityStatus } from "./validity";

/**
 * Ciclo de vida do documento (F8 · P6, §7 do desenho) — vocabulário único de estado e os
 * mapeadores por entidade (§7.3). Só apresentação: o estado vem sempre de fatos que já existem
 * (status persistido, estado derivado de assinatura, `published_at`…); nada aqui cria coluna,
 * regra de negócio ou estado novo. Dado ausente nunca vira "Disponível" nem "Válido".
 *
 * É o único lugar com os rótulos de estado: o teste-guarda procura esses rótulos escritos à mão
 * em `src/app/**` e falha se achar.
 */

// ---------------------------------------------------------------------------------------
// Vocabulário (§7.2)
// ---------------------------------------------------------------------------------------

export const DOCUMENT_STATES = [
  "draft",
  "preview",
  "checking",
  "awaiting_approval",
  "awaiting_signature",
  "signed",
  "available",
  "delivered",
  "superseded",
  "history",
] as const;
export type DocumentState = (typeof DOCUMENT_STATES)[number];

/** Os 6 tons do `StatusBadge` único. */
export type DocumentTone = "neutral" | "blue" | "amber" | "indigo" | "green" | "red";

export type StatePresentation = { label: string; tone: DocumentTone; meaning: string };

export const DOCUMENT_STATE_PRESENTATION: Record<DocumentState, StatePresentation> = {
  draft: {
    label: "Rascunho",
    tone: "neutral",
    meaning: "Em edição; não vale como documento.",
  },
  preview: {
    label: "Prévia",
    tone: "blue",
    meaning: "Gerada para conferir; sem valor de emissão.",
  },
  checking: {
    label: "Em conferência",
    tone: "amber",
    meaning: "Há pendências a corrigir antes de emitir.",
  },
  awaiting_approval: {
    label: "Aguardando aprovação",
    tone: "amber",
    meaning: "Depende da decisão de outra pessoa.",
  },
  awaiting_signature: {
    label: "Aguardando assinatura",
    tone: "amber",
    meaning: "Pronto; falta a assinatura.",
  },
  signed: {
    label: "Assinado",
    tone: "indigo",
    meaning: "Assinatura registrada; ainda não está disponível.",
  },
  available: { label: "Disponível", tone: "green", meaning: "Versão oficial em vigor." },
  delivered: {
    label: "Entregue",
    tone: "green",
    meaning: "A entrega ao destinatário foi registrada.",
  },
  superseded: {
    label: "Substituído",
    tone: "neutral",
    meaning: "Uma versão mais nova está disponível.",
  },
  history: {
    label: "Histórico",
    tone: "neutral",
    meaning: "Fora de uso.",
  },
};

/** Motivo do "Histórico · {motivo}". Anulado é o único em vermelho. */
export const HISTORY_REASONS = ["archived", "cancelled", "expired", "voided"] as const;
export type HistoryReason = (typeof HISTORY_REASONS)[number];

export const HISTORY_REASON_LABELS: Record<HistoryReason, string> = {
  archived: "arquivado",
  cancelled: "cancelado",
  expired: "expirado",
  voided: "anulado",
};

/**
 * O que o badge mostra quando não há estado a mostrar. Não são estados do documento: `none` =
 * ainda não existe documento; `unverified` = a leitura falhou ou o valor é desconhecido. Nenhum
 * dos dois vira outro estado (uma falha nunca parece "nenhum documento", nem "Disponível").
 */
export const DOCUMENT_ABSENCE_PRESENTATION = {
  none: { label: "Nenhum documento", tone: "neutral", meaning: "Ainda não foi criado." },
  unverified: {
    label: "Não verificado",
    tone: "red",
    meaning: "Não foi possível ler o estado agora.",
  },
} as const satisfies Record<string, StatePresentation>;

export type DocumentBadgeState =
  | DocumentState
  | keyof typeof DOCUMENT_ABSENCE_PRESENTATION;

/** Estado do documento com quem age nele, o motivo do histórico e o texto da situação. */
export type DocumentLifecycle = {
  state: DocumentBadgeState;
  /** Quem age agora ("Aguardando aprovação · médico coordenador"). Rótulos de `TrailActor`. */
  actor?: TrailActor | null;
  /** Só em `history`: por que saiu de uso. */
  reason?: HistoryReason | null;
  /** Texto da situação; substitui o significado padrão (ex.: o mesmo texto da etapa da trilha). */
  detail?: string | null;
};

/** "Aguardando o revisor designado" → "revisor designado": o ator nos rótulos da Trilha. */
export function documentActorName(actor: TrailActor): string {
  return TRAIL_WAITING_LABELS[actor].replace(/^Aguardando (?:o|a) /, "");
}

function presentationOf(state: DocumentBadgeState): StatePresentation {
  return state === "none" || state === "unverified"
    ? DOCUMENT_ABSENCE_PRESENTATION[state]
    : DOCUMENT_STATE_PRESENTATION[state];
}

/** Rótulo visível, tom e significado de um estado ("{estado} · {ator|motivo}"). */
export function describeDocumentState(doc: DocumentLifecycle): StatePresentation {
  const base = presentationOf(doc.state);
  const reason = doc.state === "history" && doc.reason ? doc.reason : null;
  const suffix = doc.actor
    ? documentActorName(doc.actor)
    : reason
      ? HISTORY_REASON_LABELS[reason]
      : null;
  return {
    label: suffix ? `${base.label} · ${suffix}` : base.label,
    tone: reason === "voided" ? "red" : base.tone,
    meaning: doc.detail ?? base.meaning,
  };
}

/**
 * Estado estruturado exposto na REST como `lifecycleState` (§16, decisão aprovada): acrescentado
 * **ao lado** dos rótulos legados (`signatureLabel`/`statusLabel`), que continuam no contrato.
 * `state` é o vocabulário de `DOCUMENT_STATES` (ou `unverified`); `reason` só existe em
 * `history`; `label` é o mesmo texto que a tela mostra. Sem `detail` nem ator: o contrato da API
 * não depende de texto livre.
 */
export type LifecycleStateDto = {
  state: DocumentBadgeState;
  reason: HistoryReason | null;
  label: string;
};

export function toLifecycleState(doc: DocumentLifecycle): LifecycleStateDto {
  return {
    state: doc.state,
    reason: doc.state === "history" ? (doc.reason ?? null) : null,
    label: describeDocumentState({ state: doc.state, reason: doc.reason }).label,
  };
}

/** `aria-label` completo: "Estado do documento: Prévia. Gerada para conferir; sem valor de emissão." */
export function documentStateAriaLabel(
  doc: DocumentLifecycle,
  subject = "documento",
): string {
  const { label, meaning } = describeDocumentState(doc);
  return `Estado do ${subject}: ${label}. ${meaning}`;
}

/** Rótulo curto do estado (sem ator nem motivo), para filtros e subtítulos. */
export function documentStateLabel(state: DocumentBadgeState): string {
  return presentationOf(state).label;
}

// ---------------------------------------------------------------------------------------
// Validade por data — outro eixo, outro componente (`ValidityBadge`, D-5)
// ---------------------------------------------------------------------------------------

export const VALIDITY_PRESENTATION: Record<DocumentValidityStatus, StatePresentation> = {
  ok: { label: "Válido", tone: "green", meaning: "Dentro da validade." },
  due_soon: {
    label: "A vencer",
    tone: "amber",
    meaning: "Vence em breve; programe a renovação.",
  },
  expired: { label: "Vencido", tone: "red", meaning: "A data de validade já passou." },
  no_expiry: {
    label: "Sem validade",
    tone: "neutral",
    meaning: "Não há data de validade registrada.",
  },
};

export function validityAriaLabel(status: DocumentValidityStatus): string {
  const { label, meaning } = VALIDITY_PRESENTATION[status];
  return `Validade: ${label}. ${meaning}`;
}

// ---------------------------------------------------------------------------------------
// Mapeamento por entidade (§7.3) — fora da Medicina (os mapeadores da Medicina são da M3)
// ---------------------------------------------------------------------------------------

/** Estado do pedido de assinatura do PGR/OS (derivado de `signature_requests`). */
type SignatureRequestState = "none" | SignatureStatusView;

/**
 * PGR pelo estado da assinatura (painel e cabeçalho do editor): publicado → Disponível; assinado
 * sem publicação → Assinado (D-1); pedido aberto → Aguardando assinatura. Sem pedido em aberto
 * (nenhum, expirado ou cancelado) → `null`: só com os fatos da aprovação dá para decidir entre
 * Rascunho, Aguardando aprovação e Em conferência — no hub, `pgrDocumentState` (regra de
 * `pgrApprovalStep`); no editor do PGR, `pgrEmissionView` (a mesma regra, mais a conferência de
 * preenchimento, que o hub não tem). Nunca "Rascunho" por falta de dado (revisão P2-3).
 */
export function pgrSignatureLifecycle(
  signature: SignatureRequestState,
  isPublished: boolean,
): DocumentLifecycle | null {
  if (signature === "signed") return { state: isPublished ? "available" : "signed" };
  if (signature === "pending") return { state: "awaiting_signature" };
  return null;
}

/** Aviso visível do painel do PGR quando o último pedido expirou ou foi cancelado. */
export function pgrSignatureNotice(signature: SignatureRequestState): string | null {
  if (signature === "expired")
    return "O último pedido de assinatura expirou; gere outro para assinar.";
  if (signature === "cancelled")
    return "O último pedido de assinatura foi cancelado; gere outro para assinar.";
  return null;
}

/**
 * Emissão final do PGR: substituída por emissão posterior → Substituído; cancelada →
 * Histórico · cancelado. A emissão atual não tem estado próprio no §7.3 (o "Disponível" do PGR
 * é o `published_at`): `null`, e a tela mostra só que é a emissão atual.
 */
export function pgrFinalIssueLifecycle(
  status: "current" | "superseded" | "cancelled",
): DocumentLifecycle | null {
  if (status === "superseded")
    return { state: "superseded", detail: "Substituída por uma emissão posterior." };
  if (status === "cancelled") return { state: "history", reason: "cancelled" };
  return null;
}

/** Revisão do PGR arquivada → Histórico · arquivado. Revisão ativa não é estado de documento. */
export function pgrRevisionLifecycle(archivedAt: unknown): DocumentLifecycle | null {
  return archivedAt ? { state: "history", reason: "archived" } : null;
}

/**
 * Ordem de serviço (§7.3): sem pedido → Rascunho; pedido aberto → Aguardando assinatura;
 * assinada → Disponível (na OS a assinatura é o que a torna a versão oficial: `available =
 * signed`); pedido expirado ou cancelado → Rascunho com o motivo, porque a OS ainda pode gerar
 * outro link (não está fora de uso; revisão P2-1 — mesmo critério do PGR).
 */
export function serviceOrderLifecycle(
  signature: SignatureRequestState,
): DocumentLifecycle {
  switch (signature) {
    case "none":
      return { state: "draft", detail: "Ainda não há pedido de assinatura." };
    case "pending":
      return { state: "awaiting_signature" };
    case "signed":
      return {
        state: "available",
        detail: "Assinatura registrada; versão oficial em vigor.",
      };
    case "expired":
      return {
        state: "draft",
        detail: "O link de assinatura expirou; gere outro para assinar.",
      };
    case "cancelled":
      return {
        state: "draft",
        detail: "O pedido de assinatura foi cancelado; gere outro para assinar.",
      };
    default:
      return { state: "unverified" };
  }
}

const EPI_SIGNATURE_METHOD: Record<Exclude<EpiSignatureStatus, "pending">, string> = {
  signed_qr: "QR Code",
  signed_link: "link",
  signed_manual: "registro manual",
};

/**
 * Entrega de EPI (§7.3): assinatura pendente → Aguardando assinatura; assinada (por QR, link ou
 * registro manual) → Entregue (`delivered = signed`). Valor desconhecido → Não verificado.
 */
export function epiDeliveryLifecycle(status: EpiSignatureStatus): DocumentLifecycle {
  if (status === "pending")
    return {
      state: "awaiting_signature",
      detail: "Entrega registrada; falta a assinatura do trabalhador.",
    };
  const method = EPI_SIGNATURE_METHOD[status];
  return method
    ? { state: "delivered", detail: `Assinatura registrada por ${method}.` }
    : { state: "unverified" };
}

/**
 * Pedido de assinatura da infra genérica (assinaturas, inspeção de segurança): aberto →
 * Aguardando assinatura; assinado → Assinado; expirado ou cancelado → Histórico · {motivo}.
 */
export function signatureRequestLifecycle(
  status: SignatureStatusView,
): DocumentLifecycle {
  switch (status) {
    case "pending":
      return { state: "awaiting_signature" };
    case "signed":
      return { state: "signed", detail: "Assinatura registrada." };
    case "expired":
      return {
        state: "history",
        reason: "expired",
        detail: "O link de assinatura expirou.",
      };
    case "cancelled":
      return { state: "history", reason: "cancelled", detail: "O pedido foi cancelado." };
    default:
      return { state: "unverified" };
  }
}

/**
 * GED (§7.3): gerando → Rascunho; pronto e versão atual do grupo → Disponível; pronta e anterior
 * → Substituído. `status` é obrigatório (revisão P2-4): sem ele, uma versão em geração viraria
 * "Disponível". Valor desconhecido → Não verificado. Qual é a versão atual continua decidido no
 * repositório (`isCurrent`).
 */
export function gedDocumentLifecycle(doc: {
  status: "generating" | "ready";
  isCurrent: boolean;
}): DocumentLifecycle {
  if (doc.status === "generating")
    return { state: "draft", detail: "O arquivo está sendo gerado." };
  if (doc.status !== "ready") return { state: "unverified" };
  return doc.isCurrent ? { state: "available" } : { state: "superseded" };
}

/** Controle de formulário (§7.3): rascunho → Rascunho; publicado → Disponível; arquivado → Histórico. */
export function formControlLifecycle(status: string): DocumentLifecycle {
  if (status === "draft") return { state: "draft" };
  if (status === "published") return { state: "available" };
  if (status === "archived") return { state: "history", reason: "archived" };
  return { state: "unverified" };
}

/** Situações do controle de formulário com o rótulo do vocabulário (filtro e formulário). */
export function formControlStatusOptionLabel(status: string): string {
  return describeDocumentState(formControlLifecycle(status)).label;
}

// ---------------------------------------------------------------------------------------
// Medicina (F8 · M3, §7.3): plano de exames e versões assinadas (PCMSO e ASO)
// ---------------------------------------------------------------------------------------

export type ExamPlanStatusValue = "draft" | "approved" | "superseded";

/**
 * Plano de exames (§7.3): aprovado → Disponível; substituído depois de aprovado → Substituído;
 * substituído sem nunca ter sido aprovado (rascunho descartado por ficar desatualizado) →
 * Histórico · arquivado; rascunho → Aguardando aprovação · médico coordenador (só ele decide e
 * aprova); rascunho feito sobre riscos que já mudaram → Rascunho, com o motivo (não se aprova:
 * um novo rascunho o arquiva). Só apresentação: o gate da aprovação continua no servidor.
 */
export function examPlanLifecycle(
  plan: { status: ExamPlanStatusValue; approvedAt: Date | string | null },
  options: { stale?: boolean } = {},
): DocumentLifecycle {
  switch (plan.status) {
    case "approved":
      return { state: "available" };
    case "superseded":
      return plan.approvedAt
        ? { state: "superseded" }
        : {
            state: "history",
            reason: "archived",
            detail:
              "Rascunho descartado: ficou desatualizado e foi arquivado sem aprovação.",
          };
    case "draft":
      return options.stale
        ? {
            state: "draft",
            detail:
              "Feito sobre riscos que mudaram: não se aprova. Prepare uma nova versão.",
          }
        : { state: "awaiting_approval", actor: "coordinator" };
    default:
      return { state: "unverified" };
  }
}

export const SIGNED_VERSION_AMBIGUOUS_DETAIL =
  "Há mais de uma versão vigente (registro antigo): nenhuma é escolhida como a oficial.";

/**
 * Uma versão de documento assinado com cadeia de substituição (PCMSO e ASO, §7.3):
 * - a única versão que ninguém substituiu → Disponível (a versão oficial em vigor);
 * - versão substituída → Substituído;
 * - versão não substituída que não é a única vigente (legado ambíguo) → Não verificado, nunca
 *   Disponível;
 * - `voided` (ex.: ASO de exame anulado, que não serve mais ao ASO) → Histórico · anulado.
 *
 * Assinatura, efetividade, disponibilização ao trabalhador e entrega são eixos diferentes: o
 * estado aqui é só o da versão; a disponibilização e a entrega aparecem na seção própria.
 */
export function signedVersionLifecycle(
  doc: { id: string; replaced: boolean },
  currentId: string | null,
  options: { voided?: boolean } = {},
): DocumentLifecycle {
  if (doc.replaced) return { state: "superseded" };
  if (doc.id !== currentId)
    return { state: "unverified", detail: SIGNED_VERSION_AMBIGUOUS_DETAIL };
  if (options.voided)
    return {
      state: "history",
      reason: "voided",
      detail: "O exame foi anulado: o registro fica no prontuário, mas não serve ao ASO.",
    };
  return { state: "available" };
}
