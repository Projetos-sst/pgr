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
