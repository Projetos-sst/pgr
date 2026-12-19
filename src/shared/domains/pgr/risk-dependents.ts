import { formatCivilDate } from "@/shared/dates";

export type OtherPgr = {
  company: string;
  workUnit: string | null;
  issuedAt: string | null;
  locked: boolean;
};

export function otherPgrLabel(other: OtherPgr): string {
  const parts = [
    other.company,
    other.workUnit,
    other.issuedAt ? `emitido em ${formatCivilDate(other.issuedAt, "br")}` : null,
  ].filter((part) => part !== null);
  return parts.join(" · ");
}

export function splitOtherPgrs(others: OtherPgr[]): {
  pgrs: string[];
  lockedPgrs: string[];
} {
  return {
    pgrs: others.filter((other) => !other.locked).map(otherPgrLabel),
    lockedPgrs: others.filter((other) => other.locked).map(otherPgrLabel),
  };
}
