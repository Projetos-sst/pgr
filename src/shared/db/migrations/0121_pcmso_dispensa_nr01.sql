CREATE TABLE "company_pcmso_exemption_declarations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"company_size" text,
	"size_evidence" text,
	"digital_declaration_on" date,
	"digital_declaration_reference" text,
	"risk_grade_snapshot" smallint,
	"risk_basis_snapshot" jsonb,
	"valid_from" date NOT NULL,
	"valid_until" date,
	"reason" text,
	"declared_by" text NOT NULL,
	"declared_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_pcmso_exemption_kind" CHECK (("company_pcmso_exemption_declarations"."kind" = 'declared'
          and "company_pcmso_exemption_declarations"."company_size" in ('mei', 'me', 'epp')
          and char_length(btrim("company_pcmso_exemption_declarations"."size_evidence")) between 3 and 500
          and "company_pcmso_exemption_declarations"."digital_declaration_on" is not null
          and "company_pcmso_exemption_declarations"."risk_grade_snapshot" between 1 and 2
          and jsonb_typeof("company_pcmso_exemption_declarations"."risk_basis_snapshot") = 'object'
          and "company_pcmso_exemption_declarations"."valid_until" = ("company_pcmso_exemption_declarations"."valid_from" + interval '12 months' - interval '1 day')::date
          and "company_pcmso_exemption_declarations"."digital_declaration_on" <= "company_pcmso_exemption_declarations"."valid_from"
          and "company_pcmso_exemption_declarations"."reason" is null)
        or ("company_pcmso_exemption_declarations"."kind" = 'revoked'
          and char_length(btrim("company_pcmso_exemption_declarations"."reason")) between 10 and 2000
          and "company_pcmso_exemption_declarations"."company_size" is null and "company_pcmso_exemption_declarations"."size_evidence" is null
          and "company_pcmso_exemption_declarations"."digital_declaration_on" is null and "company_pcmso_exemption_declarations"."digital_declaration_reference" is null
          and "company_pcmso_exemption_declarations"."risk_grade_snapshot" is null and "company_pcmso_exemption_declarations"."risk_basis_snapshot" is null
          and "company_pcmso_exemption_declarations"."valid_until" is null)),
	CONSTRAINT "ck_pcmso_exemption_reference" CHECK ("company_pcmso_exemption_declarations"."digital_declaration_reference" is null or char_length(btrim("company_pcmso_exemption_declarations"."digital_declaration_reference")) between 3 and 500)
);
--> statement-breakpoint
ALTER TABLE "company_pcmso_exemption_declarations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "company_pcmso_exemption_declarations" ADD CONSTRAINT "company_pcmso_exemption_declarations_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_pcmso_exemption_declarations" ADD CONSTRAINT "fk_pcmso_exemption_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_pcmso_exemption_company" ON "company_pcmso_exemption_declarations" USING btree ("org_id","company_id","declared_at");--> statement-breakpoint
CREATE POLICY "pcmso_exemption_isolation" ON "company_pcmso_exemption_declarations" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "pcmso_exemption_module_access" ON "company_pcmso_exemption_declarations" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((exists (select 1 from public.company_modules cm where cm.org_id = "company_pcmso_exemption_declarations"."org_id" and cm.company_id = "company_pcmso_exemption_declarations"."company_id" and cm.module = 'medicine' and cm.enabled = true) or exists (select 1 from public.company_modules cm where cm.org_id = "company_pcmso_exemption_declarations"."org_id" and cm.company_id = "company_pcmso_exemption_declarations"."company_id" and cm.module = 'pgr' and cm.enabled = true))) WITH CHECK ((exists (select 1 from public.company_modules cm where cm.org_id = "company_pcmso_exemption_declarations"."org_id" and cm.company_id = "company_pcmso_exemption_declarations"."company_id" and cm.module = 'medicine' and cm.enabled = true) or exists (select 1 from public.company_modules cm where cm.org_id = "company_pcmso_exemption_declarations"."org_id" and cm.company_id = "company_pcmso_exemption_declarations"."company_id" and cm.module = 'pgr' and cm.enabled = true)));--> statement-breakpoint
CREATE POLICY "pcmso_exemption_actor_scope" ON "company_pcmso_exemption_declarations" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "company_pcmso_exemption_declarations"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "company_pcmso_exemption_declarations"."company_id")));--> statement-breakpoint
CREATE POLICY "pcmso_exemption_owner_insert" ON "company_pcmso_exemption_declarations" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK (exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = current_setting('app.current_actor', true) and m.role in ('owner','org:admin')) and "company_pcmso_exemption_declarations"."declared_by" = current_setting('app.current_actor', true));--> statement-breakpoint
GRANT SELECT, INSERT ON public.company_pcmso_exemption_declarations TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.company_pcmso_exemption_declarations FROM app_runtime;--> statement-breakpoint
-- Guarda da declaração de dispensa do PCMSO (NOB-110, F6c1): o GR no ato é o do cadastro da
-- empresa, a data do evento e a vigência são do banco (do dia da gravação em America/Sao_Paulo, 12 meses) e
-- a revogação só encerra uma declaração em vigor. Eventos da mesma empresa são serializados por trava de transação.
CREATE OR REPLACE FUNCTION public.company_pcmso_exemption_guard()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_grade smallint;
  v_last text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('pcmso_exemption:' || NEW.org_id || ':' || NEW.company_id::text));
  -- A data do evento é a do banco: data forjada deslocaria a vigência e a ordem do histórico.
  NEW.declared_at := now();
  NEW.valid_from := (NEW.declared_at AT TIME ZONE 'America/Sao_Paulo')::date;
  IF NEW.kind = 'declared' THEN
    NEW.valid_until := (NEW.valid_from + interval '12 months' - interval '1 day')::date;
  END IF;
  SELECT e.kind INTO v_last
    FROM public.company_pcmso_exemption_declarations e
   WHERE e.org_id = NEW.org_id AND e.company_id = NEW.company_id
   ORDER BY e.declared_at DESC, e.id DESC
   LIMIT 1;
  IF NEW.kind = 'declared' THEN
    SELECT c.risk_grade INTO v_grade
      FROM public.companies c
     WHERE c.id = NEW.company_id AND c.org_id = NEW.org_id;
    IF v_grade IS DISTINCT FROM NEW.risk_grade_snapshot THEN
      RAISE EXCEPTION 'O grau de risco da declaração é o do cadastro da empresa.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_last IS DISTINCT FROM 'declared' THEN
    RAISE EXCEPTION 'Não há declaração de dispensa em vigor para revogar.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.company_pcmso_exemption_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER company_pcmso_exemption_guard BEFORE INSERT ON public.company_pcmso_exemption_declarations
  FOR EACH ROW EXECUTE FUNCTION public.company_pcmso_exemption_guard();
