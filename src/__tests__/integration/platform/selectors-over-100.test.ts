/**
 * Resíduo F7 — tetos de 100. O "Responsável pela ação" da medida de controle e o formulário da OS
 * (funcionário e obra) liam os 100 primeiros registros e cortavam o resto sem aviso. Agora usam a
 * busca no servidor (P11). Escritório fictício com 120 funcionários e 105 obras: o 120º funcionário
 * e a 105ª obra são encontrados; a lista paginada de 100 não os alcançava. Postgres efêmero.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
const mockStaff = jest.fn();
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator", "org:admin", "org:member"]),
  requireOfficeStaff: () => mockStaff(),
}));

import {
  listEmployeesAction,
  searchEmployeeOptionsAction,
} from "@/shared/server/actions/pgr/employees";
import {
  listWorkUnitsAction,
  searchWorkUnitOptionsAction,
} from "@/shared/server/actions/pgr/work-units";
import * as serviceOrderActions from "@/shared/server/actions/safety/service-orders";

import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const pad = (n: number) => String(n).padStart(3, "0");

(shouldRun ? describe : describe.skip)("seletores com mais de 100 registros", () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    // 120 funcionários e 105 obras a mais na empresa A (nomes fictícios, CPFs sintéticos).
    await admin.unsafe(`
      insert into public.employees (org_id, company_id, full_name, cpf)
        select 'org_a', '${I.companyA}', 'Pessoa ' || lpad(g::text, 3, '0'),
               lpad((70000000000 + g)::text, 11, '0')
        from generate_series(1, 120) g;
      insert into public.work_units (org_id, company_id, name, description)
        select 'org_a', '${I.companyA}', 'Obra ' || lpad(g::text, 3, '0'), 'desc'
        from generate_series(1, 105) g;
    `);
    mockStaff.mockResolvedValue({
      userId: "u",
      tenantId: "org_a",
      role: "owner",
      plan: "pro",
    });
  });
  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });

  it("a lista de 100 não alcança todos; a busca no servidor encontra o 120º funcionário", async () => {
    const capped = await listEmployeesAction({ pageSize: 100 });
    expect(capped.ok && capped.data.total).toBeGreaterThan(100);

    // Como na medida de controle: busca na empresa do risco → o rótulo é só o nome.
    const found = await searchEmployeeOptionsAction({
      q: `Pessoa ${pad(120)}`,
      companyId: I.companyA,
    });
    expect(found.ok && found.data.items.map((o) => o.label)).toEqual([
      `Pessoa ${pad(120)}`,
    ]);
    // Sem filtro: no máximo uma página de opções, com `hasMore` (nunca corta em silêncio).
    const first = await searchEmployeeOptionsAction({ q: "" });
    expect(first.ok && first.data.hasMore).toBe(true);
  });

  it("a busca de obras encontra a 105ª; o total passa de 100", async () => {
    const capped = await listWorkUnitsAction({ pageSize: 100 });
    expect(capped.ok && capped.data.total).toBeGreaterThan(100);
    const found = await searchWorkUnitOptionsAction({ q: `Obra ${pad(105)}` });
    expect(found.ok && found.data.items.map((o) => o.label)).toEqual([
      expect.stringContaining(`Obra ${pad(105)}`),
    ]);
  });

  it("a OS não expõe mais as listas de opções com teto de 100", () => {
    expect(Object.keys(serviceOrderActions)).not.toEqual(
      expect.arrayContaining(["listEmployeeOptionsAction"]),
    );
    expect(Object.keys(serviceOrderActions)).not.toEqual(
      expect.arrayContaining(["listWorkUnitOptionsAction"]),
    );
  });
});
