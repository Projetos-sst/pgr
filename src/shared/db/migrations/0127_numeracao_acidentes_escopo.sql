-- Resíduo F7: a numeração de acidentes/incidentes lia max(number) sob a RLS do ator
-- (accidents_actor_scope, escopo por empresa). O colaborador com escopo restrito via só as
-- empresas dele e calculava um número que já existia em outra empresa (23505 → DUPLICATE). Mesmo
-- padrão da OS (0123, service_orders_max_number): SECURITY DEFINER só para ler o maior número do
-- escritório DA SESSÃO (recusa outro org com 42501), search_path fixo, sem acesso de PUBLIC;
-- devolve um inteiro, nenhum dado do acidente. A serialização da numeração é do chamador
-- (pg_advisory_xact_lock por escritório, no repositório), não desta função.
-- As outras numerações do servidor (inspection_plans, psychosocial_risk_factors,
-- training_catalog) só têm a policy de tenant, sem escopo de ator: não precisam disto.
CREATE OR REPLACE FUNCTION public.accidents_max_number(p_org text)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF p_org IS NULL OR p_org IS DISTINCT FROM nullif(current_setting('app.current_org', true), '') THEN
    RAISE EXCEPTION 'Consulta fora do escritório da sessão.' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT max(a.number) FROM public.accidents a WHERE a.org_id = p_org);
END $fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.accidents_max_number(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.accidents_max_number(text) TO app_runtime;
