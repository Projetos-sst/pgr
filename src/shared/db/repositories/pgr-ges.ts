import "server-only";

import { and, asc, eq } from "drizzle-orm";

import type { PgrGesLinkItem } from "@/shared/domains/pgr/pgr-ges";
import { AlreadySignedError } from "@/shared/errors/already-signed-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { withOrg, type TenantTransaction } from "../with-org";
import { pgr, pgrGes, type PgrGes } from "../schema/pgr";
import { ges } from "../schema/ges";
import { pgrGesPsychosocialEvaluations } from "../schema/pgr-psychosocial-evaluation";
import { auditedTenantWrite } from "./audited-write";
import { gesHasSuccessor } from "./ges-lineage";
import { isPgrIssuedTx } from "./pgr-issued";

const AUDIT_OP = "pgr.pgr_ges.write_rejected";

const PREVIOUS_VERSION_MESSAGE =
  "Este GES tem uma versão nova. Vincule a versão nova ao PGR.";
const GES_OTHER_COMPANY_MESSAGE = "O GES precisa pertencer à mesma empresa do PGR.";

/** Garante que o GES existe no tenant, é versão atual e pertence à mesma empresa do PGR. */
async function assertGesMatchesPgr(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
  gesId: string,
): Promise<void> {
  const [pgrRow] = await tx
    .select({ companyId: pgr.companyId })
    .from(pgr)
    .where(and(eq(pgr.orgId, orgId), eq(pgr.id, pgrId)))
    .limit(1);
  if (!pgrRow) throw new NotFoundError();

  const [row] = await tx
    .select({
      id: ges.id,
      companyId: ges.companyId,
      isPreviousVersion: gesHasSuccessor,
    })
    .from(ges)
    .where(and(eq(ges.orgId, orgId), eq(ges.id, gesId)))
    .limit(1);
  if (!row) throw new ReferenceNotFoundError("ges");
  if (row.companyId !== pgrRow.companyId) {
    throw new ValidationError(GES_OTHER_COMPANY_MESSAGE, {
      gesId: GES_OTHER_COMPANY_MESSAGE,
    });
  }
  if (row.isPreviousVersion)
    throw new ValidationError(PREVIOUS_VERSION_MESSAGE, {
      gesId: PREVIOUS_VERSION_MESSAGE,
    });
}

/** GES vinculados ao PGR (id do vínculo + nome do GES), ordenados por nome. */
export async function listPgrGes(
  orgId: string,
  pgrId: string,
): Promise<PgrGesLinkItem[]> {
  return withOrg(orgId, (tx) =>
    tx
      .select({
        id: pgrGes.id,
        gesId: pgrGes.gesId,
        gesName: ges.name,
        isPreviousVersion: gesHasSuccessor,
        createdAt: pgrGes.createdAt,
      })
      .from(pgrGes)
      .innerJoin(ges, and(eq(ges.id, pgrGes.gesId), eq(ges.orgId, orgId)))
      .where(and(eq(pgrGes.orgId, orgId), eq(pgrGes.pgrId, pgrId)))
      .orderBy(asc(ges.name)),
  );
}

/** Cria o vínculo. Par `(org, pgr, ges)` duplicado → DUPLICATE (unique). */
export async function addGesToPgr(
  orgId: string,
  pgrId: string,
  gesId: string,
): Promise<PgrGes> {
  return auditedTenantWrite(orgId, AUDIT_OP, () =>
    withOrg(orgId, async (tx) => {
      await assertGesMatchesPgr(tx, orgId, pgrId, gesId);
      const [row] = await tx.insert(pgrGes).values({ orgId, pgrId, gesId }).returning();
      return row;
    }),
  );
}

const ISSUED_PGR_UNLINK_MESSAGE =
  "PGR aprovado, emitido ou publicado não perde GES. Registre uma nova revisão do documento.";

/** Remove (físico) apenas o vínculo — o GES e seus riscos permanecem. `false` ⇒ NOT_FOUND. */
export async function removeGesFromPgr(
  orgId: string,
  pgrId: string,
  gesId: string,
): Promise<boolean> {
  return auditedTenantWrite(orgId, AUDIT_OP, () =>
    withOrg(orgId, async (tx) => {
      if (await isPgrIssuedTx(tx, orgId, pgrId))
        throw new AlreadySignedError(ISSUED_PGR_UNLINK_MESSAGE);
      const rows = await tx
        .delete(pgrGes)
        .where(
          and(eq(pgrGes.orgId, orgId), eq(pgrGes.pgrId, pgrId), eq(pgrGes.gesId, gesId)),
        )
        .returning({ id: pgrGes.id });
      await tx
        .delete(pgrGesPsychosocialEvaluations)
        .where(
          and(
            eq(pgrGesPsychosocialEvaluations.orgId, orgId),
            eq(pgrGesPsychosocialEvaluations.pgrId, pgrId),
            eq(pgrGesPsychosocialEvaluations.gesId, gesId),
          ),
        );
      return rows.length > 0;
    }),
  );
}
