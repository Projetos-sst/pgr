CREATE TABLE "occupational_immunization_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"vaccine_name" text NOT NULL,
	"kind" text NOT NULL,
	"dose_label" text,
	"administered_on" date,
	"evidence_type" text,
	"not_administered_reason" text,
	"voids_id" uuid,
	"void_reason" text,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_immunization_records_identity" UNIQUE("id","org_id","employee_id"),
	CONSTRAINT "ck_immunization_records_kind" CHECK (("occupational_immunization_records"."kind" = 'dose' and "occupational_immunization_records"."dose_label" in ('1','2','3','4','5','6','7','8','9','10','single','booster')
          and "occupational_immunization_records"."administered_on" is not null
          and "occupational_immunization_records"."evidence_type" in ('card_presented','applied_by_company','declared')
          and "occupational_immunization_records"."not_administered_reason" is null and "occupational_immunization_records"."voids_id" is null and "occupational_immunization_records"."void_reason" is null)
        or ("occupational_immunization_records"."kind" = 'not_administered'
          and "occupational_immunization_records"."not_administered_reason" in ('declined','medical_reason')
          and "occupational_immunization_records"."dose_label" is null and "occupational_immunization_records"."administered_on" is null and "occupational_immunization_records"."evidence_type" is null
          and "occupational_immunization_records"."voids_id" is null and "occupational_immunization_records"."void_reason" is null)
        or ("occupational_immunization_records"."kind" = 'voided' and "occupational_immunization_records"."voids_id" is not null
          and char_length(btrim("occupational_immunization_records"."void_reason")) between 10 and 500
          and "occupational_immunization_records"."void_reason" !~* '(^|[^A-Za-z0-9])[A-TV-Z][0-9]{2}' and "occupational_immunization_records"."void_reason" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}'
          and "occupational_immunization_records"."dose_label" is null and "occupational_immunization_records"."administered_on" is null and "occupational_immunization_records"."evidence_type" is null
          and "occupational_immunization_records"."not_administered_reason" is null)),
	CONSTRAINT "ck_immunization_records_vaccine" CHECK (char_length(btrim("occupational_immunization_records"."vaccine_name")) between 2 and 200 and "occupational_immunization_records"."vaccine_name" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}')
);
--> statement-breakpoint
ALTER TABLE "occupational_immunization_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "occupational_immunization_requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"ges_id" uuid NOT NULL,
	"vaccine_name" text NOT NULL,
	"required_doses" smallint NOT NULL,
	"booster_months" smallint,
	"basis_reference" text NOT NULL,
	"linked_risk_description" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by_medico_id" uuid NOT NULL,
	"updated_by_medico_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "ck_immunization_requirements_values" CHECK (char_length(btrim("occupational_immunization_requirements"."vaccine_name")) between 2 and 200
        and "occupational_immunization_requirements"."required_doses" between 1 and 10
        and ("occupational_immunization_requirements"."booster_months" is null or "occupational_immunization_requirements"."booster_months" between 1 and 240)
        and char_length(btrim("occupational_immunization_requirements"."basis_reference")) between 10 and 1000
        and ("occupational_immunization_requirements"."linked_risk_description" is null or char_length(btrim("occupational_immunization_requirements"."linked_risk_description")) between 1 and 500)
        and "occupational_immunization_requirements"."vaccine_name" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}' and "occupational_immunization_requirements"."basis_reference" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}'
        and ("occupational_immunization_requirements"."linked_risk_description" is null or "occupational_immunization_requirements"."linked_risk_description" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}')),
	CONSTRAINT "ck_immunization_requirements_status" CHECK ("occupational_immunization_requirements"."status" in ('active','retired') and ("occupational_immunization_requirements"."status" = 'retired') = ("occupational_immunization_requirements"."retired_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "occupational_immunization_requirements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ges" ADD CONSTRAINT "uq_ges_identity" UNIQUE("id","org_id","company_id");--> statement-breakpoint
ALTER TABLE "occupational_immunization_records" ADD CONSTRAINT "occupational_immunization_records_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "occupational_immunization_records" ADD CONSTRAINT "fk_immunization_records_employee" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "occupational_immunization_records" ADD CONSTRAINT "fk_immunization_records_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "occupational_immunization_records" ADD CONSTRAINT "fk_immunization_records_voids" FOREIGN KEY ("voids_id","org_id","employee_id") REFERENCES "public"."occupational_immunization_records"("id","org_id","employee_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "occupational_immunization_requirements" ADD CONSTRAINT "occupational_immunization_requirements_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "occupational_immunization_requirements" ADD CONSTRAINT "fk_immunization_requirements_ges" FOREIGN KEY ("ges_id","org_id","company_id") REFERENCES "public"."ges"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "occupational_immunization_requirements" ADD CONSTRAINT "fk_immunization_requirements_created_medico" FOREIGN KEY ("created_by_medico_id","org_id") REFERENCES "public"."medicos"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "occupational_immunization_requirements" ADD CONSTRAINT "fk_immunization_requirements_updated_medico" FOREIGN KEY ("updated_by_medico_id","org_id") REFERENCES "public"."medicos"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_immunization_records_voids" ON "occupational_immunization_records" USING btree ("voids_id") WHERE voids_id is not null;--> statement-breakpoint
CREATE INDEX "idx_immunization_records_employee" ON "occupational_immunization_records" USING btree ("org_id","employee_id","recorded_at");--> statement-breakpoint
CREATE INDEX "idx_immunization_records_company" ON "occupational_immunization_records" USING btree ("org_id","company_id");--> statement-breakpoint
CREATE INDEX "idx_immunization_requirements_company" ON "occupational_immunization_requirements" USING btree ("org_id","company_id","ges_id");--> statement-breakpoint
CREATE POLICY "immunization_records_isolation" ON "occupational_immunization_records" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "immunization_records_module_access" ON "occupational_immunization_records" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "occupational_immunization_records"."org_id" and cm.company_id = "occupational_immunization_records"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "occupational_immunization_records"."org_id" and cm.company_id = "occupational_immunization_records"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "immunization_records_actor_scope" ON "occupational_immunization_records" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "occupational_immunization_records"."company_id" and s.area = case 'medicine' when 'pgr' then 'safety' when 'medicine' then 'health' end))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "occupational_immunization_records"."company_id" and s.area = case 'medicine' when 'pgr' then 'safety' when 'medicine' then 'health' end)));--> statement-breakpoint
CREATE POLICY "immunization_records_insert" ON "occupational_immunization_records" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("occupational_immunization_records"."recorded_by" = current_setting('app.current_actor', true)
        and (exists (select 1 from public.org_memberships om where om.org_id = "occupational_immunization_records"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')) or exists (select 1 from public.actor_clinical_medico_ids("occupational_immunization_records"."org_id"))));--> statement-breakpoint
CREATE POLICY "immunization_requirements_isolation" ON "occupational_immunization_requirements" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "immunization_requirements_module_access" ON "occupational_immunization_requirements" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "occupational_immunization_requirements"."org_id" and cm.company_id = "occupational_immunization_requirements"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "occupational_immunization_requirements"."org_id" and cm.company_id = "occupational_immunization_requirements"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "immunization_requirements_actor_scope" ON "occupational_immunization_requirements" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "occupational_immunization_requirements"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "occupational_immunization_requirements"."company_id")));--> statement-breakpoint
CREATE POLICY "immunization_requirements_insert" ON "occupational_immunization_requirements" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("occupational_immunization_requirements"."created_by" = current_setting('app.current_actor', true) and "occupational_immunization_requirements"."updated_by" = current_setting('app.current_actor', true)
        and "occupational_immunization_requirements"."created_by_medico_id" = "occupational_immunization_requirements"."updated_by_medico_id"
        and exists (select 1 from public.pcmso_coordinator_assignments a
    where a.org_id = "occupational_immunization_requirements"."org_id" and a.company_id = "occupational_immunization_requirements"."company_id" and a.medico_id = "occupational_immunization_requirements"."created_by_medico_id"
      and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
      and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
CREATE POLICY "immunization_requirements_update" ON "occupational_immunization_requirements" AS RESTRICTIVE FOR UPDATE TO "app_runtime" USING (exists (select 1 from public.pcmso_coordinator_assignments a
    where a.org_id = "occupational_immunization_requirements"."org_id" and a.company_id = "occupational_immunization_requirements"."company_id"
      and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
      and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))) WITH CHECK ("occupational_immunization_requirements"."updated_by" = current_setting('app.current_actor', true)
        and exists (select 1 from public.pcmso_coordinator_assignments a
    where a.org_id = "occupational_immunization_requirements"."org_id" and a.company_id = "occupational_immunization_requirements"."company_id" and a.medico_id = "occupational_immunization_requirements"."updated_by_medico_id"
      and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
      and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
-- NOB-110 (F6c2, lacuna 8): o mesmo requisito ativo não se repete no GES (nome sem caixa e com
-- espaços simples; acento é conferido também na aplicação).
CREATE UNIQUE INDEX "uq_immunization_requirements_active" ON "occupational_immunization_requirements" USING btree ("org_id","ges_id",lower(regexp_replace(btrim("vaccine_name"), '\s+', ' ', 'g'))) WHERE "status" = 'active';--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.occupational_immunization_requirements TO app_runtime;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON public.occupational_immunization_requirements FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.occupational_immunization_records TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.occupational_immunization_records FROM app_runtime;--> statement-breakpoint
-- Guarda do requisito: nasce ativo; datas do banco; GES, vacina e autoria não mudam; retirado é
-- definitivo. O retrato de quem alterou é o do ato (a policy confere o coordenador em vigor).
CREATE OR REPLACE FUNCTION public.occupational_immunization_requirement_guard()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'O requisito de imunização nasce ativo.' USING ERRCODE = '23514';
    END IF;
    NEW.created_at := now();
    NEW.updated_at := NEW.created_at;
    NEW.retired_at := NULL;
    RETURN NEW;
  END IF;
  IF OLD.status = 'retired' THEN
    RAISE EXCEPTION 'Requisito retirado não muda: crie outro.' USING ERRCODE = '23514';
  END IF;
  IF NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.ges_id IS DISTINCT FROM OLD.ges_id OR NEW.vaccine_name IS DISTINCT FROM OLD.vaccine_name
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_by_medico_id IS DISTINCT FROM OLD.created_by_medico_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'GES, vacina e autoria do requisito não mudam: retire e crie outro.' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  IF NEW.status = 'retired' THEN
    NEW.retired_at := now();
  ELSE
    NEW.retired_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.occupational_immunization_requirement_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER occupational_immunization_requirement_guard BEFORE INSERT OR UPDATE ON public.occupational_immunization_requirements
  FOR EACH ROW EXECUTE FUNCTION public.occupational_immunization_requirement_guard();--> statement-breakpoint
-- Guarda do registro (só inclusão): a data da gravação é do banco; dose não futura (dia de
-- America/Sao_Paulo); dose e "não aplicada" são da empresa ATUAL do trabalhador; a anulação herda
-- vacina e empresa do registro anulado e nunca anula outra anulação (um registro é anulado uma
-- vez: índice único). Leitura com os privilégios de quem grava (INVOKER): só o que a RLS mostra.
CREATE OR REPLACE FUNCTION public.occupational_immunization_record_guard()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_kind text;
  v_vaccine text;
  v_company uuid;
BEGIN
  NEW.recorded_at := now();
  IF NEW.kind = 'voided' THEN
    SELECT r.kind, r.vaccine_name, r.company_id INTO v_kind, v_vaccine, v_company
      FROM public.occupational_immunization_records r
     WHERE r.id = NEW.voids_id AND r.org_id = NEW.org_id AND r.employee_id = NEW.employee_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Registro a anular não encontrado.' USING ERRCODE = '23503';
    END IF;
    IF v_kind = 'voided' THEN
      RAISE EXCEPTION 'Uma anulação não pode ser anulada.' USING ERRCODE = '23514';
    END IF;
    NEW.vaccine_name := v_vaccine;
    NEW.company_id := v_company;
    RETURN NEW;
  END IF;
  SELECT e.company_id INTO v_company
    FROM public.employees e
   WHERE e.id = NEW.employee_id AND e.org_id = NEW.org_id;
  IF v_company IS DISTINCT FROM NEW.company_id THEN
    RAISE EXCEPTION 'O registro é da empresa atual do trabalhador.' USING ERRCODE = '23514';
  END IF;
  IF NEW.kind = 'dose' AND NEW.administered_on > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'A data da aplicação não pode ser futura.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.occupational_immunization_record_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER occupational_immunization_record_guard BEFORE INSERT ON public.occupational_immunization_records
  FOR EACH ROW EXECUTE FUNCTION public.occupational_immunization_record_guard();
