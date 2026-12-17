ALTER TABLE "service_orders" ADD COLUMN "company_id" uuid;--> statement-breakpoint
-- NOB-110 (0123): OS legada recebe a empresa da obra; sem obra, a do funcionário (mesmo escritório).
-- Sem obra e sem funcionário fica NULL (só quem não tem restrição de escopo a vê). O updated_at
-- não é tocado: a carga não é uma edição da OS.
ALTER TABLE public.service_orders DISABLE TRIGGER set_updated_at_service_orders;--> statement-breakpoint
UPDATE public.service_orders so
   SET company_id = coalesce(
     (SELECT w.company_id FROM public.work_units w
       WHERE w.id = so.work_unit_id AND w.org_id = so.org_id),
     (SELECT e.company_id FROM public.employees e
       WHERE e.id = so.assigned_employee_id AND e.org_id = so.org_id))
 WHERE so.company_id IS NULL;--> statement-breakpoint
ALTER TABLE public.service_orders ENABLE TRIGGER set_updated_at_service_orders;--> statement-breakpoint
ALTER TABLE "service_orders" ADD CONSTRAINT "fk_service_orders_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_service_orders_company" ON "service_orders" USING btree ("org_id","company_id");--> statement-breakpoint
-- NOB-110 (0123): a empresa da OS é derivada no banco, nunca do cliente. SECURITY DEFINER é
-- indispensável: sob a RLS do ator, a obra ou o funcionário de outra empresa ficaria invisível e a
-- derivação daria NULL (ou manteria a empresa antiga), deixando passar OS de funcionário alheio e a
-- incoerência obra × funcionário. A função só lê work_units/employees pela chave, no escritório da
-- própria linha, e não devolve nada ao chamador; EXECUTE revogado de PUBLIC.
-- Limitação conhecida: a empresa é fixada quando a OS ganha ou troca obra/funcionário. Se o
-- funcionário for transferido de empresa depois, a OS continua na empresa de origem (é o registro
-- emitido para aquela empresa); nada aqui acompanha a transferência.
CREATE OR REPLACE FUNCTION public.service_orders_derive_company()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_ref_org text;
  v_wu_company uuid;
  v_emp_company uuid;
  v_derived uuid;
BEGIN
  -- Edição que não troca obra nem funcionário (status, título, itens...): a empresa é a de antes.
  -- Também impede trocar company_id diretamente e não revalida OS legada.
  IF TG_OP = 'UPDATE'
     AND NEW.work_unit_id IS NOT DISTINCT FROM OLD.work_unit_id
     AND NEW.assigned_employee_id IS NOT DISTINCT FROM OLD.assigned_employee_id THEN
    NEW.company_id := OLD.company_id;
    RETURN NEW;
  END IF;

  IF NEW.work_unit_id IS NOT NULL THEN
    SELECT w.org_id, w.company_id INTO v_ref_org, v_wu_company
      FROM public.work_units w WHERE w.id = NEW.work_unit_id;
    IF FOUND AND v_ref_org IS DISTINCT FROM NEW.org_id THEN
      RAISE EXCEPTION 'Referência inexistente neste escritório.' USING ERRCODE = '23503';
    END IF;
  END IF;

  IF NEW.assigned_employee_id IS NOT NULL THEN
    SELECT e.org_id, e.company_id INTO v_ref_org, v_emp_company
      FROM public.employees e WHERE e.id = NEW.assigned_employee_id;
    IF FOUND AND v_ref_org IS DISTINCT FROM NEW.org_id THEN
      RAISE EXCEPTION 'Referência inexistente neste escritório.' USING ERRCODE = '23503';
    END IF;
  END IF;

  IF v_wu_company IS NOT NULL AND v_emp_company IS NOT NULL
     AND v_wu_company <> v_emp_company THEN
    RAISE EXCEPTION 'Valor fora do permitido.' USING ERRCODE = '23514';
  END IF;

  v_derived := coalesce(v_wu_company, v_emp_company);
  IF v_derived IS NOT NULL OR TG_OP = 'INSERT' THEN
    -- Na criação a empresa é SEMPRE a derivada (NULL sem obra e sem funcionário), nunca a do cliente.
    NEW.company_id := v_derived;
  ELSE
    -- Tirar obra e funcionário não devolve a OS a "sem empresa": a empresa já registrada se
    -- perderia e a OS sumiria da equipe com escopo nela.
    NEW.company_id := OLD.company_id;
  END IF;
  RETURN NEW;
END $fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.service_orders_derive_company() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS service_orders_derive_company ON public.service_orders;--> statement-breakpoint
CREATE TRIGGER service_orders_derive_company BEFORE INSERT OR UPDATE ON public.service_orders
  FOR EACH ROW EXECUTE FUNCTION public.service_orders_derive_company();--> statement-breakpoint
-- NOB-110 (0123): numeração da OS por escritório. Sob o escopo do ator, max(number) só veria as
-- OS das empresas dele e o próximo número colidiria com o de uma OS oculta (23505). SECURITY
-- DEFINER só para ler o maior número do escritório DA SESSÃO (recusa outro org); devolve um
-- inteiro, nenhum dado da OS. O chamador já trava a linha do escritório em orgs.
CREATE OR REPLACE FUNCTION public.service_orders_max_number(p_org text)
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
  RETURN (SELECT max(so.number) FROM public.service_orders so WHERE so.org_id = p_org);
END $fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.service_orders_max_number(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.service_orders_max_number(text) TO app_runtime;--> statement-breakpoint
CREATE POLICY "service_order_items_actor_scope" ON "service_order_items" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.service_orders so where so.id = "service_order_items"."service_order_id" and so.org_id = "service_order_items"."org_id"));--> statement-breakpoint
ALTER POLICY "service_orders_actor_scope" ON "service_orders" TO app_runtime USING ((case when "service_orders"."company_id" is null then (nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), ''))) else (nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "service_orders"."company_id" and (s.work_unit_id is null or "service_orders"."work_unit_id" is null or s.work_unit_id = "service_orders"."work_unit_id"))) end));