CREATE TYPE "public"."health_campaign_status" AS ENUM('planned', 'in_progress', 'done', 'cancelled');--> statement-breakpoint
CREATE TABLE "company_health_campaign_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"snapshot" jsonb NOT NULL,
	"actor" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_company_health_campaign_events_type" CHECK ("company_health_campaign_events"."event_type" in ('created','updated','status_changed','deleted')),
	CONSTRAINT "ck_company_health_campaign_events_status" CHECK (("company_health_campaign_events"."from_status" is null or "company_health_campaign_events"."from_status" in ('planned','in_progress','done','cancelled')) and ("company_health_campaign_events"."to_status" is null or "company_health_campaign_events"."to_status" in ('planned','in_progress','done','cancelled')))
);
--> statement-breakpoint
ALTER TABLE "company_health_campaign_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "company_health_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"catalog_code" text,
	"catalog_version" text,
	"reference_year" integer NOT NULL,
	"theme" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"target_audience" text NOT NULL,
	"responsible_name" text NOT NULL,
	"responsible_user_id" text,
	"status" "health_campaign_status" DEFAULT 'planned' NOT NULL,
	"objective" text,
	"goal" text,
	"indicator" text,
	"notes" text,
	"performed_on" date,
	"execution_record" text,
	"participants_count" integer,
	"evidence_path" text,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_company_health_campaigns_catalog" CHECK (("company_health_campaigns"."catalog_code" is null) = ("company_health_campaigns"."catalog_version" is null) and ("company_health_campaigns"."catalog_code" is null or "company_health_campaigns"."catalog_code" ~ '^[A-Z0-9][A-Z0-9-]{1,63}$')),
	CONSTRAINT "ck_company_health_campaigns_required" CHECK (length(btrim("company_health_campaigns"."theme")) between 1 and 200 and length(btrim("company_health_campaigns"."target_audience")) between 1 and 500 and length(btrim("company_health_campaigns"."responsible_name")) between 1 and 200),
	CONSTRAINT "ck_company_health_campaigns_period" CHECK ("company_health_campaigns"."period_end" >= "company_health_campaigns"."period_start" and "company_health_campaigns"."reference_year" = extract(year from "company_health_campaigns"."period_start")::int and "company_health_campaigns"."reference_year" between 2000 and 2100),
	CONSTRAINT "ck_company_health_campaigns_done" CHECK ("company_health_campaigns"."status" <> 'done' or ("company_health_campaigns"."performed_on" is not null and "company_health_campaigns"."execution_record" is not null and length(btrim("company_health_campaigns"."execution_record")) > 0)),
	CONSTRAINT "ck_company_health_campaigns_participants" CHECK ("company_health_campaigns"."participants_count" is null or "company_health_campaigns"."participants_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "company_health_campaigns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "company_health_campaign_events" ADD CONSTRAINT "company_health_campaign_events_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_health_campaign_events" ADD CONSTRAINT "fk_company_health_campaign_events_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_health_campaigns" ADD CONSTRAINT "company_health_campaigns_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_health_campaigns" ADD CONSTRAINT "fk_company_health_campaigns_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_company_health_campaign_events_campaign" ON "company_health_campaign_events" USING btree ("org_id","campaign_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_company_health_campaigns_catalog_year" ON "company_health_campaigns" USING btree ("org_id","company_id","catalog_code","reference_year");--> statement-breakpoint
CREATE INDEX "idx_company_health_campaigns_period" ON "company_health_campaigns" USING btree ("org_id","company_id","period_start");--> statement-breakpoint
CREATE POLICY "company_health_campaign_events_isolation" ON "company_health_campaign_events" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "company_health_campaign_events_module_access" ON "company_health_campaign_events" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "company_health_campaign_events"."org_id" and cm.company_id = "company_health_campaign_events"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "company_health_campaign_events"."org_id" and cm.company_id = "company_health_campaign_events"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "company_health_campaign_events_insert" ON "company_health_campaign_events" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("company_health_campaign_events"."actor" = current_setting('app.current_actor', true));--> statement-breakpoint
CREATE POLICY "company_health_campaigns_isolation" ON "company_health_campaigns" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "company_health_campaigns_module_access" ON "company_health_campaigns" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "company_health_campaigns"."org_id" and cm.company_id = "company_health_campaigns"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "company_health_campaigns"."org_id" and cm.company_id = "company_health_campaigns"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "company_health_campaigns_insert" ON "company_health_campaigns" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("company_health_campaigns"."created_by" = current_setting('app.current_actor', true) and "company_health_campaigns"."updated_by" = current_setting('app.current_actor', true));--> statement-breakpoint
CREATE POLICY "company_health_campaigns_update" ON "company_health_campaigns" AS RESTRICTIVE FOR UPDATE TO "app_runtime" USING (true) WITH CHECK ("company_health_campaigns"."updated_by" = current_setting('app.current_actor', true));--> statement-breakpoint
CREATE POLICY "company_health_campaigns_delete" ON "company_health_campaigns" AS RESTRICTIVE FOR DELETE TO "app_runtime" USING ("company_health_campaigns"."status" = 'planned');--> statement-breakpoint
-- Custom (NOB-108): campanhas de saúde da empresa são CRUD do escritório; a exclusão fica
-- restrita a campanha planejada pela policy de DELETE.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.company_health_campaigns TO app_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS set_updated_at_company_health_campaigns ON public.company_health_campaigns;--> statement-breakpoint
CREATE TRIGGER set_updated_at_company_health_campaigns BEFORE UPDATE ON public.company_health_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
-- Custom (NOB-108): histórico das campanhas é só inclusão (sem UPDATE/DELETE para o app_runtime).
GRANT SELECT, INSERT ON public.company_health_campaign_events TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.company_health_campaign_events FROM app_runtime;--> statement-breakpoint
-- Custom (NOB-108): transições de situação permitidas, repetidas no banco (a aplicação confere
-- antes com mensagem própria). Realizada é final; cancelada só volta a planejada.
CREATE OR REPLACE FUNCTION public.company_health_campaigns_status_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'planned' AND NEW.status IN ('in_progress', 'done', 'cancelled'))
    OR (OLD.status = 'in_progress' AND NEW.status IN ('done', 'cancelled', 'planned'))
    OR (OLD.status = 'cancelled' AND NEW.status = 'planned')
  ) THEN
    RAISE EXCEPTION 'Mudança de situação da campanha de saúde não permitida: % para %.', OLD.status, NEW.status
      USING ERRCODE = '23514', CONSTRAINT = 'company_health_campaigns_status_transition';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_company_health_campaigns_status ON public.company_health_campaigns;--> statement-breakpoint
CREATE TRIGGER trg_company_health_campaigns_status BEFORE UPDATE OF status ON public.company_health_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.company_health_campaigns_status_guard();
