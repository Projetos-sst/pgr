import {
  PENDING_ERROR_REASON,
  type PendingAudience,
  type PendingProviderView,
  type PendingSeverity,
} from "./pending-providers";

export type NotificationSeverity = PendingSeverity;

export type AppNotification = {
  /** Chave estável (para o "lido" client-side): a chave do provedor das Pendências. */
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
};

/** Chave do aviso de falha de um provedor (nunca se confunde com a do aviso normal). */
export function notificationErrorKey(key: string): string {
  return `${key}:error`;
}

/**
 * Notificações = as Pendências da sessão (F8 · P9, G-36: mesma fonte). Um aviso por provedor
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
      });
      continue;
    }
    if (!provider.count || provider.count <= 0) continue;
    list.push({
      key: provider.key,
      type: provider.key,
      title: provider.label,
      description: provider.description,
      href: provider.href ?? "/pending-items",
      severity: provider.severity ?? "medium",
      status: "ok",
      audience: provider.audience,
      count: provider.count,
    });
  }
  return list;
}
