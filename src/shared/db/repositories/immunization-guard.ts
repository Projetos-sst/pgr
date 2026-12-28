import "server-only";

import { sql, type SQL } from "drizzle-orm";

import { EntityInUseError } from "@/shared/errors/entity-in-use-error";

import type { TenantTransaction } from "../with-org";

/**
 * Guarda da imunização na exclusão de GES e de unidade de obra (NOB-110, F6c2, revisão P2).
 *
 * O requisito por GES é configuração do programa e cai com o GES (FK CASCADE). A guarda de saúde
 * são os registros: os trabalhadores lotados no GES com registro de uma vacina que é requisito
 * daquele GES. Se houver, a exclusão é recusada (`IN_USE`) antes de apagar o requisito. A contagem
 * segue a RLS: com a Medicina desligada na empresa, as linhas não aparecem — por isso os
 * dependentes devolvem também o aviso `healthRecordsMayBeHidden`.
 */
const normalized = (column: SQL) =>
  sql`lower(regexp_replace(btrim(${column}), '\\s+', ' ', 'g'))`;

async function countRecordsTx(tx: TenantTransaction, orgId: string, gesScope: SQL) {
  const rows = (await tx.execute(sql`
    select count(*)::int as total
    from public.occupational_immunization_records r
    join public.employees e on e.id = r.employee_id and e.org_id = r.org_id
    join public.ges g on g.id = e.ges_id and g.org_id = e.org_id
    where r.org_id = ${orgId}
      and ${gesScope}
      and exists (
        select 1 from public.occupational_immunization_requirements q
        where q.org_id = r.org_id and q.ges_id = g.id
          and ${normalized(sql`q.vaccine_name`)} = ${normalized(sql`r.vaccine_name`)}
      )`)) as unknown as { total: number }[];
  return Number(rows[0]?.total ?? 0);
}

/** Medicina desligada na empresa: registros de saúde podem existir sem aparecer aqui. */
async function medicineOffTx(tx: TenantTransaction, orgId: string, companyScope: SQL) {
  const rows = (await tx.execute(sql`
    select not exists (
      select 1 from public.company_modules cm
      where cm.org_id = ${orgId} and cm.company_id = (${companyScope})
        and cm.module = 'medicine' and cm.enabled = true
    ) as off`)) as unknown as { off: boolean }[];
  return rows[0]?.off ? 1 : 0;
}

export async function gesImmunizationDependentsTx(
  tx: TenantTransaction,
  orgId: string,
  gesId: string,
) {
  return {
    immunizationRecords: await countRecordsTx(tx, orgId, sql`g.id = ${gesId}`),
    healthRecordsMayBeHidden: await medicineOffTx(
      tx,
      orgId,
      sql`select company_id from public.ges where org_id = ${orgId} and id = ${gesId}`,
    ),
  };
}

export async function workUnitImmunizationDependentsTx(
  tx: TenantTransaction,
  orgId: string,
  workUnitId: string,
) {
  return {
    immunizationRecords: await countRecordsTx(
      tx,
      orgId,
      sql`g.work_unit_id = ${workUnitId}`,
    ),
    healthRecordsMayBeHidden: await medicineOffTx(
      tx,
      orgId,
      sql`select company_id from public.work_units where org_id = ${orgId} and id = ${workUnitId}`,
    ),
  };
}

export const GES_WITH_IMMUNIZATION_RECORDS_MESSAGE =
  "O GES tem registros de imunização dos trabalhadores lotados nele (dado de saúde, sob guarda) e não pode ser excluído. Requisito de imunização sem registro cai com o GES.";
export const WORK_UNIT_WITH_IMMUNIZATION_RECORDS_MESSAGE =
  "A unidade tem GES com registros de imunização dos trabalhadores lotados (dado de saúde, sob guarda) e não pode ser excluída.";

export async function assertGesWithoutImmunizationRecordsTx(
  tx: TenantTransaction,
  orgId: string,
  gesId: string,
) {
  if (await countRecordsTx(tx, orgId, sql`g.id = ${gesId}`))
    throw new EntityInUseError(GES_WITH_IMMUNIZATION_RECORDS_MESSAGE);
}

export async function assertWorkUnitWithoutImmunizationRecordsTx(
  tx: TenantTransaction,
  orgId: string,
  workUnitId: string,
) {
  if (await countRecordsTx(tx, orgId, sql`g.work_unit_id = ${workUnitId}`))
    throw new EntityInUseError(WORK_UNIT_WITH_IMMUNIZATION_RECORDS_MESSAGE);
}

/** Exclusão barrada por qualquer FK RESTRICT (23503) na cadeia? Vira `IN_USE`, não 422. */
export function isRestrictFkViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    if (typeof current !== "object") return false;
    const pg = current as { code?: unknown; cause?: unknown };
    if (pg.code === "23503") return true;
    current = pg.cause;
  }
  return false;
}
