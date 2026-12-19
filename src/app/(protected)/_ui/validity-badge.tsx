import {
  VALIDITY_PRESENTATION,
  validityAriaLabel,
} from "@/shared/domains/documents/lifecycle";
import type { DocumentValidityStatus } from "@/shared/domains/documents/validity";

import { StatusBadge } from "./status-badge";

/**
 * Validade por data (F8 · P6, D-5): Válido, A vencer, Vencido, Sem validade. É outro eixo do
 * estado do documento — "Disponível" diz qual versão vale; este badge diz se a data ainda vale.
 * O status vem de `classifyDocumentValidity` (derivado na leitura); aqui é só apresentação.
 */
export function ValidityBadge({ status }: { status: DocumentValidityStatus }) {
  const { label, tone, meaning } = VALIDITY_PRESENTATION[status];
  return (
    <StatusBadge
      role="img"
      tone={tone}
      data-validity={status}
      aria-label={validityAriaLabel(status)}
      title={meaning}
    >
      {label}
    </StatusBadge>
  );
}
