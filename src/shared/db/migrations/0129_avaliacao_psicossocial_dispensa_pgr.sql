CREATE TYPE "public"."psychosocial_evaluation_outcome" AS ENUM('not_identified');--> statement-breakpoint
CREATE TYPE "public"."psychosocial_listening_method" AS ENUM('campaign', 'interview', 'meeting', 'questionnaire', 'other');--> statement-breakpoint
CREATE TABLE "company_pgr_exemption_declarations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"legal_basis" text DEFAULT 'NR-01 1.8.4' NOT NULL,
	"company_size" text,
	"size_evidence" text,
	"digital_declaration_on" date,
	"digital_declaration_reference" text,
	"risk_grade_snapshot" smallint,
	"reason" text,
	"declared_by" text NOT NULL,
	"declared_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_pgr_exemption_kind" CHECK (("company_pgr_exemption_declarations"."kind" = 'declared'
          and "company_pgr_exemption_declarations"."company_size" in ('me', 'epp')
          and char_length(btrim("company_pgr_exemption_declarations"."size_evidence")) between 3 and 500
          and "company_pgr_exemption_declarations"."digital_declaration_on" is not null
          and "company_pgr_exemption_declarations"."risk_grade_snapshot" between 1 and 2
          and "company_pgr_exemption_declarations"."reason" is null)
        or ("company_pgr_exemption_declarations"."kind" = 'revoked'
          and char_length(btrim("company_pgr_exemption_declarations"."reason")) between 10 and 2000
          and "company_pgr_exemption_declarations"."company_size" is null and "company_pgr_exemption_declarations"."size_evidence" is null
          and "company_pgr_exemption_declarations"."digital_declaration_on" is null and "company_pgr_exemption_declarations"."digital_declaration_reference" is null
          and "company_pgr_exemption_declarations"."risk_grade_snapshot" is null)),
	CONSTRAINT "ck_pgr_exemption_reference" CHECK ("company_pgr_exemption_declarations"."digital_declaration_reference" is null or char_length(btrim("company_pgr_exemption_declarations"."digital_declaration_reference")) between 3 and 500)
);
--> statement-breakpoint
ALTER TABLE "company_pgr_exemption_declarations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pgr_ges_psychosocial_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"pgr_id" uuid NOT NULL,
	"ges_id" uuid NOT NULL,
	"outcome" "psychosocial_evaluation_outcome" NOT NULL,
	"justification" text NOT NULL,
	"listening_method" "psychosocial_listening_method" NOT NULL,
	"listening_description" text,
	"campaign_id" uuid,
	"confirmed_by" text NOT NULL,
	"confirmed_on" date NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_pgr_ges_psychosocial_eval_org_pgr_ges" UNIQUE("org_id","pgr_id","ges_id"),
	CONSTRAINT "ck_pgr_ges_psychosocial_eval_justification" CHECK (char_length(btrim("pgr_ges_psychosocial_evaluations"."justification")) >= 20)
);
--> statement-breakpoint
ALTER TABLE "pgr_ges_psychosocial_evaluations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "company_pgr_exemption_declarations" ADD CONSTRAINT "company_pgr_exemption_declarations_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_pgr_exemption_declarations" ADD CONSTRAINT "fk_pgr_exemption_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pgr_ges_psychosocial_evaluations" ADD CONSTRAINT "pgr_ges_psychosocial_evaluations_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pgr_ges_psychosocial_evaluations" ADD CONSTRAINT "pgr_ges_psychosocial_evaluations_pgr_id_pgr_id_fk" FOREIGN KEY ("pgr_id") REFERENCES "public"."pgr"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pgr_ges_psychosocial_evaluations" ADD CONSTRAINT "pgr_ges_psychosocial_evaluations_ges_id_ges_id_fk" FOREIGN KEY ("ges_id") REFERENCES "public"."ges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pgr_ges_psychosocial_evaluations" ADD CONSTRAINT "pgr_ges_psychosocial_evaluations_campaign_id_psychosocial_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."psychosocial_campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_pgr_exemption_company" ON "company_pgr_exemption_declarations" USING btree ("org_id","company_id","declared_at");--> statement-breakpoint
CREATE INDEX "idx_pgr_ges_psychosocial_eval_org_id" ON "pgr_ges_psychosocial_evaluations" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "idx_pgr_ges_psychosocial_eval_pgr_id" ON "pgr_ges_psychosocial_evaluations" USING btree ("pgr_id");--> statement-breakpoint
CREATE POLICY "pgr_exemption_isolation" ON "company_pgr_exemption_declarations" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "pgr_exemption_module_access" ON "company_pgr_exemption_declarations" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "company_pgr_exemption_declarations"."org_id" and cm.company_id = "company_pgr_exemption_declarations"."company_id" and cm.module = 'pgr' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "company_pgr_exemption_declarations"."org_id" and cm.company_id = "company_pgr_exemption_declarations"."company_id" and cm.module = 'pgr' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "pgr_exemption_actor_scope" ON "company_pgr_exemption_declarations" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "company_pgr_exemption_declarations"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "company_pgr_exemption_declarations"."company_id")));--> statement-breakpoint
CREATE POLICY "pgr_exemption_owner_insert" ON "company_pgr_exemption_declarations" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK (exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = current_setting('app.current_actor', true) and m.role in ('owner','org:admin')) and "company_pgr_exemption_declarations"."declared_by" = current_setting('app.current_actor', true));--> statement-breakpoint
CREATE POLICY "pgr_ges_psychosocial_eval_pgr_access" ON "pgr_ges_psychosocial_evaluations" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.pgr parent where parent.id = "pgr_ges_psychosocial_evaluations"."pgr_id" and parent.org_id = "pgr_ges_psychosocial_evaluations"."org_id")) WITH CHECK (exists (select 1 from public.pgr parent where parent.id = "pgr_ges_psychosocial_evaluations"."pgr_id" and parent.org_id = "pgr_ges_psychosocial_evaluations"."org_id"));--> statement-breakpoint
CREATE POLICY "pgr_ges_psychosocial_eval_isolation" ON "pgr_ges_psychosocial_evaluations" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
GRANT SELECT, INSERT ON public.company_pgr_exemption_declarations TO app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pgr_ges_psychosocial_evaluations TO app_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS set_updated_at_pgr_ges_psychosocial_evaluations ON public.pgr_ges_psychosocial_evaluations;--> statement-breakpoint
CREATE TRIGGER set_updated_at_pgr_ges_psychosocial_evaluations BEFORE UPDATE ON public.pgr_ges_psychosocial_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.company_pgr_exemption_guard()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_grade smallint;
  v_last text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('pgr_exemption:' || NEW.org_id || ':' || NEW.company_id::text));
  NEW.declared_at := now();
  SELECT e.kind INTO v_last
    FROM public.company_pgr_exemption_declarations e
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
REVOKE ALL ON FUNCTION public.company_pgr_exemption_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER company_pgr_exemption_guard BEFORE INSERT ON public.company_pgr_exemption_declarations
  FOR EACH ROW EXECUTE FUNCTION public.company_pgr_exemption_guard();
