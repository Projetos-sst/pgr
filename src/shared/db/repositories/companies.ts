import "server-only";

import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";

import type {
  CompanyValues,
  CompanyListItem,
  CompanyStatus,
} from "@/shared/domains/pgr/companies";
import { EntityInUseError } from "@/shared/errors/entity-in-use-error";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";
import {
  containsPattern,
  joinDescription,
  SELECT_OPTIONS_LIMIT,
  toOptionsPage,
  type CompanyOptionsQuery,
  type SelectOptionsPage,
} from "@/shared/domains/platform/select-options";

import { withOrg } from "../with-org";
import { companies, type Company } from "../schema";
import { workUnits } from "../schema/work-units";
import { ges } from "../schema/ges";
import { jobRoles } from "../schema/job-roles";
import { employees } from "../schema/employees";
import { serviceOrders } from "../schema/service-orders";
import { auditedTenantWrite } from "./audited-write";
import { isGesInventoryFkViolation, SCOPE_WITH_INVENTORY_MESSAGE } from "./ges";
import { assertScopeWithoutIssuedPgrTx } from "./pgr-issued";
import {
  isClinicalHistoryFkViolation,
  isImmunizationRecordFkViolation,
} from "./clinical-records";
import {
  companyModuleSchema,
  type CompanyModule,
} from "@/shared/domains/platform/company-modules";
import { companyModuleScope } from "../schema/module-policy";
import { companyModuleEvents, companyModules } from "../schema/company-modules";

export type ListCompaniesParams = PageParams & {
  module?: CompanyModule;
  search?: string;
  state?: string;
  status?: CompanyStatus;
};

export type CompanyDependents = {
  workUnits: number;
  ges: number;
  jobRoles: number;
  employees: number;
  /** NOB-110 (0123): OS da empresa barram a exclusão (FK RESTRICT) — aviso antes de confirmar. */
  serviceOrders: number;
};

/**
 * Inscrição (NOB-110 F6c1): com o tipo informado, grava tipo, CAEPF e CPF do empregador (este só
 * com CAEPF). Sem o tipo: na criação, CNPJ; na edição, nada muda (mantém a inscrição atual).
 */
function registrationColumns(input: CompanyValues, mode: "create" | "update") {
  if (input.registrationType === undefined)
    return mode === "create"
      ? { registrationType: "cnpj" as const, caepf: null, employerCpf: null }
      : {};
  return {
    registrationType: input.registrationType,
    caepf: input.caepf ?? null,
    employerCpf: input.registrationType === "caepf" ? (input.employerCpf ?? null) : null,
  };
}

function toCompanyColumns(input: CompanyValues, mode: "create" | "update") {
  return {
    cnpj: input.cnpj ?? null,
    ...registrationColumns(input, mode),
    razaoSocial: input.razaoSocial,
    nomeFantasia: input.nomeFantasia ?? null,
    phone: input.phone ?? null,
    email: input.email ?? null,
    cnae: input.cnae ?? null,
    mainActivity: input.mainActivity ?? null,
    riskGrade: input.riskGrade,
    logoPath: input.logoPath ?? null,
    website: input.website ?? null,
    status: input.status,
    taxClassification: input.taxClassification ?? null,
    zipCode: input.zipCode ?? null,
    street: input.street ?? null,
    number: input.number ?? null,
    complement: input.complement ?? null,
    district: input.district ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
  };
}

export async function listCompanies(
  orgId: string,
  params: ListCompaniesParams = {},
): Promise<Paginated<CompanyListItem>> {
  const { limit, offset } = resolvePageParams(params);
  const search = params.search?.trim();
  const filters: SQL[] = [eq(companies.orgId, orgId)];
  const selectedModule = companyModuleSchema.optional().parse(params.module);
  if (selectedModule)
    filters.push(companyModuleScope(companies.orgId, companies.id, selectedModule));
  if (search) {
    const term = containsPattern(search);
    filters.push(
      or(
        ilike(companies.razaoSocial, term),
        ilike(companies.cnpj, term),
        ilike(companies.caepf, term),
      )!,
    );
  }
  if (params.state) filters.push(eq(companies.state, params.state));
  if (params.status) filters.push(eq(companies.status, params.status));
  const where = and(...filters);

  // Contagens correlacionadas (Funcion./GES do #188) — derivadas na leitura, sem
  // coluna. Nomes de tabela/coluna são qualificados manualmente: o `sql` do drizzle
  // renderia `${column}` SEM prefixo de tabela, e dentro da subquery `"id"`/`"company_id"`
  // colidiriam com a própria `employees`/`ges` (correlação quebrada → sempre 0).
  const employeeCount = sql<number>`(
    select count(*)::int from "employees"
    where "employees"."company_id" = "companies"."id" and "employees"."org_id" = ${orgId}
  )`;
  const gesCount = sql<number>`(
    select count(*)::int from "ges"
    where "ges"."company_id" = "companies"."id" and "ges"."org_id" = ${orgId}
  )`;

  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select({
        id: companies.id,
        razaoSocial: companies.razaoSocial,
        pgrEnabled: companyModuleScope(companies.orgId, companies.id, "pgr"),
        medicineEnabled: companyModuleScope(companies.orgId, companies.id, "medicine"),
        cnpj: companies.cnpj,
        registrationType: companies.registrationType,
        caepf: companies.caepf,
        city: companies.city,
        state: companies.state,
        status: companies.status,
        employeeCount,
        gesCount,
      })
      .from(companies)
      .where(where)
      .orderBy(desc(companies.createdAt))
      .limit(limit)
      .offset(offset);
    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(companies)
      .where(where);
    return { rows, total };
  });
}

export type CompanyOption = {
  id: string;
  razaoSocial: string;
  zipCode: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
};

export async function listCompanyOptions(
  orgId: string,
  requestedModule?: CompanyModule,
): Promise<CompanyOption[]> {
  const selectedModule = companyModuleSchema.optional().parse(requestedModule);
  return withOrg(orgId, (tx) =>
    tx
      .select({
        id: companies.id,
        razaoSocial: companies.razaoSocial,
        zipCode: companies.zipCode,
        street: companies.street,
        number: companies.number,
        complement: companies.complement,
        district: companies.district,
        city: companies.city,
        state: companies.state,
      })
      .from(companies)
      .where(
        and(
          eq(companies.orgId, orgId),
          selectedModule
            ? companyModuleScope(companies.orgId, companies.id, selectedModule)
            : undefined,
        ),
      )
      .orderBy(companies.razaoSocial),
  );
}

/**
 * Seletor de empresa com busca (F8 · P11): razão social, nome fantasia ou CNPJ, no máximo
 * `SELECT_OPTIONS_LIMIT` + `hasMore`. `module` só restringe às empresas com o serviço; o
 * escopo do colaborador vem da RLS (`app.current_actor`), como na listagem.
 */
export async function searchCompanyOptions(
  orgId: string,
  query: CompanyOptionsQuery,
): Promise<SelectOptionsPage> {
  const filters: SQL[] = [eq(companies.orgId, orgId)];
  if (query.module)
    filters.push(companyModuleScope(companies.orgId, companies.id, query.module));
  if (query.id) filters.push(eq(companies.id, query.id));
  if (query.q) {
    const term = containsPattern(query.q);
    filters.push(
      or(
        ilike(companies.razaoSocial, term),
        ilike(companies.nomeFantasia, term),
        ilike(companies.cnpj, term),
      )!,
    );
  }
  const rows = await withOrg(orgId, (tx) =>
    tx
      .select({
        id: companies.id,
        razaoSocial: companies.razaoSocial,
        nomeFantasia: companies.nomeFantasia,
        city: companies.city,
        state: companies.state,
      })
      .from(companies)
      .where(and(...filters))
      .orderBy(asc(companies.razaoSocial), asc(companies.id))
      .limit(SELECT_OPTIONS_LIMIT + 1),
  );
  return toOptionsPage(rows, (row) => ({
    value: row.id,
    label: row.razaoSocial,
    description: joinDescription(
      row.nomeFantasia,
      row.city && row.state ? `${row.city}/${row.state}` : row.city,
    ),
  }));
}

export async function getCompanyById(orgId: string, id: string): Promise<Company | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(companies)
      .where(and(eq(companies.orgId, orgId), eq(companies.id, id)))
      .limit(1);
    return row ?? null;
  });
}

/** Serviços habilitados no próprio cadastro (só owner; o core confere o papel e o banco também). */
export type InitialModuleActivation = {
  actor: string;
  modules: CompanyModule[];
  reason: string;
};

export async function createCompany(
  orgId: string,
  input: CompanyValues,
  activation?: InitialModuleActivation,
): Promise<Company> {
  return auditedTenantWrite(orgId, "pgr.companies.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      const [row] = await tx
        .insert(companies)
        .values({ orgId, ...toCompanyColumns(input, "create") })
        .returning();
      if (activation?.modules.length) {
        // Mesma transação da empresa: falha nos serviços ou no histórico desfaz o cadastro.
        // O ator vai explícito, como em `setCompanyModule` (policies de owner e `changed_by`).
        await tx.execute(
          sql`select set_config('app.current_actor', ${activation.actor}, true)`,
        );
        await tx.insert(companyModules).values(
          activation.modules.map((module) => ({
            orgId,
            companyId: row.id,
            module,
            enabled: true,
          })),
        );
        await tx.insert(companyModuleEvents).values(
          activation.modules.map((module) => ({
            orgId,
            companyId: row.id,
            module,
            previousEnabled: false,
            enabled: true,
            changedBy: activation.actor,
            reason: activation.reason,
          })),
        );
      }
      return row;
    }),
  );
}

export async function updateCompany(
  orgId: string,
  id: string,
  input: CompanyValues,
): Promise<Company | null> {
  return auditedTenantWrite(orgId, "pgr.companies.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      const [row] = await tx
        .update(companies)
        .set({ ...toCompanyColumns(input, "update"), updatedAt: new Date() })
        .where(and(eq(companies.orgId, orgId), eq(companies.id, id)))
        .returning();
      return row ?? null;
    }),
  );
}

/** Mensagem genérica: não revela qual registro de saúde existe (NOB-110, F2a). */
export const COMPANY_WITH_HEALTH_HISTORY_MESSAGE =
  "Empresa com histórico de saúde registrado (exames, ASO, afastamentos, acidentes ou prontuário) não é excluída: os registros ficam sob guarda (NR-7 7.6.1.1). Altere a situação da empresa para inativa.";

/** NOB-110 (F6c2): registros de imunização (dado de saúde) barram a cascata da empresa. */
export const COMPANY_WITH_IMMUNIZATION_RECORDS_MESSAGE =
  "Empresa com registros de imunização de trabalhadores (dado de saúde) não é excluída: os registros ficam sob guarda (NR-7 7.6.1.1). Altere a situação da empresa para inativa.";

/** NOB-110 (0123): OS são registro emitido (a assinada é imutável); a empresa é inativada. */
export const COMPANY_WITH_SERVICE_ORDERS_MESSAGE =
  "Empresa com ordens de serviço registradas não é excluída: as OS ficam como registro emitido. Altere a situação da empresa para inativa.";

const SERVICE_ORDERS_COMPANY_FK = "fk_service_orders_company";

function isServiceOrderCompanyFkViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    if (typeof current === "object" && current !== null && "code" in current) {
      const pg = current as { code: unknown; constraint_name?: unknown };
      if (pg.code === "23503" && pg.constraint_name === SERVICE_ORDERS_COMPANY_FK)
        return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export async function deleteCompany(orgId: string, id: string): Promise<boolean> {
  return auditedTenantWrite(orgId, "pgr.companies.write_rejected", async () => {
    try {
      return await withOrg(orgId, async (tx) => {
        await assertScopeWithoutIssuedPgrTx(tx, orgId, { companyId: id });
        const rows = await tx
          .delete(companies)
          .where(and(eq(companies.orgId, orgId), eq(companies.id, id)))
          .returning({ id: companies.id });
        return rows.length > 0;
      });
    } catch (error) {
      // Histórico de saúde (exames, ASO, afastamentos, acidentes, prontuário...) barra a cascata
      // pela FK RESTRICT (NR-7 7.6.1.1; 0108).
      if (isImmunizationRecordFkViolation(error))
        throw new EntityInUseError(COMPANY_WITH_IMMUNIZATION_RECORDS_MESSAGE);
      if (isClinicalHistoryFkViolation(error))
        throw new EntityInUseError(COMPANY_WITH_HEALTH_HISTORY_MESSAGE);
      if (isServiceOrderCompanyFkViolation(error))
        throw new EntityInUseError(COMPANY_WITH_SERVICE_ORDERS_MESSAGE);
      if (isGesInventoryFkViolation(error))
        throw new EntityInUseError(SCOPE_WITH_INVENTORY_MESSAGE);
      throw error;
    }
  });
}

export async function countCompanyDependents(
  orgId: string,
  id: string,
): Promise<CompanyDependents> {
  return withOrg(orgId, async (tx) => {
    const countFor = async (
      table:
        | typeof workUnits
        | typeof ges
        | typeof jobRoles
        | typeof employees
        | typeof serviceOrders,
    ): Promise<number> => {
      const [{ total }] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(table)
        .where(and(eq(table.orgId, orgId), eq(table.companyId, id)));
      return total;
    };
    return {
      workUnits: await countFor(workUnits),
      ges: await countFor(ges),
      jobRoles: await countFor(jobRoles),
      employees: await countFor(employees),
      // Sob o escopo do ator; a FK RESTRICT barra a exclusão mesmo com OS fora do escopo dele.
      serviceOrders: await countFor(serviceOrders),
    };
  });
}
