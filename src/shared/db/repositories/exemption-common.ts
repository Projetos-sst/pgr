import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { NotFoundError } from "@/shared/errors/not-found-error";

import { withOrg, type TenantTransaction } from "../with-org";
import { companies } from "../schema/companies";
import { companyModules } from "../schema/company-modules";

type CompanyModule = "pgr" | "medicine";

export async function exemptionActorTx<T>(
  ctx: TenantContext,
  fn: (tx: TenantTransaction) => Promise<T>,
) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

export async function assertExemptionCompanyTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  modules: readonly CompanyModule[],
) {
  const [company] = await tx
    .select({ id: companies.id, riskGrade: companies.riskGrade })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
  const [enabled] = await tx
    .select({ id: companyModules.id })
    .from(companyModules)
    .where(
      and(
        eq(companyModules.orgId, orgId),
        eq(companyModules.companyId, companyId),
        inArray(companyModules.module, [...modules]),
        eq(companyModules.enabled, true),
      ),
    )
    .limit(1);
  if (!enabled) throw new ForbiddenError("Serviço não habilitado para esta empresa.");
  return company;
}
