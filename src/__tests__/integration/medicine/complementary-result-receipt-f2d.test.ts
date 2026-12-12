/**
 * NOB-110 (F2d, frente 1; NR-7 7.5.19.3): complementar realizado SEM exame clínico tem o resultado
 * entregue ao trabalhador mediante recibo. Reprodução em `39935dc4` (topo da F2c): não há onde
 * registrar o complementar avulso nem a entrega do resultado. O único caminho é
 * `health_exam_procedures`, preso a um exame que exige aptidão (`aptitude NOT NULL`), ou seja,
 * aptidão declarada sem exame clínico. Dados fictícios.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

(enabled ? describe : describe.skip)(
  "F2d (reprodução): recibo de resultado de complementar sem exame clínico",
  () => {
    let admin: Sql;
    beforeAll(async () => {
      admin = adminClient();
      await admin`set client_min_messages = warning`;
      await applyMigrations(admin);
    });
    afterAll(async () => {
      await admin?.end({ timeout: 5 });
    });
    beforeEach(async () => {
      await seedPgrBase(admin);
    });

    it("há onde registrar o complementar realizado sem exame clínico", async () => {
      const [row] =
        await admin`select to_regclass('public.standalone_complementary_procedures') as t`;
      expect(row.t).not.toBeNull();
    });

    it("há onde registrar a entrega do resultado com recibo (7.5.19.3)", async () => {
      const [row] =
        await admin`select to_regclass('public.complementary_result_receipts') as t`;
      expect(row.t).not.toBeNull();
    });

    it("controle: o complementar dentro de exame exige aptidão (não serve ao caso avulso)", async () => {
      await expect(
        admin`insert into public.health_exams (org_id, employee_id, exam_type, performed_at)
          values ('org_a', ${I.employeeA}, 'periodic', '2026-09-10')`,
      ).rejects.toMatchObject({ code: "23502", column_name: "aptitude" });
    });
  },
);
