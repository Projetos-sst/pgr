import { formatCivilDate } from "@/shared/dates";

export type PgrRef = {
  id: string;
  company: string;
  workUnit: string | null;
  issuedAt: string | null;
};

export function otherPgrLabel(other: PgrRef): string {
  const parts = [
    other.company,
    other.workUnit,
    other.issuedAt ? `emitido em ${formatCivilDate(other.issuedAt, "br")}` : null,
  ].filter((part) => part !== null);
  return parts.join(" · ");
}

export const RISK_IN_ISSUED_PGR_MESSAGE =
  "Este risco é de um GES que está em PGR emitido ou vigente. Crie uma nova versão do GES: ela entra no lugar dele só nos PGRs em rascunho, e os emitidos continuam como estão.";
