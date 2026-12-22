import "server-only";

import { and, eq, inArray, notInArray, sql, type AnyColumn, type SQL } from "drizzle-orm";

import {
  groupByLineage,
  resolveEffectiveGes,
  type GesLineageMember,
} from "@/shared/domains/pgr/ges-lineage";

import type { TenantTransaction } from "../with-org";
import { ges } from "../schema/ges";
import { pgr, pgrGes } from "../schema/pgr";
import { issuedPgrIdsTx } from "./pgr-issued";

export const gesHasSuccessor = sql<boolean>`exists (select 1 from public.ges s where s.previous_version_id = "ges"."id")`;

export function withoutSuccessor(gesIdColumn: AnyColumn): SQL {
  return sql`not exists (select 1 from public.ges s where s.previous_version_id = ${gesIdColumn})`;
}

export const lineageCount = sql<number>`count(distinct coalesce("ges"."lineage_id", "ges"."id"))::int`;

async function issuedGesIdsTx(
  tx: TenantTransaction,
  orgId: string,
  gesIds: string[],
): Promise<Set<string>> {
  if (gesIds.length === 0) return new Set();
  const links = await tx
    .select({ gesId: pgrGes.gesId, id: pgr.id, publishedAt: pgr.publishedAt })
    .from(pgrGes)
    .innerJoin(pgr, and(eq(pgr.id, pgrGes.pgrId), eq(pgr.orgId, orgId)))
    .where(and(eq(pgrGes.orgId, orgId), inArray(pgrGes.gesId, gesIds)));
  const issuedPgrs = await issuedPgrIdsTx(tx, orgId, links);
  return new Set(links.filter((link) => issuedPgrs.has(link.id)).map((l) => l.gesId));
}

export async function effectiveGesMapTx(
  tx: TenantTransaction,
  orgId: string,
  companyId?: string,
): Promise<Map<string, string>> {
  const scope = companyId
    ? and(eq(ges.orgId, orgId), eq(ges.companyId, companyId))
    : eq(ges.orgId, orgId);
  const members: GesLineageMember[] = await tx
    .select({ id: ges.id, lineageId: ges.lineageId, versionNumber: ges.versionNumber })
    .from(ges)
    .where(scope);
  const versioned = [...groupByLineage(members).values()]
    .filter((group) => group.length > 1)
    .flat()
    .map((member) => member.id);
  return resolveEffectiveGes(members, await issuedGesIdsTx(tx, orgId, versioned));
}

export function isEffectiveGes(map: ReadonlyMap<string, string>, gesId: string): boolean {
  return (map.get(gesId) ?? gesId) === gesId;
}

export function effectiveGesId<T extends string | null>(
  map: ReadonlyMap<string, string>,
  gesId: T,
): T | string {
  return gesId === null ? gesId : (map.get(gesId) ?? gesId);
}

export async function replacedGesIdsTx(
  tx: TenantTransaction,
  orgId: string,
  companyId?: string,
): Promise<string[]> {
  const effective = await effectiveGesMapTx(tx, orgId, companyId);
  return [...effective.keys()].filter((id) => !isEffectiveGes(effective, id));
}

export function notReplaced(column: AnyColumn, replaced: string[]): SQL {
  return replaced.length > 0 ? notInArray(column, replaced) : sql`true`;
}

export async function currentVersionsOnlyTx(
  tx: TenantTransaction,
  orgId: string,
  companyId?: string,
): Promise<SQL> {
  return notReplaced(ges.id, await replacedGesIdsTx(tx, orgId, companyId));
}

export function sameGesLineage(column: AnyColumn, gesId: string): SQL {
  return sql`public.ges_lineage_key(${column}) = public.ges_lineage_key(${gesId}::uuid)`;
}

export function gesLineageKeyOf(gesIdColumn: AnyColumn): SQL<string | null> {
  return sql<string | null>`public.ges_lineage_key(${gesIdColumn})`;
}
