/**
 * F8 · P11 — Seletor com busca contra Postgres efêmero, pelo papel de runtime: as Actions
 * `search*Options` (empresa, funcionário, GES, unidade, risco, veículo) respeitam o tenant
 * e o escopo do colaborador; o contexto (`companyId`, `workUnitId`, `gesId`) só restringe;
 * `%` e `_` digitados são literais; o resultado para em 20 com `hasMore`; o seletor de
 * funcionário nunca devolve CPF; e a listagem REST com `?q=` espelha a Action.
 * Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

const mockStaff = jest.fn();
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator", "org:admin", "org:member"]),
  requireOfficeStaff: () => mockStaff(),
}));

import { GET as companiesRoute } from "@/app/api/v1/companies/route";
import { GET as employeesRoute } from "@/app/api/v1/employees/route";
import { GET as gesRoute } from "@/app/api/v1/ges/route";
import { GET as incidentsRoute } from "@/app/api/v1/incidents/route";
import { GET as risksRoute } from "@/app/api/v1/risks/route";
import { GET as vehiclesRoute } from "@/app/api/v1/vehicles/route";
import { GET as workUnitsRoute } from "@/app/api/v1/work-units/route";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type { SelectOptionsPage } from "@/shared/domains/platform/select-options";
import { searchVehicleOptionsAction } from "@/shared/server/actions/inspections/vehicles";
import { searchCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { searchEmployeeOptionsAction } from "@/shared/server/actions/pgr/employees";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";
import { searchRiskOptionsAction } from "@/shared/server/actions/pgr/risks";
import { searchIncidentOptionsAction } from "@/shared/server/actions/safety/accidents";
import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";
import type { ActionResult } from "@/shared/server/result";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const VEHICLE_A = "11111111-1111-1111-1111-1111111111f1";
const VEHICLE_A2 = "33333333-3333-3333-3333-3333333333f1";
const VEHICLE_B = "22222222-2222-2222-2222-2222222222f1";
const INCIDENT_A = "11111111-1111-1111-1111-1111111111e1";
const INCIDENT_A2 = "33333333-3333-3333-3333-3333333333e1";
const INCIDENT_B = "22222222-2222-2222-2222-2222222222e1";

function ctx(userId: string, role: string, tenantId = "org_a"): TenantContext {
  return { userId, tenantId, role, plan: "pro" };
}

const OWNER = ctx(X.owner, "owner");
const SCOPED = ctx(X.scoped, "collaborator");
const OWNER_B = ctx("select-owner-b", "owner", "org_b");

function data<T>(result: ActionResult<T>): T {
  if (!result.ok) throw new Error(`Action falhou: ${result.error.code}`);
  return result.data;
}
const values = (page: SelectOptionsPage) => page.items.map((item) => item.value).sort();
const labels = (page: SelectOptionsPage) => page.items.map((item) => item.label);

async function as<T>(c: TenantContext, fn: () => Promise<ActionResult<T>>): Promise<T> {
  mockStaff.mockResolvedValue(c);
  return data(await fn());
}

function restRequest(path: string, user: string, role: string, tenant = "org_a") {
  return new NextRequest(`http://localhost/api/v1/${path}`, {
    headers: { "x-dev-tenant": tenant, "x-dev-user": user, "x-dev-role": role },
  });
}

(shouldRun ? describe : describe.skip)("Seletor com busca — Actions e REST ?q=", () => {
  let admin: ReturnType<typeof postgres>;
  const oldEnv = { ...process.env };

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by) values
      ('org_a', ${X.scoped}, ${I.companyA}, null, 'safety', ${X.owner})`;
    // Curingas literais: só "100% Ruído" tem "%"; só "Setor_1" tem "_".
    await admin`insert into ges (org_id, company_id, work_unit_id, name) values
      ('org_a', ${I.companyA}, ${I.workUnitA}, '100% Ruído'),
      ('org_a', ${I.companyA}, ${I.workUnitA}, 'Setor_1'),
      ('org_a', ${I.companyA}, ${I.workUnitA}, 'SetorX1')`;
    // 25 funcionários fictícios na empresa A: o limite é 20, com `hasMore`.
    await admin.unsafe(`
      insert into employees (org_id, company_id, full_name, cpf, registration)
      select 'org_a', '${I.companyA}', 'Lote ' || lpad(n::text, 2, '0'),
             lpad((90000000000 + n)::text, 11, '0'), 'M' || n
      from generate_series(1, 25) as n`);
    await admin`insert into vehicles (id, org_id, plate, brand, model, company_id) values
      (${VEHICLE_A}, 'org_a', 'ABC1D23', 'Fiat', 'Strada', ${I.companyA}),
      (${VEHICLE_A2}, 'org_a', 'XYZ9K87', 'VW', 'Saveiro', ${X.companyA2}),
      (${VEHICLE_B}, 'org_b', 'BBB2B22', 'Ford', 'Ranger', ${I.companyB})`;
    // §18: incidentes (dado de saúde P0). A descrição e o funcionário nunca entram na busca
    // nem no rótulo; só nº, tipo, data, empresa, local e área.
    await admin`insert into accidents (id, org_id, number, company_id, employee_id,
        occurred_at, type, category, severity, location, responsible_area, description) values
      (${INCIDENT_A}, 'org_a', 7, ${I.companyA}, ${I.employeeA}, '2026-03-11T01:00:00Z',
        'typical', 'with_leave', 'minor', 'Galpão 50%', 'Manutenção', 'Fratura exposta'),
      (${INCIDENT_A2}, 'org_a', 8, ${X.companyA2}, null, '2026-04-02T12:00:00Z',
        'commute', 'without_leave', 'no_injury', 'Portaria', null, null),
      (${INCIDENT_B}, 'org_b', 7, ${I.companyB}, null, '2026-03-10T12:00:00Z',
        'typical', 'without_leave', 'minor', 'Galpão B', null, null)`;
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });

  afterAll(async () => {
    process.env = oldEnv;
    await admin?.end({ timeout: 5 });
  });

  it("tenant: cada escritório só vê as próprias empresas, inclusive pelo id", async () => {
    const a = await as(OWNER, () => searchCompanyOptionsAction({ q: "" }));
    // A ordem segue a collation do banco; aqui só o conjunto importa.
    expect(labels(a).sort()).toEqual(["A Ltda", "A2 Ltda"]);
    const b = await as(OWNER_B, () => searchCompanyOptionsAction({}));
    expect(values(b)).toEqual([I.companyB]);
    // O id de outro tenant não resolve rótulo nenhum.
    const foreign = await as(OWNER, () => searchCompanyOptionsAction({ id: I.companyB }));
    expect(foreign).toEqual({ items: [], hasMore: false });
  });

  it("escopo: o colaborador restrito à empresa A não vê nada da A2, em nenhum seletor", async () => {
    const companies = await as(SCOPED, () => searchCompanyOptionsAction({}));
    expect(values(companies)).toEqual([I.companyA]);
    const ges = await as(SCOPED, () => searchGesOptionsAction({ q: "GES" }));
    expect(values(ges)).toEqual([I.gesA, X.gesA_2].sort());
    const units = await as(SCOPED, () => searchWorkUnitOptionsAction({}));
    expect(values(units)).toEqual([I.workUnitA, X.workUnitA_2].sort());
    const risks = await as(SCOPED, () => searchRiskOptionsAction({}));
    expect(values(risks)).toEqual([I.riskA]);
    const vehicles = await as(SCOPED, () => searchVehicleOptionsAction({}));
    expect(values(vehicles)).toEqual([VEHICLE_A]);
    const employees = await as(SCOPED, () => searchEmployeeOptionsAction({ q: "Func" }));
    expect(values(employees)).toEqual([I.employeeA]);
  });

  it("contexto só restringe: pedir a empresa A2 não amplia o escopo do colaborador", async () => {
    for (const search of [
      () => searchGesOptionsAction({ companyId: X.companyA2 }),
      () => searchWorkUnitOptionsAction({ companyId: X.companyA2 }),
      () => searchEmployeeOptionsAction({ companyId: X.companyA2 }),
      () => searchRiskOptionsAction({ companyId: X.companyA2 }),
      () => searchVehicleOptionsAction({ companyId: X.companyA2 }),
      () => searchCompanyOptionsAction({ id: X.companyA2 }),
    ]) {
      expect(await as(SCOPED, search)).toEqual({ items: [], hasMore: false });
    }
  });

  it("contexto: GES de outra empresa nunca aparece no seletor de uma empresa", async () => {
    const ofA = await as(OWNER, () =>
      searchGesOptionsAction({ q: "GES", companyId: I.companyA }),
    );
    expect(values(ofA)).toEqual([I.gesA, X.gesA_2].sort());
    const ofA2 = await as(OWNER, () =>
      searchGesOptionsAction({ companyId: X.companyA2 }),
    );
    expect(values(ofA2)).toEqual([X.gesA2]);
    const ofUnit = await as(OWNER, () =>
      searchGesOptionsAction({ q: "GES", workUnitId: X.workUnitA_2 }),
    );
    expect(values(ofUnit)).toEqual([X.gesA_2]);
    // O GES de A2 pelo id, mas pedido no contexto da empresa A: nada.
    const crossed = await as(OWNER, () =>
      searchGesOptionsAction({ id: X.gesA2, companyId: I.companyA }),
    );
    expect(crossed.items).toEqual([]);
    const unitsOfA2 = await as(OWNER, () =>
      searchWorkUnitOptionsAction({ companyId: X.companyA2 }),
    );
    expect(values(unitsOfA2)).toEqual([X.workUnitA2]);
    const risksOfGes = await as(OWNER, () => searchRiskOptionsAction({ gesId: X.gesA2 }));
    expect(values(risksOfGes)).toEqual([X.riskA2]);
  });

  it("o valor pré-selecionado resolve o rótulo pelo id (edição, ?companyId=)", async () => {
    const one = await as(OWNER, () => searchGesOptionsAction({ id: I.gesA }));
    expect(one.items).toEqual([{ value: I.gesA, label: "GES A", description: "WU A" }]);
  });

  it("% e _ digitados são literais, nunca curingas", async () => {
    const percent = await as(OWNER, () => searchGesOptionsAction({ q: "%" }));
    expect(labels(percent)).toEqual(["100% Ruído"]);
    const underscore = await as(OWNER, () => searchGesOptionsAction({ q: "_" }));
    expect(labels(underscore)).toEqual(["Setor_1"]);
    const exact = await as(OWNER, () => searchGesOptionsAction({ q: "Setor_1" }));
    expect(labels(exact)).toEqual(["Setor_1"]);
    const caseInsensitive = await as(OWNER, () => searchGesOptionsAction({ q: "setor" }));
    expect(labels(caseInsensitive).sort()).toEqual(["SetorX1", "Setor_1"]);
  });

  it("para em 20, em ordem alfabética, e avisa que há mais", async () => {
    const page = await as(OWNER, () => searchEmployeeOptionsAction({ q: "Lote" }));
    expect(page.items).toHaveLength(20);
    expect(page.hasMore).toBe(true);
    expect(page.items[0]).toEqual(
      // Sem empresa no contexto, o rótulo leva a empresa (homônimos; revisão P3). Nunca o CPF.
      expect.objectContaining({ label: "Lote 01 — A Ltda", description: "Matrícula M1" }),
    );
    expect(labels(page)).toEqual([...labels(page)].sort());
    const narrowed = await as(OWNER, () => searchEmployeeOptionsAction({ q: "Lote 2" }));
    expect(labels(narrowed)).toEqual(
      ["Lote 20", "Lote 21", "Lote 22", "Lote 23", "Lote 24", "Lote 25"].map(
        (name) => `${name} — A Ltda`,
      ),
    );
    expect(narrowed.hasMore).toBe(false);
    const byRegistration = await as(OWNER, () =>
      searchEmployeeOptionsAction({ q: "M25" }),
    );
    expect(labels(byRegistration)).toEqual(["Lote 25 — A Ltda"]);
    // Restrito a uma empresa, o nome basta.
    const inCompany = await as(OWNER, () =>
      searchEmployeeOptionsAction({ q: "M25", companyId: I.companyA }),
    );
    expect(labels(inCompany)).toEqual(["Lote 25"]);
  });

  it("sigilo: o seletor de funcionário mostra nome, matrícula e função; nunca o CPF", async () => {
    const page = await as(OWNER, () =>
      searchEmployeeOptionsAction({ q: "Func A", companyId: I.companyA }),
    );
    expect(page.items).toEqual([
      { value: I.employeeA, label: "Func A", description: "Pedreiro" },
    ]);
    const all = await as(OWNER, () => searchEmployeeOptionsAction({ q: "" }));
    const payload = JSON.stringify(all);
    expect(payload).not.toContain("12345678901");
    expect(payload).not.toMatch(/9000000000\d/);
    expect(Object.keys(all.items[0]!).sort()).toEqual(["description", "label", "value"]);
    // Busca por CPF não encontra ninguém (o CPF não é campo de busca).
    const byCpf = await as(OWNER, () =>
      searchEmployeeOptionsAction({ q: "12345678901" }),
    );
    expect(byCpf.items).toEqual([]);
  });

  it("entrada inválida → VALIDATION, sem consultar nada", async () => {
    mockStaff.mockResolvedValue(OWNER);
    const result = await searchGesOptionsAction({ companyId: "nao-e-uuid" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VALIDATION");
  });

  it("incidentes (§18): tenant, escopo, contexto, ordem pelo nº mais recente e rótulo seguro", async () => {
    const all = await as(OWNER, () => searchIncidentOptionsAction({ q: "" }));
    // Do nº mais recente para o mais antigo (o seed de escopo já tem INC-0001 e INC-0002).
    expect(all.items.map((item) => item.value)).toEqual([
      INCIDENT_A2,
      INCIDENT_A,
      X.accidentA2,
      X.accidentA,
    ]);
    expect(all.items[1]).toEqual({
      value: INCIDENT_A,
      // 22h de 10/03 em São Paulo = 01h de 11/03 em UTC: a data do rótulo é a de SP.
      label: "INC-0007 · Típico — 2026-03-10",
      description: "A Ltda · Galpão 50%",
    });
    const payload = JSON.stringify(all);
    expect(payload).not.toContain("Fratura");
    expect(payload).not.toContain("Func A");
    const scoped = await as(SCOPED, () => searchIncidentOptionsAction({}));
    expect(values(scoped)).toEqual([INCIDENT_A, X.accidentA].sort());
    expect(
      await as(SCOPED, () => searchIncidentOptionsAction({ companyId: X.companyA2 })),
    ).toEqual({ items: [], hasMore: false });
    const ofA2 = await as(OWNER, () =>
      searchIncidentOptionsAction({ companyId: X.companyA2 }),
    );
    expect(values(ofA2)).toEqual([INCIDENT_A2, X.accidentA2].sort());
    const b = await as(OWNER_B, () => searchIncidentOptionsAction({}));
    expect(values(b)).toEqual([INCIDENT_B]);
    expect(
      await as(OWNER, () => searchIncidentOptionsAction({ id: INCIDENT_B })),
    ).toEqual({ items: [], hasMore: false });
  });

  it("incidentes (§18): busca por nº, local e área; % literal; nunca pela descrição", async () => {
    const search = (q: string) => as(OWNER, () => searchIncidentOptionsAction({ q }));
    expect(values(await search("INC-0007"))).toEqual([INCIDENT_A]);
    expect(values(await search("8"))).toEqual([INCIDENT_A2]);
    expect(values(await search("portaria"))).toEqual([INCIDENT_A2]);
    expect(values(await search("Manuten"))).toEqual([INCIDENT_A]);
    expect(values(await search("%"))).toEqual([INCIDENT_A]);
    expect((await search("Fratura")).items).toEqual([]);
    const invalid = await (async () => {
      mockStaff.mockResolvedValue(OWNER);
      return searchIncidentOptionsAction({ companyId: "nao-e-uuid" });
    })();
    expect(invalid.ok).toBe(false);
  });

  it("REST: GET ?q= espelha a Action, para o owner e para o colaborador com escopo", async () => {
    const cases: [
      (req: NextRequest) => Promise<Response>,
      string,
      () => Promise<ActionResult<SelectOptionsPage>>,
    ][] = [
      [companiesRoute, "companies?q=", () => searchCompanyOptionsAction({ q: "" })],
      [
        employeesRoute,
        `employees?q=Lote&companyId=${I.companyA}`,
        () => searchEmployeeOptionsAction({ q: "Lote", companyId: I.companyA }),
      ],
      [
        gesRoute,
        `ges?q=GES&companyId=${I.companyA}`,
        () => searchGesOptionsAction({ q: "GES", companyId: I.companyA }),
      ],
      [workUnitsRoute, "work-units?q=WU", () => searchWorkUnitOptionsAction({ q: "WU" })],
      [risksRoute, "risks?q=", () => searchRiskOptionsAction({ q: "" })],
      [vehiclesRoute, "vehicles?q=", () => searchVehicleOptionsAction({ q: "" })],
      [incidentsRoute, "incidents?q=", () => searchIncidentOptionsAction({ q: "" })],
      [
        incidentsRoute,
        `incidents?q=INC&companyId=${I.companyA}`,
        () => searchIncidentOptionsAction({ q: "INC", companyId: I.companyA }),
      ],
    ];
    for (const user of [OWNER, SCOPED]) {
      for (const [route, path, action] of cases) {
        const res = await route(restRequest(path, user.userId, user.role));
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual(await as(user, action));
      }
    }
  });

  it("REST: sem q a listagem segue paginada; q inválido → 422; client → 403; outro tenant isolado", async () => {
    const list = await gesRoute(restRequest("ges", X.owner, "owner"));
    expect(await list.json()).toEqual(
      expect.objectContaining({ rows: expect.any(Array), total: expect.any(Number) }),
    );
    const invalid = await gesRoute(restRequest("ges?q=x&companyId=1", X.owner, "owner"));
    expect(invalid.status).toBe(422);
    const client = await gesRoute(restRequest("ges?q=", X.representative, "client"));
    expect(client.status).toBe(403);
    // Incidente é dado de saúde (P0): o modo seletor também barra `client`.
    const clientIncidents = await incidentsRoute(
      restRequest("incidents?q=", X.representative, "client"),
    );
    expect(clientIncidents.status).toBe(403);
    const foreign = await gesRoute(
      restRequest(`ges?q=&id=${I.gesA}`, "select-owner-b", "owner", "org_b"),
    );
    expect(await foreign.json()).toEqual({ items: [], hasMore: false });
  });

  it("REST: ?q=&module=pgr aplica o mesmo filtro de serviço da listagem sem q", async () => {
    // A2 sem PGR ativo: o funcionário dela some do seletor e da listagem com module=pgr.
    await admin`update company_modules set enabled = false
      where org_id = 'org_a' and company_id = ${X.companyA2} and module = 'pgr'`;
    try {
      const ids = async (path: string) => {
        const res = await employeesRoute(restRequest(path, X.owner, "owner"));
        expect(res.status).toBe(200);
        return values(await res.json());
      };
      expect(await ids("employees?q=Func")).toContain(X.employeeA2);
      const scoped = await ids("employees?q=Func&module=pgr");
      expect(scoped).not.toContain(X.employeeA2);
      expect(scoped).toContain(I.employeeA);
      const list = await employeesRoute(
        restRequest("employees?module=pgr&search=Func", X.owner, "owner"),
      );
      const listIds = (await list.json()).rows.map((row: { id: string }) => row.id);
      expect(listIds).not.toContain(X.employeeA2);
      expect(listIds).toContain(I.employeeA);
      // Mesmo filtro na Action, e módulo desconhecido → 422 (como a listagem).
      expect(
        values(
          await as(OWNER, () =>
            searchEmployeeOptionsAction({ q: "Func", module: "pgr" }),
          ),
        ),
      ).not.toContain(X.employeeA2);
      const invalid = await employeesRoute(
        restRequest("employees?q=&module=xyz", X.owner, "owner"),
      );
      expect(invalid.status).toBe(422);
    } finally {
      await admin`update company_modules set enabled = true
        where org_id = 'org_a' and company_id = ${X.companyA2} and module = 'pgr'`;
    }
  });
});
