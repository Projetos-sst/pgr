CREATE TABLE "assignment_change_risk_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"change_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"outcome" text NOT NULL,
	"previous_risks" jsonb,
	"new_risks" jsonb,
	"basis_sources" jsonb,
	"justification" text,
	"medico_id" uuid,
	"actor_user_id" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_assignment_change_risk_assessments_kind" CHECK ("assignment_change_risk_assessments"."kind" in ('system_comparison','medical_waiver','medical_required')),
	CONSTRAINT "ck_assignment_change_risk_assessments_outcome" CHECK ("assignment_change_risk_assessments"."outcome" in ('changed','unchanged','unknown','company_change')),
	CONSTRAINT "ck_assignment_change_risk_assessments_author" CHECK (("assignment_change_risk_assessments"."kind" = 'system_comparison' and "assignment_change_risk_assessments"."medico_id" is null and "assignment_change_risk_assessments"."justification" is null)
        or ("assignment_change_risk_assessments"."kind" in ('medical_waiver','medical_required') and "assignment_change_risk_assessments"."medico_id" is not null
          and "assignment_change_risk_assessments"."justification" is not null and char_length(btrim("assignment_change_risk_assessments"."justification")) between 20 and 2000))
);
--> statement-breakpoint
ALTER TABLE "assignment_change_risk_assessments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "employee_assignment_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"previous_company_id" uuid,
	"previous_ges_id" uuid,
	"previous_job_role_id" uuid,
	"new_ges_id" uuid,
	"new_job_role_id" uuid,
	"effective_on" date NOT NULL,
	"recorded_by" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"origin" text DEFAULT 'employee_update' NOT NULL,
	CONSTRAINT "uq_employee_assignment_changes_identity" UNIQUE("id","org_id","company_id"),
	CONSTRAINT "ck_employee_assignment_changes_origin" CHECK ("employee_assignment_changes"."origin" in ('employee_update','ges_deleted','job_role_deleted')),
	CONSTRAINT "ck_employee_assignment_changes_changed" CHECK (("employee_assignment_changes"."previous_company_id", "employee_assignment_changes"."previous_ges_id", "employee_assignment_changes"."previous_job_role_id") is distinct from ("employee_assignment_changes"."company_id", "employee_assignment_changes"."new_ges_id", "employee_assignment_changes"."new_job_role_id"))
);
--> statement-breakpoint
ALTER TABLE "employee_assignment_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assignment_change_risk_assessments" ADD CONSTRAINT "assignment_change_risk_assessments_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_change_risk_assessments" ADD CONSTRAINT "fk_assignment_change_risk_assessments_change" FOREIGN KEY ("change_id","org_id","company_id") REFERENCES "public"."employee_assignment_changes"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assignment_changes" ADD CONSTRAINT "employee_assignment_changes_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assignment_changes" ADD CONSTRAINT "fk_employee_assignment_changes_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assignment_changes" ADD CONSTRAINT "fk_employee_assignment_changes_employee" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_assignment_change_risk_assessments_change" ON "assignment_change_risk_assessments" USING btree ("org_id","change_id","recorded_at");--> statement-breakpoint
CREATE INDEX "idx_employee_assignment_changes_employee" ON "employee_assignment_changes" USING btree ("org_id","employee_id","effective_on");--> statement-breakpoint
CREATE INDEX "idx_employee_assignment_changes_company" ON "employee_assignment_changes" USING btree ("org_id","company_id","effective_on");--> statement-breakpoint
CREATE POLICY "assignment_change_risk_assessments_isolation" ON "assignment_change_risk_assessments" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "assignment_change_risk_assessments_module_access" ON "assignment_change_risk_assessments" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "assignment_change_risk_assessments"."org_id" and cm.company_id = "assignment_change_risk_assessments"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "assignment_change_risk_assessments"."org_id" and cm.company_id = "assignment_change_risk_assessments"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "assignment_change_risk_assessments_actor_scope" ON "assignment_change_risk_assessments" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "assignment_change_risk_assessments"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "assignment_change_risk_assessments"."company_id")));--> statement-breakpoint
CREATE POLICY "assignment_change_risk_assessments_insert" ON "assignment_change_risk_assessments" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("assignment_change_risk_assessments"."actor_user_id" = current_setting('app.current_actor', true) and (
        ("assignment_change_risk_assessments"."kind" = 'system_comparison' and exists (select 1 from public.org_memberships om where om.org_id = "assignment_change_risk_assessments"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')))
        or ("assignment_change_risk_assessments"."kind" in ('medical_waiver','medical_required') and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = "assignment_change_risk_assessments"."org_id" and a.company_id = "assignment_change_risk_assessments"."company_id" and a.medico_id = "assignment_change_risk_assessments"."medico_id"
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))))));--> statement-breakpoint
CREATE POLICY "employee_assignment_changes_isolation" ON "employee_assignment_changes" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "employee_assignment_changes_actor_scope" ON "employee_assignment_changes" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "employee_assignment_changes"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "employee_assignment_changes"."company_id")));--> statement-breakpoint
CREATE POLICY "employee_assignment_changes_insert" ON "employee_assignment_changes" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("employee_assignment_changes"."recorded_by" is not distinct from nullif(current_setting('app.current_actor', true), ''));--> statement-breakpoint
-- Custom (NOB-110, F6a, lacuna 5): histórico de lotação e avaliações são só inclusão (sem UPDATE e
-- sem DELETE para o app_runtime). Registro da NR-7 7.5.10 sob guarda.
GRANT SELECT, INSERT ON public.employee_assignment_changes TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.employee_assignment_changes FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.assignment_change_risk_assessments TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.assignment_change_risk_assessments FROM app_runtime;--> statement-breakpoint
-- Custom (NOB-110, F6a): guarda do histórico. Só o gatilho do cadastro do funcionário escreve aqui
-- (inclusão direta é recusada); a data da mudança nunca é futura (America/Sao_Paulo). INVOKER.
CREATE OR REPLACE FUNCTION public.employee_assignment_changes_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'O histórico de lotação é escrito só pela troca de GES, função ou empresa no cadastro do funcionário.'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.effective_on > (now() at time zone 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'A data da mudança de lotação não pode ser no futuro (NR-7 7.5.10).'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS employee_assignment_changes_guard ON public.employee_assignment_changes;--> statement-breakpoint
CREATE TRIGGER employee_assignment_changes_guard BEFORE INSERT ON public.employee_assignment_changes
  FOR EACH ROW EXECUTE FUNCTION public.employee_assignment_changes_guard();--> statement-breakpoint
-- Custom (NOB-110, F6a, R2; revisão P1): a troca de GES, função ou empresa do funcionário entra
-- no histórico por qualquer caminho (app, REST, SQL, import, seed, exclusão do GES ou da função)
-- SÓ quando a empresa antiga ou a nova tem o módulo de Medicina ativo na hora da troca (mesma fonte
-- da policy de módulo: company_modules). Empresa só PGR não ganha histórico nem guarda. A data vem
-- de app.assignment_effective_on (transação do app); sem valor, hoje em São Paulo; data futura ou
-- inválida recusa a troca. A origem distingue a exclusão do GES/função (o registro já não existe).
-- O autor é o ator da sessão, ou nenhum em escrita sem ator. INVOKER: passa pela RLS do ator.
CREATE OR REPLACE FUNCTION public.employees_assignment_history() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  raw text := nullif(btrim(coalesce(current_setting('app.assignment_effective_on', true), '')), '');
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  eff date;
  source text := 'employee_update';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.company_modules cm
    WHERE cm.org_id = NEW.org_id AND cm.company_id IN (NEW.company_id, OLD.company_id)
      AND cm.module = 'medicine' AND cm.enabled = true
  ) THEN
    RETURN NULL;
  END IF;
  IF raw IS NULL THEN
    eff := today;
  ELSIF raw !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'Data da mudança de lotação inválida.' USING ERRCODE = '22007';
  ELSE
    eff := raw::date;
  END IF;
  IF eff > today THEN
    RAISE EXCEPTION 'A data da mudança de lotação não pode ser no futuro (NR-7 7.5.10).'
      USING ERRCODE = '23514';
  END IF;
  IF OLD.company_id = NEW.company_id THEN
    IF OLD.ges_id IS NOT NULL AND NEW.ges_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.ges g WHERE g.id = OLD.ges_id) THEN
      source := 'ges_deleted';
    ELSIF OLD.job_role_id IS NOT NULL AND NEW.job_role_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.job_roles j WHERE j.id = OLD.job_role_id) THEN
      source := 'job_role_deleted';
    END IF;
  END IF;
  INSERT INTO public.employee_assignment_changes
    (org_id, company_id, employee_id, previous_company_id, previous_ges_id, previous_job_role_id,
     new_ges_id, new_job_role_id, effective_on, recorded_by, origin)
  VALUES (NEW.org_id, NEW.company_id, NEW.id, OLD.company_id, OLD.ges_id, OLD.job_role_id,
     NEW.ges_id, NEW.job_role_id, eff, nullif(current_setting('app.current_actor', true), ''),
     source);
  RETURN NULL;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS employees_assignment_history ON public.employees;--> statement-breakpoint
CREATE TRIGGER employees_assignment_history AFTER UPDATE OF ges_id, job_role_id, company_id ON public.employees
  FOR EACH ROW
  WHEN ((OLD.ges_id, OLD.job_role_id, OLD.company_id) IS DISTINCT FROM (NEW.ges_id, NEW.job_role_id, NEW.company_id))
  EXECUTE FUNCTION public.employees_assignment_history();
