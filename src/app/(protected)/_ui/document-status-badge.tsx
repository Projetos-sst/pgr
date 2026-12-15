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
  role = "img",
  ...rest
}: DocumentStatusBadgeProps) {
  const doc: DocumentLifecycle = { state, actor, reason, detail };
  const { label, tone, meaning } = describeDocumentState(doc);
  return (
    <StatusBadge
      {...rest}
      role={role}
      tone={tone}
      wrap
      data-document-state={state}
      aria-label={documentStateAriaLabel(doc, subject)}
      title={meaning}
    >
      {label}
    </StatusBadge>
  );
}
