import type { HTMLAttributes } from "react";

import {
  describeDocumentState,
  documentStateAriaLabel,
  type DocumentLifecycle,
} from "@/shared/domains/documents/lifecycle";

import { StatusBadge } from "./status-badge";

type DocumentStatusBadgeProps = DocumentLifecycle & {
  /** Sujeito do `aria-label` ("Estado do {subject}: …"). Padrão: "documento". */
  subject?: string;
  /**
   * Mostra o texto da situação (`detail`) ao lado do badge. Use quando ele traz informação que
   * a pessoa precisa ver (link expirado, pedido cancelado, falta a assinatura): o que só está
   * no `aria-label` não existe para quem enxerga a tela.
   */
  showDetail?: boolean;
} & Omit<HTMLAttributes<HTMLSpanElement>, "children" | "className" | "aria-label">;

/**
 * Badge do estado de um documento (F8 · P6, §7.4). Rótulo, tom e significado vêm de
 * `domains/documents/lifecycle.ts` — nenhuma tela escreve rótulo de estado à mão. O rótulo é
 * texto visível e o `aria-label` traz o significado completo ("Estado do documento: Prévia.
 * Gerada para conferir; sem valor de emissão."): a cor nunca é o único sinal.
 */
export function DocumentStatusBadge({
  state,
  actor,
  reason,
  detail,
  subject,
  showDetail = false,
  role = "img",
  ...rest
}: DocumentStatusBadgeProps) {
  const doc: DocumentLifecycle = { state, actor, reason, detail };
  const { label, tone, meaning } = describeDocumentState(doc);
  const visibleDetail = showDetail && detail ? detail : null;
  // Com o texto visível ao lado, o `aria-label` fica com o significado padrão (sem repetir).
  const spoken = visibleDetail ? { ...doc, detail: null } : doc;
  const badge = (
    <StatusBadge
      {...rest}
      role={role}
      tone={tone}
      wrap
      data-document-state={state}
      aria-label={documentStateAriaLabel(spoken, subject)}
      title={meaning}
    >
      {label}
    </StatusBadge>
  );
  return visibleDetail ? (
    <span className="flex flex-wrap items-center gap-2">
      {badge}
      <span className="text-text-muted text-xs font-medium">{visibleDetail}</span>
    </span>
  ) : (
    badge
  );
}
