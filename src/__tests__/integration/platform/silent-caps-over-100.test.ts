/**
 * Resíduo F7 — os três tetos de 100 que cortavam em silêncio:
 *  - funcionários expostos do GES (lista) → paginada com total;
 *  - estoque com saldo na entrega de EPI (seleção em tabela) → paginada com total + "Carregar mais";
 *  - GES do PGR (seleção) → busca no servidor por empresa (P11).
 * Escritório fictício com 130 funcionários no GES A, 130 itens de estoque com saldo e 130 GES na
 * empresa A: a leitura página a página alcança TODOS, sem repetir nenhum, e a busca acha o 125º GES.
 * Postgres efêmero.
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

import { listEmployeesAction } from "@/shared/server/actions/pgr/employees";
import { listEpiStockAction } from "@/shared/server/actions/pgr/epi-stock";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";
import { PAGE_SIZE_DEFAULT } from "@/shared/pagination";

import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const pad = (n: number) => String(n).padStart(3, "0");

/** Lê todas as páginas como a tela faz (página a página, tamanho padrão). */
async function readAllPages<T extends { id: string }>(
  read: (page: number) => Promise<{ ok: boolean; data?: { rows: T[]; total: number } }>,
): Promise<{ ids: string[]; total: number; pages: number }> {
  const ids: string[] = [];
  let total = 0;
  let pages = 0;
  for (let page = 1; ; page += 1) {
    const result = await read(page);
    if (!result.ok || !result.data) throw new Error(`falha na página ${page}`);
    total = result.data.total;
    pages = page;
    ids.push(...result.data.rows.map((row) => row.id));
    if (page * PAGE_SIZE_DEFAULT >= total) break;
  }
  return { ids, total, pages };
}

(shouldRun ? describe : describe.skip)(
  "tetos silenciosos com mais de 100 registros",
  () => {
    let admin: ReturnType<typeof postgres>;

    beforeAll(async () => {
      admin = adminClient();
      await applyMigrations(admin);
      await seedPgrBase(admin);
      // Tudo na mesma transação: mesmo `created_at` — a paginação precisa do desempate por id.
      await admin.unsafe(`
      insert into public.employees (org_id, company_id, ges_id, full_name, cpf)
        select 'org_a', '${I.companyA}', '${I.gesA}', 'Exposto ' || lpad(g::text, 3, '0'),
               lpad((71000000000 + g)::text, 11, '0')
        from generate_series(1, 130) g;
      insert into public.epi_catalog (org_id, type, category_id, name)
        select 'org_a', 'epi', '${I.categoryA}', 'Luva ' || lpad(g::text, 3, '0')
        from generate_series(1, 130) g;
      insert into public.epi_stock (org_id, catalog_id, balance, min_quantity)
        select 'org_a', c.id, 5, 1 from public.epi_catalog c
        where c.org_id = 'org_a' and c.name like 'Luva %';
      insert into public.ges (org_id, company_id, work_unit_id, name)
        select 'org_a', '${I.companyA}', '${I.workUnitA}', 'Setor ' || lpad(g::text, 3, '0')
        from generate_series(1, 130) g;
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

    it("funcionários expostos do GES: as páginas alcançam os 130, sem repetir", async () => {
      const { ids, total, pages } = await readAllPages((page) =>
        listEmployeesAction({ gesId: I.gesA, page, pageSize: PAGE_SIZE_DEFAULT }),
      );
      expect(total).toBeGreaterThanOrEqual(130);
      expect(pages).toBeGreaterThan(5);
      expect(ids).toHaveLength(total);
      expect(new Set(ids).size).toBe(total);
    });

    it("estoque com saldo da entrega de EPI: as páginas alcançam os 130, sem repetir", async () => {
      const { ids, total } = await readAllPages((page) =>
        listEpiStockAction({ withBalanceOnly: true, page, pageSize: PAGE_SIZE_DEFAULT }),
      );
      expect(total).toBeGreaterThan(130);
      expect(ids).toHaveLength(total);
      expect(new Set(ids).size).toBe(total);
      const [{ id: lastLuva }] = await admin<{ id: string }[]>`
      select s.id from public.epi_stock s
      join public.epi_catalog c on c.id = s.catalog_id
      where c.name = ${`Luva ${pad(130)}`}
    `;
      expect(ids).toContain(lastLuva);
    });

    it("GES do PGR: a busca na empresa acha o 125º GES (a lista de 100 não alcançava)", async () => {
      const found = await searchGesOptionsAction({
        q: `Setor ${pad(125)}`,
        companyId: I.companyA,
      });
      expect(found.ok && found.data.items.map((o) => o.label)).toEqual([
        `Setor ${pad(125)}`,
      ]);
      // Sem texto: uma página de opções e o aviso de que há mais (nunca corta em silêncio).
      const first = await searchGesOptionsAction({ q: "", companyId: I.companyA });
      expect(first.ok && first.data.hasMore).toBe(true);
      // Outra empresa não vê os GES da empresa A.
      const other = await searchGesOptionsAction({
        q: `Setor ${pad(125)}`,
        companyId: I.companyB,
      });
      expect(other.ok && other.data.items).toEqual([]);
    });
  },
);
