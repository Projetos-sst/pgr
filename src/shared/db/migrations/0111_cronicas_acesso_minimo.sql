-- Custom (NOB-110, F2c, frente 4; D4.1): janela do examinador para as condições crônicas, em dias
-- de calendário de São Paulo. Valor único, trocável por migration; o app espelha o número só para a
-- mensagem (CHRONIC_EXAMINER_WINDOW_DAYS, com teste de contrato TS x SQL).
CREATE OR REPLACE FUNCTION public.chronic_examiner_window_days()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $fn$ SELECT 30 $fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.chronic_examiner_window_days() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.chronic_examiner_window_days() TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, F2c, frente 4; D4.1, D4.2): profissionais da conta da sessão com acesso às
-- condições crônicas do trabalhador na empresa (mínimo privilégio). Ler e gravar têm o mesmo
-- escopo. Entre os profissionais com identidade verificada da conta (actor_clinical_medico_ids,
-- NOB-158), vale:
-- - examinador de exame NÃO anulado (0108) do trabalhador nesta empresa, realizado nos últimos
--   chronic_examiner_window_days() dias (performed_at >= hoje em São Paulo - janela: o dia 30 entra,
--   o 31 não). Exame antigo não dá mais acesso (antes: qualquer exame, sem limite de tempo);
-- - coordenador do PCMSO da empresa com designação em vigor hoje e única (NOB-109, mesma regra de
--   coordinatorAssignmentInForceToday), com o trabalhador coerente com a empresa (C-14: está nela
--   hoje ou tem exame nela, chronic_condition_employee_in_company da 0107). A 0107 só barrava a
--   gravação incoerente (gatilho); a leitura da linha legada incoerente também sai.
-- SECURITY INVOKER: lê health_exams e as designações sob a RLS da própria sessão. Sessão sem tenant
-- ou de outro tenant: conjunto vazio, sem erro (a função roda dentro da policy, linha a linha; um
-- erro trocaria "0 linhas" por falha da consulta), e a coerência C-14 (SECURITY DEFINER, 42501 fora
-- do tenant) só é chamada com o tenant da sessão. A fadiga não usa esta função (D4.3).
CREATE OR REPLACE FUNCTION public.chronic_access_medico_ids(p_org text, p_company uuid, p_employee uuid)
RETURNS SETOF uuid
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := nullif(current_setting('app.current_org', true), '');
  v_today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF v_tenant IS NULL OR p_org IS DISTINCT FROM v_tenant THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT c.medico_id
    FROM public.actor_clinical_medico_ids(p_org) c(medico_id)
   WHERE EXISTS (SELECT 1 FROM public.health_exams h
                  WHERE h.org_id = p_org AND h.company_id = p_company
                    AND h.employee_id = p_employee AND h.doctor_id = c.medico_id
                    AND h.annulled_at IS NULL
                    AND h.performed_at >= v_today - public.chronic_examiner_window_days())
      OR (EXISTS (SELECT 1 FROM public.pcmso_coordinator_assignments a
                   WHERE a.org_id = p_org AND a.company_id = p_company AND a.medico_id = c.medico_id
                     AND a.starts_on <= v_today AND (a.ends_on IS NULL OR a.ends_on >= v_today)
                     AND NOT EXISTS (SELECT 1 FROM public.pcmso_coordinator_assignments concurrent
                                      WHERE concurrent.org_id = a.org_id
                                        AND concurrent.company_id = a.company_id
                                        AND concurrent.id <> a.id AND concurrent.starts_on <= v_today
                                        AND (concurrent.ends_on IS NULL OR concurrent.ends_on >= v_today)))
          AND public.chronic_condition_employee_in_company(p_org, p_company, p_employee));
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.chronic_access_medico_ids(text, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.chronic_access_medico_ids(text, uuid, uuid) TO app_runtime;
--> statement-breakpoint
-- Policies (geradas pelo drizzle-kit a partir de chronicReaderFor): a restritiva de leitura e
-- escrita e as de inclusão e alteração passam a usar a função. Isolamento, módulo, GRANT e as
-- policies dos eventos (herdam pela condição visível) não mudam. Legado: nada é gravado.
ALTER POLICY "employee_chronic_conditions_clinician" ON "employee_chronic_conditions" TO app_runtime USING (exists (select 1 from public.chronic_access_medico_ids("employee_chronic_conditions"."org_id", "employee_chronic_conditions"."company_id", "employee_chronic_conditions"."employee_id") r(medico_id) where true)) WITH CHECK (exists (select 1 from public.chronic_access_medico_ids("employee_chronic_conditions"."org_id", "employee_chronic_conditions"."company_id", "employee_chronic_conditions"."employee_id") r(medico_id) where true));--> statement-breakpoint
ALTER POLICY "employee_chronic_conditions_insert" ON "employee_chronic_conditions" TO app_runtime WITH CHECK ("employee_chronic_conditions"."created_by" = current_setting('app.current_actor', true) and "employee_chronic_conditions"."updated_by" = current_setting('app.current_actor', true) and "employee_chronic_conditions"."periodicity_confirmed_by" is null and "employee_chronic_conditions"."created_by_medico_id" = "employee_chronic_conditions"."updated_by_medico_id" and exists (select 1 from public.chronic_access_medico_ids("employee_chronic_conditions"."org_id", "employee_chronic_conditions"."company_id", "employee_chronic_conditions"."employee_id") r(medico_id) where true and r.medico_id = "employee_chronic_conditions"."created_by_medico_id"));--> statement-breakpoint
ALTER POLICY "employee_chronic_conditions_update" ON "employee_chronic_conditions" TO app_runtime USING (true) WITH CHECK ("employee_chronic_conditions"."updated_by" = current_setting('app.current_actor', true) and exists (select 1 from public.chronic_access_medico_ids("employee_chronic_conditions"."org_id", "employee_chronic_conditions"."company_id", "employee_chronic_conditions"."employee_id") r(medico_id) where true and r.medico_id = "employee_chronic_conditions"."updated_by_medico_id"));