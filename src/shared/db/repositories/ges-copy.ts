import "server-only";

import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { buildCopiedAssessment } from "@/shared/domains/pgr/assessment-validation";
import {
  buildCopiedMeasure,
  buildCopiedNr17,
  buildCopiedRisk,
  normalizeJobRoleTitle,
  type GesCopyPreview,
  type GesCopyResult,
  type GesCopyValues,
} from "@/shared/domains/pgr/ges-copy";
import { GES_ALREADY_VERSIONED_MESSAGE } from "@/shared/domains/pgr/ges-lineage";
import { DuplicateError } from "@/shared/errors/duplicate-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { withOrg, type TenantTransaction } from "../with-org";
import { companies } from "../schema/companies";
import { epiCatalog, epiRisk, type NewEpiRisk } from "../schema/epis";
import { ergonomicEvaluations } from "../schema/ergonomics";
import { ges } from "../schema/ges";
import { gesJobRoles, type NewGesJobRole } from "../schema/ges-job-roles";
import { jobRoles, type NewJobRole } from "../schema/job-roles";
import { machineInstallations } from "../schema/machine-installations";
import { pgr, pgrGes } from "../schema/pgr";
import { controlMeasures, riskAssessments, risks } from "../schema/risks";
import { workUnits } from "../schema/work-units";
import { auditedTenantWrite } from "./audited-write";
import { assertCompanyModuleTx } from "./company-modules";
import { classifyGesPgrsTx } from "./pgr-issued";

const AUDIT_OP = "pgr.ges.copy_rejected";

async function loadSourceGes(tx: TenantTransaction, orgId: string, sourceId: string) {
  const [source] = await tx
    .select()
    .from(ges)
    .where(and(eq(ges.orgId, orgId), eq(ges.id, sourceId)))
    .limit(1);
  if (!source) throw new NotFoundError();
  return source;
}

async function loadSourceLinks(tx: TenantTransaction, orgId: string, gesId: string) {
  return tx
    .select({
      jobRoleId: gesJobRoles.jobRoleId,
      workerCount: gesJobRoles.workerCount,
      linkWorkSchedule: gesJobRoles.workSchedule,
      title: jobRoles.title,
      cbo: jobRoles.cbo,
      sector: jobRoles.sector,
      description: jobRoles.description,
      workSchedule: jobRoles.workSchedule,
    })
    .from(gesJobRoles)
    .innerJoin(
      jobRoles,
      and(eq(jobRoles.id, gesJobRoles.jobRoleId), eq(jobRoles.orgId, orgId)),
    )
    .where(and(eq(gesJobRoles.orgId, orgId), eq(gesJobRoles.gesId, gesId)))
    .orderBy(asc(jobRoles.title), asc(jobRoles.id));
}

export async function getGesCopyPreview(
  orgId: string,
  sourceId: string,
  destinationCompanyId?: string,
): Promise<GesCopyPreview> {
  return withOrg(orgId, async (tx) => {
    const source = await loadSourceGes(tx, orgId, sourceId);
    await assertCompanyModuleTx(tx, orgId, source.companyId, "pgr");

    const [origin] = await tx
      .select({ companyName: companies.razaoSocial, workUnitName: workUnits.name })
      .from(companies)
      .innerJoin(
        workUnits,
        and(eq(workUnits.id, source.workUnitId), eq(workUnits.orgId, orgId)),
      )
      .where(and(eq(companies.orgId, orgId), eq(companies.id, source.companyId)))
      .limit(1);
    if (!origin) throw new NotFoundError();

    const links = await loadSourceLinks(tx, orgId, sourceId);

    const destinationTitles = new Set<string>();
    if (destinationCompanyId) {
      const destinationRoles = await tx
        .select({ title: jobRoles.title })
        .from(jobRoles)
        .where(
          and(eq(jobRoles.orgId, orgId), eq(jobRoles.companyId, destinationCompanyId)),
        );
      for (const role of destinationRoles) {
        destinationTitles.add(normalizeJobRoleTitle(role.title));
      }
    }

    const [riskRow] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(risks)
      .where(
        and(eq(risks.orgId, orgId), eq(risks.gesId, sourceId), isNull(risks.deletedAt)),
      );
    const [measureRow] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(controlMeasures)
      .innerJoin(risks, eq(risks.id, controlMeasures.riskId))
      .where(
        and(
          eq(controlMeasures.orgId, orgId),
          eq(risks.gesId, sourceId),
          isNull(risks.deletedAt),
        ),
      );
    const [nr17Row] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(ergonomicEvaluations)
      .innerJoin(risks, eq(risks.id, ergonomicEvaluations.riskId))
      .where(
        and(
          eq(ergonomicEvaluations.orgId, orgId),
          eq(risks.gesId, sourceId),
          isNull(risks.deletedAt),
        ),
      );

    const [assessmentRow] = await tx
      .select({ total: sql<number>`count(distinct ${riskAssessments.riskId})::int` })
      .from(riskAssessments)
      .innerJoin(risks, eq(risks.id, riskAssessments.riskId))
      .where(
        and(
          eq(riskAssessments.orgId, orgId),
          eq(risks.gesId, sourceId),
          isNull(risks.deletedAt),
        ),
      );

    const targetCompanyId = destinationCompanyId ?? source.companyId;
    const [epiRow] = await tx
      .select({
        total: sql<number>`count(*)::int`,
        allowed: sql<number>`count(*) filter (where ${epiCatalog.companyId} is null or ${epiCatalog.companyId} = ${targetCompanyId}::uuid)::int`,
      })
      .from(epiRisk)
      .innerJoin(risks, eq(risks.id, epiRisk.riskId))
      .innerJoin(epiCatalog, eq(epiCatalog.id, epiRisk.catalogId))
      .where(and(eq(epiRisk.orgId, orgId), eq(risks.gesId, sourceId)));

    const epiTotal = epiRow?.total ?? 0;
    const epiAllowed = epiRow?.allowed ?? 0;

    return {
      name: source.name,
      companyId: source.companyId,
      companyName: origin.companyName,
      workUnitId: source.workUnitId,
      workUnitName: origin.workUnitName,
      jobRoles: links.map((link) => ({
        jobRoleId: link.jobRoleId,
        title: link.title,
        sourceWorkerCount: link.workerCount,
        existsAtDestination: destinationTitles.has(normalizeJobRoleTitle(link.title)),
      })),
      riskCount: riskRow?.total ?? 0,
      measureCount: measureRow?.total ?? 0,
      epiCount: epiAllowed,
      skippedEpiCount: epiTotal - epiAllowed,
      nr17Count: nr17Row?.total ?? 0,
      pendingAssessmentCount: assessmentRow?.total ?? 0,
    };
  });
}

async function assertDestinationWorkUnit(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  workUnitId: string,
): Promise<void> {
  const [row] = await tx
    .select({ id: workUnits.id })
    .from(workUnits)
    .where(
      and(
        eq(workUnits.orgId, orgId),
        eq(workUnits.id, workUnitId),
        eq(workUnits.companyId, companyId),
      ),
    )
    .limit(1);
  if (!row) {
    throw new ValidationError("A unidade não é da empresa de destino.", {
      workUnitId: "Escolha uma unidade da empresa de destino.",
    });
  }
}

function assertRequestMatchesSource(
  requested: GesCopyValues["jobRoles"],
  sourceRoleIds: string[],
): void {
  const sourceSet = new Set(sourceRoleIds);
  const requestedSet = new Set(requested.map((item) => item.jobRoleId));
  const missing = sourceRoleIds.some((id) => !requestedSet.has(id));
  const extra = requested.some((item) => !sourceSet.has(item.jobRoleId));
  if (missing || extra) {
    throw new ValidationError(
      "As funções informadas não correspondem às do GES de origem.",
      {
        jobRoles:
          "Informe a quantidade de trabalhadores de todas as funções do GES de origem",
      },
    );
  }
}

type SourceLink = Awaited<ReturnType<typeof loadSourceLinks>>[number];

async function resolveDestinationRoles(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  links: SourceLink[],
): Promise<Map<string, string>> {
  const existing = await tx
    .select({ id: jobRoles.id, title: jobRoles.title })
    .from(jobRoles)
    .where(and(eq(jobRoles.orgId, orgId), eq(jobRoles.companyId, companyId)))
    .orderBy(asc(jobRoles.createdAt), asc(jobRoles.id));

  const byNormalized = new Map<string, string>();
  for (const role of existing) {
    const key = normalizeJobRoleTitle(role.title);
    if (!byNormalized.has(key)) byNormalized.set(key, role.id);
  }

  const toCreate = new Map<string, NewJobRole>();
  for (const link of links) {
    const key = normalizeJobRoleTitle(link.title);
    if (byNormalized.has(key) || toCreate.has(key)) continue;
    toCreate.set(key, {
      orgId,
      companyId,
      title: link.title,
      cbo: link.cbo,
      workSchedule: link.workSchedule,
      description: link.description,
      sector: link.sector,
    });
  }

  if (toCreate.size > 0) {
    const values = [...toCreate.values()];
    await tx
      .insert(jobRoles)
      .values(values)
      .onConflictDoNothing({
        target: [jobRoles.orgId, jobRoles.companyId, jobRoles.title],
      });
    const created = await tx
      .select({ id: jobRoles.id, title: jobRoles.title })
      .from(jobRoles)
      .where(
        and(
          eq(jobRoles.orgId, orgId),
          eq(jobRoles.companyId, companyId),
          inArray(
            jobRoles.title,
            values.map((value) => value.title),
          ),
        ),
      );
    for (const role of created) {
      byNormalized.set(normalizeJobRoleTitle(role.title), role.id);
    }
  }

  return byNormalized;
}

async function copyVersionLinks(
  tx: TenantTransaction,
  orgId: string,
  sourceId: string,
  newGesId: string,
): Promise<void> {
  const links = await tx
    .select()
    .from(gesJobRoles)
    .where(and(eq(gesJobRoles.orgId, orgId), eq(gesJobRoles.gesId, sourceId)));
  if (links.length > 0) {
    await tx
      .insert(gesJobRoles)
      .values(links.map((link) => ({ ...link, id: randomUUID(), gesId: newGesId })));
  }
  const machines = await tx
    .select()
    .from(machineInstallations)
    .where(
      and(
        eq(machineInstallations.orgId, orgId),
        eq(machineInstallations.gesId, sourceId),
      ),
    );
  if (machines.length === 0) return;
  await tx.insert(machineInstallations).values(
    machines.map((machine) => ({
      ...machine,
      id: randomUUID(),
      gesId: newGesId,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  );
}

async function copyVersionRiskChildren(
  tx: TenantTransaction,
  orgId: string,
  riskIdMap: Map<string, string>,
): Promise<void> {
  const sourceRiskIds = [...riskIdMap.keys()];
  const reparent = <Row extends { riskId: string }>(rows: Row[]) =>
    rows.map((row) => ({
      ...row,
      id: randomUUID(),
      riskId: riskIdMap.get(row.riskId) ?? row.riskId,
    }));

  const assessments = await tx
    .select()
    .from(riskAssessments)
    .where(
      and(
        eq(riskAssessments.orgId, orgId),
        inArray(riskAssessments.riskId, sourceRiskIds),
      ),
    );
  if (assessments.length > 0) {
    await tx.insert(riskAssessments).values(reparent(assessments));
  }

  const measures = await tx
    .select()
    .from(controlMeasures)
    .where(
      and(
        eq(controlMeasures.orgId, orgId),
        inArray(controlMeasures.riskId, sourceRiskIds),
      ),
    );
  if (measures.length > 0) await tx.insert(controlMeasures).values(reparent(measures));

  const evaluations = await tx
    .select()
    .from(ergonomicEvaluations)
    .where(
      and(
        eq(ergonomicEvaluations.orgId, orgId),
        inArray(ergonomicEvaluations.riskId, sourceRiskIds),
      ),
    );
  if (evaluations.length > 0) {
    await tx.insert(ergonomicEvaluations).values(reparent(evaluations));
  }

  const epis = await tx
    .select()
    .from(epiRisk)
    .where(and(eq(epiRisk.orgId, orgId), inArray(epiRisk.riskId, sourceRiskIds)));
  if (epis.length > 0) await tx.insert(epiRisk).values(reparent(epis));
}

async function copyVersionRisks(
  tx: TenantTransaction,
  orgId: string,
  sourceId: string,
  newGesId: string,
): Promise<void> {
  const sourceRisks = await tx
    .select()
    .from(risks)
    .where(
      and(eq(risks.orgId, orgId), eq(risks.gesId, sourceId), isNull(risks.deletedAt)),
    )
    .orderBy(asc(risks.createdAt), asc(risks.id));
  if (sourceRisks.length === 0) return;
  const pairs = sourceRisks.map((risk) => ({
    sourceId: risk.id,
    copy: {
      ...risk,
      id: randomUUID(),
      gesId: newGesId,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  }));
  await tx.insert(risks).values(pairs.map((pair) => pair.copy));
  const riskIdMap = new Map(pairs.map((pair) => [pair.sourceId, pair.copy.id]));
  await copyVersionRiskChildren(tx, orgId, riskIdMap);
}

async function swapDraftPgrs(
  tx: TenantTransaction,
  orgId: string,
  sourceId: string,
  newGesId: string,
  draftIds: string[],
): Promise<number> {
  if (draftIds.length === 0) return 0;
  const rows = await tx
    .update(pgrGes)
    .set({ gesId: newGesId, updatedAt: new Date() })
    .where(
      and(
        eq(pgrGes.orgId, orgId),
        eq(pgrGes.gesId, sourceId),
        inArray(pgrGes.pgrId, draftIds),
      ),
    )
    .returning({ id: pgrGes.id });
  return rows.length;
}

export async function createGesVersion(
  orgId: string,
  sourceId: string,
): Promise<{ id: string; replacedInPgrs: number }> {
  if (!z.guid().safeParse(sourceId).success) throw new NotFoundError();
  return auditedTenantWrite(orgId, "pgr.ges.version_rejected", () =>
    withOrg(orgId, async (tx) => {
      const source = await loadSourceGes(tx, orgId, sourceId);
      await assertCompanyModuleTx(tx, orgId, source.companyId, "pgr");
      const [successor] = await tx
        .select({ id: ges.id })
        .from(ges)
        .where(and(eq(ges.orgId, orgId), eq(ges.previousVersionId, sourceId)))
        .limit(1);
      if (successor) throw new DuplicateError(GES_ALREADY_VERSIONED_MESSAGE);
      const [created] = await tx
        .insert(ges)
        .values({
          ...source,
          id: randomUUID(),
          previousVersionId: sourceId,
          lineageId: source.lineageId ?? sourceId,
          versionNumber: source.versionNumber + 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning({ id: ges.id });
      await copyVersionLinks(tx, orgId, sourceId, created.id);
      await copyVersionRisks(tx, orgId, sourceId, created.id);
      const { drafts } = await classifyGesPgrsTx(tx, orgId, sourceId);
      const replacedInPgrs = await swapDraftPgrs(
        tx,
        orgId,
        sourceId,
        created.id,
        drafts.map((draft) => draft.id),
      );
      return { id: created.id, replacedInPgrs };
    }),
  );
}

export async function copyGes(
  orgId: string,
  sourceId: string,
  input: GesCopyValues,
): Promise<GesCopyResult> {
  return auditedTenantWrite(orgId, AUDIT_OP, () =>
    withOrg(orgId, async (tx) => {
      const source = await loadSourceGes(tx, orgId, sourceId);
      await assertCompanyModuleTx(tx, orgId, source.companyId, "pgr");
      await assertCompanyModuleTx(tx, orgId, input.companyId, "pgr");
      await assertDestinationWorkUnit(tx, orgId, input.companyId, input.workUnitId);
      if (input.pgrId) {
        const [target] = await tx
          .select({ companyId: pgr.companyId })
          .from(pgr)
          .where(and(eq(pgr.orgId, orgId), eq(pgr.id, input.pgrId)))
          .limit(1);
        if (!target) throw new NotFoundError();
        if (target.companyId !== input.companyId) {
          throw new ValidationError("Este PGR é de outra empresa.", {
            pgrId: "Este PGR é de outra empresa.",
          });
        }
      }

      const links = await loadSourceLinks(tx, orgId, sourceId);
      assertRequestMatchesSource(
        input.jobRoles,
        links.map((link) => link.jobRoleId),
      );

      const [created] = await tx
        .insert(ges)
        .values({
          orgId,
          companyId: input.companyId,
          workUnitId: input.workUnitId,
          name: input.name,
          processDescription: source.processDescription,
          constructionType: source.constructionType,
          ceilingHeight: source.ceilingHeight,
          floor: source.floor,
          roof: source.roof,
          lighting: source.lighting,
          ventilation: source.ventilation,
          otherCharacteristics: source.otherCharacteristics,
        })
        .returning({ id: ges.id });
      const newGesId = created.id;

      const countByRole = new Map(
        input.jobRoles.map((item) => [item.jobRoleId, item.workerCount]),
      );
      const carried = links.filter((link) => (countByRole.get(link.jobRoleId) ?? 0) > 0);
      if (carried.length > 0) {
        const destinationRoles = await resolveDestinationRoles(
          tx,
          orgId,
          input.companyId,
          carried,
        );
        const linkByRole = new Map<string, NewGesJobRole>();
        for (const link of carried) {
          const destinationRoleId = destinationRoles.get(
            normalizeJobRoleTitle(link.title),
          );
          if (!destinationRoleId) continue;
          const workerCount = countByRole.get(link.jobRoleId) ?? 0;
          const merged = linkByRole.get(destinationRoleId);
          linkByRole.set(destinationRoleId, {
            orgId,
            gesId: newGesId,
            jobRoleId: destinationRoleId,
            workerCount: (merged?.workerCount ?? 0) + workerCount,
            workSchedule: merged ? merged.workSchedule : link.linkWorkSchedule,
          });
        }
        const linkRows = [...linkByRole.values()];
        if (linkRows.length > 0) await tx.insert(gesJobRoles).values(linkRows);
      }

      const sourceRisks = await tx
        .select()
        .from(risks)
        .where(
          and(eq(risks.orgId, orgId), eq(risks.gesId, sourceId), isNull(risks.deletedAt)),
        )
        .orderBy(asc(risks.createdAt), asc(risks.id));

      const riskIdMap = new Map(
        sourceRisks.map((sourceRisk) => [sourceRisk.id, randomUUID()]),
      );
      const riskRows = sourceRisks.map((sourceRisk) => ({
        ...buildCopiedRisk(sourceRisk, { orgId, gesId: newGesId }),
        id: riskIdMap.get(sourceRisk.id),
      }));
      if (riskRows.length > 0) await tx.insert(risks).values(riskRows);

      const sourceRiskIds = [...riskIdMap.keys()];
      let skippedEpis = 0;
      if (sourceRiskIds.length > 0) {
        const measures = await tx
          .select()
          .from(controlMeasures)
          .where(
            and(
              eq(controlMeasures.orgId, orgId),
              inArray(controlMeasures.riskId, sourceRiskIds),
            ),
          )
          .orderBy(asc(controlMeasures.createdAt), asc(controlMeasures.id));
        const measureRows = measures.flatMap((measure) => {
          const riskId = riskIdMap.get(measure.riskId);
          return riskId ? [buildCopiedMeasure(measure, { orgId, riskId })] : [];
        });
        if (measureRows.length > 0) await tx.insert(controlMeasures).values(measureRows);

        const sourceAssessments = await tx
          .select()
          .from(riskAssessments)
          .where(
            and(
              eq(riskAssessments.orgId, orgId),
              inArray(riskAssessments.riskId, sourceRiskIds),
            ),
          )
          .orderBy(
            desc(riskAssessments.assessedAt),
            desc(riskAssessments.createdAt),
            desc(riskAssessments.id),
          );
        const latestByRisk = new Map<string, (typeof sourceAssessments)[number]>();
        for (const assessment of sourceAssessments) {
          if (!latestByRisk.has(assessment.riskId)) {
            latestByRisk.set(assessment.riskId, assessment);
          }
        }
        const assessmentRows = [...latestByRisk.values()].flatMap((assessment) => {
          const riskId = riskIdMap.get(assessment.riskId);
          return riskId ? [buildCopiedAssessment(assessment, { orgId, riskId })] : [];
        });
        if (assessmentRows.length > 0) {
          await tx.insert(riskAssessments).values(assessmentRows);
        }

        const evaluations = await tx
          .select()
          .from(ergonomicEvaluations)
          .where(
            and(
              eq(ergonomicEvaluations.orgId, orgId),
              inArray(ergonomicEvaluations.riskId, sourceRiskIds),
            ),
          )
          .orderBy(asc(ergonomicEvaluations.createdAt), asc(ergonomicEvaluations.id));
        const nr17Rows = evaluations.flatMap((evaluation) => {
          const riskId = riskIdMap.get(evaluation.riskId);
          return riskId ? [buildCopiedNr17(evaluation, { orgId, riskId })] : [];
        });
        if (nr17Rows.length > 0) await tx.insert(ergonomicEvaluations).values(nr17Rows);

        const epis = await tx
          .select({
            catalogId: epiRisk.catalogId,
            riskId: epiRisk.riskId,
            neutralization: epiRisk.neutralization,
            catalogCompanyId: epiCatalog.companyId,
          })
          .from(epiRisk)
          .innerJoin(epiCatalog, eq(epiCatalog.id, epiRisk.catalogId))
          .where(and(eq(epiRisk.orgId, orgId), inArray(epiRisk.riskId, sourceRiskIds)));
        const epiRows: NewEpiRisk[] = epis.flatMap((epi) => {
          const riskId = riskIdMap.get(epi.riskId);
          const allowed =
            epi.catalogCompanyId === null || epi.catalogCompanyId === input.companyId;
          if (!riskId || !allowed) return [];
          return [
            {
              orgId,
              catalogId: epi.catalogId,
              riskId,
              neutralization: epi.neutralization,
            },
          ];
        });
        if (epiRows.length > 0) await tx.insert(epiRisk).values(epiRows);
        skippedEpis = epis.length - epiRows.length;
      }

      if (input.pgrId) {
        await tx.insert(pgrGes).values({ orgId, pgrId: input.pgrId, gesId: newGesId });
      }

      return { id: newGesId, skippedEpis };
    }),
  );
}
