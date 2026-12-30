import "server-only";

import { withOrg, type TenantTransaction } from "../with-org";
import { getPgrConsolidated } from "./pgr-consolidated";
import { getPgrDocxExtras } from "./pgr-docx-extras";
import { latestPgrDocxTextVersion } from "./pgr-docx-text-versions";
import { getRiskMethodologyView } from "./risk-methodology";

/** Todos os fatos do banco que entram no documento do PGR (DOCX, PDF e conferência). */
export async function readPgrGenerationSnapshotTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
) {
  const consolidated = await getPgrConsolidated(orgId, pgrId, tx);
  if (!consolidated) return null;
  const extras = await getPgrDocxExtras(orgId, pgrId, tx);
  if (!extras) return null;
  const methodology = await getRiskMethodologyView(orgId, tx);
  const textVersion = await latestPgrDocxTextVersion(tx, orgId, pgrId);
  return { consolidated, extras, methodology, textVersion };
}

export type PgrGenerationSnapshot = NonNullable<
  Awaited<ReturnType<typeof readPgrGenerationSnapshotTx>>
>;

/** One repeatable-read, read-only transaction for all database facts in an export. */
export function getPgrGenerationSnapshot(orgId: string, pgrId: string) {
  return withOrg(orgId, (tx) => readPgrGenerationSnapshotTx(tx, orgId, pgrId), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });
}

export { pgrSnapshotHash } from "@/shared/domains/pgr/pgr-docx/snapshot-hash";
