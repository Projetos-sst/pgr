import {
  PENDING_ERROR_REASON,
  type PendingAudience,
  type PendingProviderKey,
  type PendingProviderView,
  type PendingSeverity,
} from "./pending-providers";

export type NotificationSeverity = PendingSeverity;

export type AppNotification = {
  /** Chave estável (para o "lido" client-side). As de antes da P9 foram mantidas. */
  key: string;
  type: string;
  title: string;
  description: string;
  href: string;
  severity: NotificationSeverity;
  /** F8 · P9 (só acréscimo): `error` = não foi possível verificar; nunca vira "sem aviso". */
  status: "ok" | "error";
  audience: PendingAudience;
  /** Nulo quando `status` é `error`. */
  count: number | null;
  /** F8 · P9 (só acréscimo): provedor das Pendências que originou o aviso. */
  providerKey: PendingProviderKey;
};

/** Parte da contagem de um provedor que vira o aviso: vencidos, a vencer ou tudo. */
type NotificationPart = "overdue" | "due" | "all";

type NotificationSpec = {
  key: string;
  part: NotificationPart;
  /** Sem título/descrição próprios (provedores novos): os do provedor das Pendências. */
  title?: (n: number) => string;
  description?: string;
  /** Sem destino próprio (M4): o `href` do provedor (que pode ir direto à única empresa). */
  href?: string;
  /** Sem gravidade própria (M4): a do provedor (alta quando há atraso). */
  severity?: NotificationSeverity;
};

/**
 * Avisos por provedor. Revisão P2-1: a REST só ganha campos — chaves, títulos, destinos e
 * gravidades de antes da P9 ficam onde a semântica continua (vencido e a vencer separados).
 * `pgrs_due_soon` e os provedores novos entram com chaves novas. `epis_pending_return` saiu de
 * propósito: EPI entregue e não devolvido é EPI em uso, sem prazo (mudança registrada).
 */
const NOTIFICATION_SPECS: Record<PendingProviderKey, readonly NotificationSpec[]> = {
  pgr_reviews_assigned: [
    {
      key: "pgr_reviews_assigned",
      part: "all",
      href: "/pgr",
      severity: "high",
    },
  ],
  companies_without_service: [
    {
      key: "companies_without_service",
      part: "all",
      href: "/companies",
      severity: "medium",
    },
  ],
  pgr_validity: [
    {
      key: "pgrs_expired",
      part: "overdue",
      title: (n) => `${n} PGR(s) vencido(s)`,
      description: "Documentos de PGR com validade expirada.",
      href: "/pgr",
      severity: "high",
    },
    {
      key: "pgrs_due_soon",
      part: "due",
      title: (n) => `${n} PGR(s) a vencer`,
      description: "Documentos de PGR próximos do vencimento.",
      href: "/pgr",
      severity: "medium",
    },
  ],
  controls_overdue: [
    {
      key: "controls_overdue",
      part: "all",
      title: (n) => `${n} plano(s) de ação em atraso`,
      description: "Medidas de controle com prazo vencido.",
      href: "/risks",
      severity: "high",
    },
  ],
  trainings_validity: [
    {
      key: "trainings_expired",
      part: "overdue",
      title: (n) => `${n} treinamento(s) vencido(s)`,
      description: "Treinamentos com validade expirada.",
      href: "/training-expiry",
      severity: "high",
    },
    {
      key: "trainings_due_soon",
      part: "due",
      title: (n) => `${n} treinamento(s) a vencer`,
      description: "Treinamentos próximos do vencimento.",
      href: "/training-expiry",
      severity: "medium",
    },
  ],
  epi_low_stock: [
    {
      key: "epis_low_stock",
      part: "all",
      title: (n) => `${n} EPI(s) abaixo do mínimo`,
      description: "Itens de EPI com saldo abaixo do estoque mínimo.",
      href: "/epi-stock",
      severity: "medium",
    },
  ],
  epi_ca_validity: [
    {
      key: "epis_ca_expired",
      part: "overdue",
      title: (n) => `${n} EPI(s) com CA vencido`,
      description: "Itens de EPI em uso com Certificado de Aprovação vencido.",
      href: "/epi-stock?caStatus=expired",
      severity: "high",
    },
    {
      key: "epis_ca_due_soon",
      part: "due",
      title: (n) => `${n} EPI(s) com CA a vencer`,
      description:
        "Itens de EPI em uso com Certificado de Aprovação próximo do vencimento.",
      href: "/epi-stock",
      severity: "medium",
    },
  ],
  pgr_signatures_pending: [
    {
      key: "pgr_signatures_pending",
      part: "all",
      href: "/pgr",
      severity: "medium",
    },
  ],
  service_order_signatures_pending: [
    {
      key: "service_order_signatures_pending",
      part: "all",
      href: "/service-orders",
      severity: "medium",
    },
  ],
  // M4 — Medicina: um aviso por provedor (chave = a do provedor), com título, destino e
  // gravidade do próprio provedor (só contagem; nada clínico, nenhum nome).
  medical_communications_open: [{ key: "medical_communications_open", part: "all" }],
  cat_notices_pending: [{ key: "cat_notices_pending", part: "all" }],
  custody_transfers_pending: [{ key: "custody_transfers_pending", part: "all" }],
  immunization_pending: [{ key: "immunization_pending", part: "all" }],
  risk_change_exams_pending: [{ key: "risk_change_exams_pending", part: "all" }],
};

/** Chave do aviso de falha de um provedor (nunca se confunde com a do aviso normal). */
export function notificationErrorKey(key: string): string {
  return `${key}:error`;
}

function partCount(part: NotificationPart, count: number, overdue: number): number {
  if (part === "overdue") return overdue;
  if (part === "due") return count - overdue;
  return count;
}

/**
 * Notificações = as Pendências da sessão (F8 · P9, G-36: mesma fonte). Avisos por provedor
 * visível com contagem > 0; um provedor cuja leitura falhou vira um aviso de erro (nunca some,
 * nunca vira "nada pendente"). Puro. O "lido" segue no cliente (localStorage), sem tabela.
 */
export function buildNotifications(
  providers: readonly PendingProviderView[],
): AppNotification[] {
  const list: AppNotification[] = [];
  for (const provider of providers) {
    if (provider.status === "error") {
      list.push({
        key: notificationErrorKey(provider.key),
        type: provider.key,
        title: `Não foi possível verificar: ${provider.title}`,
        description: PENDING_ERROR_REASON,
        href: "/pending-items",
        severity: "medium",
        status: "error",
        audience: provider.audience,
        count: null,
        providerKey: provider.key,
      });
      continue;
    }
    const count = provider.count ?? 0;
    const overdue = provider.overdue ?? 0;
    for (const spec of NOTIFICATION_SPECS[provider.key]) {
      const n = partCount(spec.part, count, overdue);
      if (n <= 0) continue;
      list.push({
        key: spec.key,
        type: spec.key,
        title: spec.title ? spec.title(n) : provider.label,
        description: spec.description ?? provider.description,
        href: spec.href ?? provider.href ?? "/pending-items",
        severity: spec.severity ?? provider.severity ?? "medium",
        status: "ok",
        audience: provider.audience,
        count: n,
        providerKey: provider.key,
      });
    }
  }
  return list;
}

/**
 * Chaves de aviso a partir só da EXISTÊNCIA (leitura mínima do sino): há vencido? há não
 * vencido? Dá as mesmas chaves que `buildNotifications` daria com as contagens.
 */
export function notificationKeysFromExistence(
  provider: PendingProviderKey,
  exists: { overdue: boolean; notOverdue: boolean },
): string[] {
  return NOTIFICATION_SPECS[provider]
    .filter((spec) =>
      spec.part === "overdue"
        ? exists.overdue
        : spec.part === "due"
          ? exists.notOverdue
          : exists.overdue || exists.notOverdue,
    )
    .map((spec) => spec.key);
}
