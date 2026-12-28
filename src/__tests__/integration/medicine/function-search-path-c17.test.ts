/**
 * NOB-110 (auditoria C-17/M-07): toda função da pilha da Medicina tem `search_path` fixo, inclusive
 * a guarda de revogação de dispensa (0097), redefinida na 0107 sem mudar a regra (a regra segue
 * coberta pelos testes de dispensa). Toda SECURITY DEFINER com EXECUTE para o app_runtime confere
 * o tenant (M-01, testes próprios). Postgres efêmero.
 */
import type postgres from "postgres";
import { adminClient, applyMigrations } from "../_helpers/db";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

(enabled ? describe : describe.skip)(
  "C-17: search_path fixo nas funções da Medicina",
  () => {
    let admin: ReturnType<typeof postgres>;
    beforeAll(async () => {
      admin = adminClient();
      await admin`set client_min_messages = warning`;
      await applyMigrations(admin);
    });
    afterAll(async () => {
      await admin?.end({ timeout: 5 });
    });

    it("aso_procedure_waivers_revoke_guard: SECURITY INVOKER com search_path = public, pg_temp", async () => {
      const [fn] = await admin`select prosecdef, proconfig from pg_proc
      where proname = 'aso_procedure_waivers_revoke_guard' and pronamespace = 'public'::regnamespace`;
      expect(fn).toEqual({
        prosecdef: false,
        proconfig: ["search_path=public, pg_temp"],
      });
    });

    it("nenhuma SECURITY DEFINER do schema public sem search_path fixo", async () => {
      const loose = await admin`select proname from pg_proc
      where pronamespace = 'public'::regnamespace and prosecdef
        and not exists (select 1 from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%')
      order by 1`;
      expect(loose).toEqual([]);
    });
  },
);
