import "server-only";

import { and, asc, eq } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type { PcmsoStructureSources } from "@/shared/domains/medicine/pcmso-definitive";
import { NotFoundError } from "@/shared/errors/not-found-error";

import { withOrg } from "../with-org";
import { companies } from "../schema/companies";
import { ges } from "../schema/ges";
import { gesJobRoles } from "../schema/ges-job-roles";
import { jobRoles } from "../schema/job-roles";
import { workUnits } from "../schema/work-units";
import { assertCompanyModuleTx } from "./company-modules";

/**
 * Estrutura da empresa para o PCMSO definitivo (conteúdo v7): unidades, GES (com a unidade) e
 * vínculos GES × função com o efetivo previsto e a jornada (a do vínculo; sem ela, a da função).
 * Só cadastro, nenhum dado de saúde. Empresa do tenant e com o módulo de Medicina (o mesmo gate do
 * cronograma nominal); a RLS de unidades e GES restringe ao escopo do ator.
 */
export async function loadPcmsoStructureSources(
  ctx: TenantContext,
  companyId: string,
): Promise<PcmsoStructureSources> {
  return withOrg(ctx.tenantId, async (tx) => {
    const [company] = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.orgId, ctx.tenantId), eq(companies.id, companyId)))
      .limit(1);
    if (!company) throw new NotFoundError();
    await assertCompanyModuleTx(tx, ctx.tenantId, companyId, "medicine");
    const units = await tx
      .select({
        name: workUnits.name,
        type: workUnits.type,
        status: workUnits.status,
        city: workUnits.city,
        state: workUnits.state,
      })
      .from(workUnits)
      .where(and(eq(workUnits.orgId, ctx.tenantId), eq(workUnits.companyId, companyId)))
      .orderBy(asc(workUnits.name), asc(workUnits.id));
    const groups = await tx
      .select({ id: ges.id, name: ges.name, workUnitName: workUnits.name })
      .from(ges)
      .leftJoin(
        workUnits,
        and(eq(workUnits.id, ges.workUnitId), eq(workUnits.orgId, ges.orgId)),
      )
      .where(and(eq(ges.orgId, ctx.tenantId), eq(ges.companyId, companyId)))
      .orderBy(asc(ges.name), asc(ges.id));
    const links = await tx
      .select({
        gesId: gesJobRoles.gesId,
        jobRoleTitle: jobRoles.title,
        workerCount: gesJobRoles.workerCount,
        linkSchedule: gesJobRoles.workSchedule,
        roleSchedule: jobRoles.workSchedule,
      })
      .from(gesJobRoles)
      .innerJoin(
        ges,
        and(eq(ges.id, gesJobRoles.gesId), eq(ges.orgId, gesJobRoles.orgId)),
      )
      .innerJoin(
        jobRoles,
        and(
          eq(jobRoles.id, gesJobRoles.jobRoleId),
          eq(jobRoles.orgId, gesJobRoles.orgId),
        ),
      )
      .where(and(eq(gesJobRoles.orgId, ctx.tenantId), eq(ges.companyId, companyId)))
      .orderBy(asc(ges.name), asc(jobRoles.title));
    return {
      workUnits: units.map((unit) => ({ ...unit, type: unit.type ?? null })),
      ges: groups.map((g) => ({ ...g, workUnitName: g.workUnitName ?? null })),
      gesJobRoles: links.map((link) => ({
        gesId: link.gesId,
        jobRoleTitle: link.jobRoleTitle,
        workerCount: link.workerCount,
        workSchedule: link.linkSchedule?.trim() || link.roleSchedule?.trim() || null,
      })),
    };
  });
}
