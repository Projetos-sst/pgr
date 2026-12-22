import "server-only";

import { and, asc, desc, eq, getTableColumns, inArray, ne, sql } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { alignToLineage } from "@/shared/domains/pgr/ges-lineage";
import { ForbiddenError } from "@/shared/auth/errors";
import {
  countPendenciesByGes,
  deriveImmunizationSituation,
  doseLabelText,
  EVIDENCE_TYPE_LABELS,
  NOT_ADMINISTERED_REASON_LABELS,
  normalizeVaccineName,
  REQUIREMENT_STATUS_LABELS,
  type EmployeeImmunizationView,
  type GesPendencyCount,
  type ImmunizationRecordFact,
  type ImmunizationRecordValues,
  type ImmunizationRecordView,
  type ImmunizationRequirementUpdateValues,
  type ImmunizationRequirementValues,
  type ImmunizationRequirementView,
  type ImmunizationVoidValues,
} from "@/shared/domains/medicine/immunization";
import { DuplicateError } from "@/shared/errors/duplicate-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { companies } from "../schema/companies";
import { employees } from "../schema/employees";
import { ges } from "../schema/ges";
import { medicos } from "../schema/medicos";
import {
  occupationalImmunizationRecords as records,
  occupationalImmunizationRequirements as requirements,
  type OccupationalImmunizationRecord,
  type OccupationalImmunizationRequirement,
} from "../schema/occupational-immunization";
import type { TenantTransaction } from "../with-org";
import { auditedTenantWrite } from "./audited-write";
import { actorTx } from "./clinical-records";
import { assertCompanyModuleTx } from "./company-modules";
import { assertActorIsCompanyCoordinator } from "./medico-user-links";
import { gesLineageKeyOf, sameGesLineage } from "./ges-lineage";

/**
 * Imunização ocupacional (NOB-110, F6c2, lacuna 8; NR-7 7.3.2 l). Requisitos por GES do
 * coordenador em vigor (D8.1, D8.4) e registros por trabalhador só de inclusão (D8.2, D8.3). A
 * RLS (Medicina, escopo da conta e área de saúde, autoria) é o backstop; aqui ficam as mensagens e
 * a situação derivada. Nada clínico: recusa e contraindicação são só a categoria.
 */

const WRITE_EVENT = "medicine.immunization.write_rejected";
const STAFF = new Set(["owner", "collaborator"]);

async function companyTx(tx: TenantTransaction, orgId: string, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id, name: companies.razaoSocial })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
  // Sob o ator da sessão: conta sem a área de saúde da empresa não vê o módulo (403).
  await assertCompanyModuleTx(tx, orgId, companyId, "medicine");
  return company;
}

async function isCoordinatorTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  companyId: string,
): Promise<boolean> {
  try {
    await assertActorIsCompanyCoordinator(tx, ctx, companyId);
    return true;
  } catch (error) {
    if (error instanceof ForbiddenError) return false;
    throw error;
  }
}

async function requirementViewsTx(
  tx: TenantTransaction,
  orgId: string,
  rows: OccupationalImmunizationRequirement[],
): Promise<ImmunizationRequirementView[]> {
  if (!rows.length) return [];
  const gesRows = await tx
    .select({ id: ges.id, name: ges.name })
    .from(ges)
    .where(
      and(eq(ges.orgId, orgId), inArray(ges.id, [...new Set(rows.map((r) => r.gesId))])),
    );
  const authors = await tx
    .select({ id: medicos.id, name: medicos.name })
    .from(medicos)
    .where(
      and(
        eq(medicos.orgId, orgId),
        inArray(medicos.id, [...new Set(rows.map((r) => r.createdByMedicoId))]),
      ),
    );
  const gesOf = new Map(gesRows.map((g) => [g.id, g.name]));
  const authorOf = new Map(authors.map((a) => [a.id, a.name]));
  return rows.map((r) => ({
    id: r.id,
    companyId: r.companyId,
    gesId: r.gesId,
    gesName: gesOf.get(r.gesId) ?? null,
    vaccineName: r.vaccineName,
    requiredDoses: r.requiredDoses,
    boosterMonths: r.boosterMonths,
    basisReference: r.basisReference,
    linkedRiskDescription: r.linkedRiskDescription,
    status: r.status,
    statusLabel: REQUIREMENT_STATUS_LABELS[r.status],
    authorName: authorOf.get(r.createdByMedicoId) ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export type CompanyRequirementsView = {
  companyId: string;
  companyName: string | null;
  items: ImmunizationRequirementView[];
  gesOptions: { id: string; name: string }[];
  /** Só o coordenador do PCMSO em vigor da empresa cria, altera e retira (D8.1). */
  canManage: boolean;
};

export async function listCompanyRequirements(
  ctx: TenantContext,
  companyId: string,
): Promise<CompanyRequirementsView> {
  return actorTx(ctx, async (tx) => {
    const orgId = ctx.tenantId;
    const company = await companyTx(tx, orgId, companyId);
    const rows = await tx
      .select()
      .from(requirements)
      .where(and(eq(requirements.orgId, orgId), eq(requirements.companyId, companyId)))
      .orderBy(asc(requirements.status), asc(requirements.vaccineName));
    const gesOptions = await tx
      .select({ id: ges.id, name: ges.name })
      .from(ges)
      .where(and(eq(ges.orgId, orgId), eq(ges.companyId, companyId)))
      .orderBy(asc(ges.name));
    return {
      companyId,
      companyName: company.name,
      items: await requirementViewsTx(tx, orgId, rows),
      gesOptions,
      canManage: await isCoordinatorTx(tx, ctx, companyId),
    };
  });
}

async function findRequirementTx(tx: TenantTransaction, orgId: string, id: string) {
  const [row] = await tx
    .select()
    .from(requirements)
    .where(and(eq(requirements.orgId, orgId), eq(requirements.id, id)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

export async function getRequirement(
  ctx: TenantContext,
  id: string,
): Promise<ImmunizationRequirementView> {
  return actorTx(ctx, async (tx) => {
    const [view] = await requirementViewsTx(tx, ctx.tenantId, [
      await findRequirementTx(tx, ctx.tenantId, id),
    ]);
    return view;
  });
}

async function assertNoActiveDuplicateTx(
  tx: TenantTransaction,
  orgId: string,
  gesId: string,
  vaccineName: string,
) {
  const active = await tx
    .select({ name: requirements.vaccineName })
    .from(requirements)
    .where(
      and(
        eq(requirements.orgId, orgId),
        eq(requirements.gesId, gesId),
        eq(requirements.status, "active"),
      ),
    );
  const key = normalizeVaccineName(vaccineName);
  if (active.some((r) => normalizeVaccineName(r.name) === key))
    throw new DuplicateError("Já existe um requisito ativo desta vacina no GES.", {
      field: "vaccineName",
    });
}

/** D8.1: só o coordenador do PCMSO em vigor da empresa, em nome do próprio médico. */
export async function createRequirement(
  ctx: TenantContext,
  companyId: string,
  values: ImmunizationRequirementValues,
): Promise<ImmunizationRequirementView> {
  return auditedTenantWrite(ctx.tenantId, WRITE_EVENT, () =>
    actorTx(ctx, async (tx) => {
      const orgId = ctx.tenantId;
      await companyTx(tx, orgId, companyId);
      const { medicoId } = await assertActorIsCompanyCoordinator(tx, ctx, companyId);
      const [gesRow] = await tx
        .select({ id: ges.id })
        .from(ges)
        .where(
          and(
            eq(ges.orgId, orgId),
            eq(ges.id, values.gesId),
            eq(ges.companyId, companyId),
          ),
        )
        .limit(1);
      if (!gesRow) throw new ReferenceNotFoundError("gesId");
      await assertNoActiveDuplicateTx(tx, orgId, values.gesId, values.vaccineName);
      const [row] = await tx
        .insert(requirements)
        .values({
          orgId,
          companyId,
          gesId: values.gesId,
          vaccineName: values.vaccineName,
          requiredDoses: values.requiredDoses,
          boosterMonths: values.boosterMonths ?? null,
          basisReference: values.basisReference,
          linkedRiskDescription: values.linkedRiskDescription ?? null,
          createdByMedicoId: medicoId,
          updatedByMedicoId: medicoId,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        })
        .returning();
      const [view] = await requirementViewsTx(tx, orgId, [row]);
      return view;
    }),
  );
}

/** Esquema, referência e risco ligado; `status: "retired"` retira (definitivo, sem DELETE). */
export async function updateRequirement(
  ctx: TenantContext,
  id: string,
  values: ImmunizationRequirementUpdateValues,
): Promise<ImmunizationRequirementView> {
  return auditedTenantWrite(ctx.tenantId, WRITE_EVENT, () =>
    actorTx(ctx, async (tx) => {
      const orgId = ctx.tenantId;
      const current = await findRequirementTx(tx, orgId, id);
      const { medicoId } = await assertActorIsCompanyCoordinator(
        tx,
        ctx,
        current.companyId,
      );
      if (current.status === "retired")
        throw new ValidationError("Requisito retirado não muda: crie outro.");
      const [row] = await tx
        .update(requirements)
        .set({
          requiredDoses: values.requiredDoses,
          boosterMonths: values.boosterMonths ?? null,
          basisReference: values.basisReference,
          linkedRiskDescription: values.linkedRiskDescription ?? null,
          status: values.status,
          updatedBy: ctx.userId,
          updatedByMedicoId: medicoId,
        })
        .where(and(eq(requirements.orgId, orgId), eq(requirements.id, id)))
        .returning();
      if (!row) throw new ForbiddenError("Operação não permitida para esta empresa.");
      const [view] = await requirementViewsTx(tx, orgId, [row]);
      return view;
    }),
  );
}

function toFact(r: OccupationalImmunizationRecord): ImmunizationRecordFact {
  return {
    id: r.id,
    kind: r.kind,
    vaccineName: r.vaccineName,
    doseLabel: r.doseLabel,
    administeredOn: r.administeredOn,
    notAdministeredReason: r.notAdministeredReason,
    voidsId: r.voidsId,
    recordedAt: r.recordedAt.toISOString(),
  };
}

async function employeeTx(tx: TenantTransaction, orgId: string, employeeId: string) {
  const [row] = await tx
    .select({
      id: employees.id,
      companyId: employees.companyId,
      gesId: employees.gesId,
    })
    .from(employees)
    .where(and(eq(employees.orgId, orgId), eq(employees.id, employeeId)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

async function employeeViewTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  employee: { id: string; companyId: string; gesId: string | null },
  today: string,
): Promise<EmployeeImmunizationView> {
  const orgId = ctx.tenantId;
  const active = employee.gesId
    ? await tx
        .select()
        .from(requirements)
        .where(
          and(
            eq(requirements.orgId, orgId),
            eq(requirements.companyId, employee.companyId),
            sameGesLineage(requirements.gesId, employee.gesId),
            eq(requirements.status, "active"),
          ),
        )
        .orderBy(asc(requirements.vaccineName))
    : [];
  const [gesRow] = employee.gesId
    ? await tx
        .select({ name: ges.name })
        .from(ges)
        .where(and(eq(ges.orgId, orgId), eq(ges.id, employee.gesId)))
        .limit(1)
    : [];
  const rows = await tx
    .select()
    .from(records)
    .where(and(eq(records.orgId, orgId), eq(records.employeeId, employee.id)))
    .orderBy(desc(records.recordedAt));
  const facts = rows.map(toFact);
  const voidOf = new Map(
    rows.flatMap((r) => (r.kind === "voided" && r.voidsId ? [[r.voidsId, r]] : [])),
  );
  const recordViews: ImmunizationRecordView[] = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    vaccineName: r.vaccineName,
    doseLabel: r.doseLabel,
    doseLabelText: r.doseLabel ? doseLabelText(r.doseLabel) : null,
    administeredOn: r.administeredOn,
    evidenceType: r.evidenceType,
    evidenceLabel: r.evidenceType ? EVIDENCE_TYPE_LABELS[r.evidenceType] : null,
    notAdministeredReason: r.notAdministeredReason,
    notAdministeredLabel: r.notAdministeredReason
      ? NOT_ADMINISTERED_REASON_LABELS[r.notAdministeredReason]
      : null,
    voidsId: r.voidsId,
    voidReason: r.voidReason,
    voided: voidOf.has(r.id),
    recordedAt: r.recordedAt.toISOString(),
    canVoid: STAFF.has(ctx.role) && r.kind !== "voided" && !voidOf.has(r.id),
  }));
  return {
    employeeId: employee.id,
    companyId: employee.companyId,
    gesId: employee.gesId,
    gesName: gesRow?.name ?? null,
    situations: active.map((req) => ({
      ...deriveImmunizationSituation(
        {
          vaccineName: req.vaccineName,
          requiredDoses: req.requiredDoses,
          boosterMonths: req.boosterMonths,
        },
        facts,
        today,
      ),
      requirementId: req.id,
      vaccineName: req.vaccineName,
      basisReference: req.basisReference,
      boosterMonths: req.boosterMonths,
    })),
    records: recordViews,
    vaccineOptions: active.map((r) => r.vaccineName),
    canRecord: STAFF.has(ctx.role) && active.length > 0,
  };
}

export async function getEmployeeImmunization(
  ctx: TenantContext,
  employeeId: string,
  today: string,
): Promise<EmployeeImmunizationView> {
  return actorTx(ctx, async (tx) => {
    const employee = await employeeTx(tx, ctx.tenantId, employeeId);
    await assertCompanyModuleTx(tx, ctx.tenantId, employee.companyId, "medicine");
    return employeeViewTx(tx, ctx, employee, today);
  });
}

/**
 * Dose ou "não aplicada" (D8.2, D8.3). A vacina precisa ser um requisito ATIVO do GES atual do
 * trabalhador (nome canônico do requisito): o registro não cria vacina nova.
 */
export async function recordImmunization(
  ctx: TenantContext,
  employeeId: string,
  values: ImmunizationRecordValues,
  today: string,
): Promise<EmployeeImmunizationView> {
  return auditedTenantWrite(ctx.tenantId, WRITE_EVENT, () =>
    actorTx(ctx, async (tx) => {
      const orgId = ctx.tenantId;
      const employee = await employeeTx(tx, orgId, employeeId);
      await assertCompanyModuleTx(tx, orgId, employee.companyId, "medicine");
      const active = employee.gesId
        ? await tx
            .select({ name: requirements.vaccineName })
            .from(requirements)
            .where(
              and(
                eq(requirements.orgId, orgId),
                eq(requirements.companyId, employee.companyId),
                sameGesLineage(requirements.gesId, employee.gesId),
                eq(requirements.status, "active"),
              ),
            )
        : [];
      const key = normalizeVaccineName(values.vaccineName);
      const canonical = active.find((r) => normalizeVaccineName(r.name) === key)?.name;
      if (!canonical)
        throw new ValidationError(
          "A vacina precisa ser um requisito ativo do GES do trabalhador (definido pelo coordenador do PCMSO).",
          { vaccineName: "Vacina sem requisito ativo no GES." },
        );
      if (values.kind === "dose" && values.administeredOn > today)
        throw new ValidationError("A data da aplicação não pode ser futura.", {
          administeredOn: "Data futura.",
        });
      await tx.insert(records).values({
        orgId,
        companyId: employee.companyId,
        employeeId: employee.id,
        vaccineName: canonical,
        kind: values.kind,
        doseLabel: values.kind === "dose" ? values.doseLabel : null,
        administeredOn: values.kind === "dose" ? values.administeredOn : null,
        evidenceType: values.kind === "dose" ? values.evidenceType : null,
        notAdministeredReason: values.kind === "not_administered" ? values.reason : null,
        recordedBy: ctx.userId,
      });
      return employeeViewTx(tx, ctx, employee, today);
    }),
  );
}

/** Correção por anulação (nunca UPDATE). Anulação não se anula; um registro, uma anulação. */
export async function voidImmunizationRecord(
  ctx: TenantContext,
  recordId: string,
  values: ImmunizationVoidValues,
  today: string,
): Promise<EmployeeImmunizationView> {
  return auditedTenantWrite(ctx.tenantId, WRITE_EVENT, () =>
    actorTx(ctx, async (tx) => {
      const orgId = ctx.tenantId;
      const [target] = await tx
        .select()
        .from(records)
        .where(and(eq(records.orgId, orgId), eq(records.id, recordId)))
        .limit(1);
      if (!target) throw new NotFoundError();
      if (target.kind === "voided")
        throw new ValidationError("Uma anulação não pode ser anulada.");
      const [already] = await tx
        .select({ id: records.id })
        .from(records)
        .where(and(eq(records.orgId, orgId), eq(records.voidsId, target.id)))
        .limit(1);
      if (already) throw new DuplicateError("Este registro já foi anulado.");
      await tx.insert(records).values({
        orgId,
        companyId: target.companyId,
        employeeId: target.employeeId,
        vaccineName: target.vaccineName,
        kind: "voided",
        voidsId: target.id,
        voidReason: values.reason,
        recordedBy: ctx.userId,
      });
      const employee = await employeeTx(tx, orgId, target.employeeId);
      return employeeViewTx(tx, ctx, employee, today);
    }),
  );
}

type PendencyFacts = {
  workers: { id: string; companyId: string; gesId: string | null }[];
  reqs: OccupationalImmunizationRequirement[];
  recordsByEmployee: Map<string, ImmunizationRecordFact[]>;
};

/** Trabalhadores não desligados dos GES com requisito ativo, e os registros deles. */
async function pendencyFactsTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string | null,
): Promise<PendencyFacts> {
  const reqs = await tx
    .select({
      ...getTableColumns(requirements),
      lineageKey: gesLineageKeyOf(requirements.gesId),
    })
    .from(requirements)
    .where(
      and(
        eq(requirements.orgId, orgId),
        eq(requirements.status, "active"),
        ...(companyId ? [eq(requirements.companyId, companyId)] : []),
      ),
    );
  if (!reqs.length) return { workers: [], reqs, recordsByEmployee: new Map() };
  // Só quem conta, na própria consulta: não desligado, lotado num GES com requisito ATIVO da
  // MESMA empresa do trabalhador (o requisito aposentado e o GES de outra empresa ficam fora).
  const workers = await tx
    .select({
      id: employees.id,
      companyId: employees.companyId,
      gesId: employees.gesId,
      lineageKey: gesLineageKeyOf(employees.gesId),
    })
    .from(employees)
    .where(
      and(
        eq(employees.orgId, orgId),
        ne(employees.status, "dismissed"),
        sql`exists (
          select 1 from public.occupational_immunization_requirements r
          where r.org_id = ${orgId} and r.status = 'active'
            and public.ges_lineage_key(r.ges_id) = public.ges_lineage_key(${employees.gesId})
            and r.company_id = ${employees.companyId}
            ${companyId ? sql`and r.company_id = ${companyId}` : sql``}
        )`,
      ),
    );
  const recordsByEmployee = new Map<string, ImmunizationRecordFact[]>();
  if (workers.length) {
    const rows = await tx
      .select()
      .from(records)
      .where(
        and(
          eq(records.orgId, orgId),
          inArray(
            records.employeeId,
            workers.map((w) => w.id),
          ),
        ),
      );
    for (const r of rows)
      recordsByEmployee.set(r.employeeId, [
        ...(recordsByEmployee.get(r.employeeId) ?? []),
        toFact(r),
      ]);
  }
  return {
    workers: workers.map(({ lineageKey, ...w }) => ({
      ...w,
      gesId: alignToLineage(w.gesId, lineageKey, reqs),
    })),
    reqs,
    recordsByEmployee,
  };
}

function countFacts(facts: PendencyFacts, today: string) {
  // Os trabalhadores já vêm filtrados pela consulta (GES com requisito ativo da mesma empresa).
  return countPendenciesByGes(
    facts.workers,
    facts.reqs.map((r) => ({
      gesId: r.gesId,
      vaccineName: r.vaccineName,
      requiredDoses: r.requiredDoses,
      boosterMonths: r.boosterMonths,
    })),
    facts.recordsByEmployee,
    today,
  );
}

export type CompanyImmunizationPendencies = {
  companyId: string;
  items: (GesPendencyCount & { gesName: string | null })[];
  totals: { workersWithPendency: number; pending: number; overdue: number };
};

/** Painel por GES, sem nome (desenho 08 §9.6). */
export async function getCompanyPendencies(
  ctx: TenantContext,
  companyId: string,
  today: string,
): Promise<CompanyImmunizationPendencies> {
  return actorTx(ctx, async (tx) => {
    const orgId = ctx.tenantId;
    await companyTx(tx, orgId, companyId);
    const counts = countFacts(await pendencyFactsTx(tx, orgId, companyId), today);
    const names = counts.length
      ? await tx
          .select({ id: ges.id, name: ges.name })
          .from(ges)
          .where(
            and(
              eq(ges.orgId, orgId),
              inArray(
                ges.id,
                counts.map((c) => c.gesId),
              ),
            ),
          )
      : [];
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const items = counts
      .map((c) => ({ ...c, gesName: nameOf.get(c.gesId) ?? null }))
      .sort((a, b) => (a.gesName ?? "").localeCompare(b.gesName ?? ""));
    return {
      companyId,
      items,
      totals: {
        workersWithPendency: items.reduce((n, c) => n + c.workersWithPendency, 0),
        pending: items.reduce((n, c) => n + c.pending, 0),
        overdue: items.reduce((n, c) => n + c.overdue, 0),
      },
    };
  });
}

/**
 * Pendências de imunização para `/pending-items`: por empresa e GES, só contagens (o RH vê a
 * situação, nunca a pessoa). Só empresas com Medicina (RLS do requisito).
 */
export async function orgImmunizationPendenciesTx(
  tx: TenantTransaction,
  orgId: string,
  today: string,
): Promise<
  {
    companyId: string;
    companyName: string;
    gesId: string;
    gesName: string;
    workersWithPendency: number;
    overdue: number;
  }[]
> {
  const facts = await pendencyFactsTx(tx, orgId, null);
  const counts = countFacts(facts, today).filter((c) => c.workersWithPendency > 0);
  if (!counts.length) return [];
  const gesRows = await tx
    .select({
      id: ges.id,
      name: ges.name,
      companyId: ges.companyId,
      companyName: companies.razaoSocial,
    })
    .from(ges)
    .innerJoin(
      companies,
      and(eq(companies.id, ges.companyId), eq(companies.orgId, orgId)),
    )
    .where(
      and(
        eq(ges.orgId, orgId),
        inArray(
          ges.id,
          counts.map((c) => c.gesId),
        ),
      ),
    );
  const gesOf = new Map(gesRows.map((g) => [g.id, g]));
  return counts
    .flatMap((c) => {
      const g = gesOf.get(c.gesId);
      return g
        ? [
            {
              companyId: g.companyId,
              companyName: g.companyName ?? "Empresa",
              gesId: c.gesId,
              gesName: g.name,
              workersWithPendency: c.workersWithPendency,
              overdue: c.overdue,
            },
          ]
        : [];
    })
    .sort(
      (a, b) =>
        b.overdue - a.overdue ||
        a.companyName.localeCompare(b.companyName) ||
        a.gesName.localeCompare(b.gesName),
    );
}
