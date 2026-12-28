CREATE TABLE "pcmso_text_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"block_key" text NOT NULL,
	"version" integer NOT NULL,
	"body" text NOT NULL,
	"reverted_to_default" boolean DEFAULT false NOT NULL,
	"adopted_default_sha256" text,
	"template_version" text NOT NULL,
	"authored_by_medico_id" uuid NOT NULL,
	"authored_by_user" text NOT NULL,
	"authored_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_pcmso_text_blocks_version" UNIQUE("org_id","company_id","block_key","version"),
	CONSTRAINT "ck_pcmso_text_blocks_key" CHECK ("pcmso_text_blocks"."block_key" ~ '^[a-z][a-z_]{2,63}$'),
	CONSTRAINT "ck_pcmso_text_blocks_version" CHECK ("pcmso_text_blocks"."version" > 0),
	CONSTRAINT "ck_pcmso_text_blocks_body" CHECK (length(btrim("pcmso_text_blocks"."body")) > 0 and length("pcmso_text_blocks"."body") <= 8000),
	CONSTRAINT "ck_pcmso_text_blocks_adopted" CHECK (("pcmso_text_blocks"."reverted_to_default" and "pcmso_text_blocks"."adopted_default_sha256" is not null and "pcmso_text_blocks"."adopted_default_sha256" ~ '^[0-9a-f]{64}$') or (not "pcmso_text_blocks"."reverted_to_default" and "pcmso_text_blocks"."adopted_default_sha256" is null)),
	CONSTRAINT "ck_pcmso_text_blocks_template" CHECK (length(btrim("pcmso_text_blocks"."template_version")) > 0)
);
--> statement-breakpoint
ALTER TABLE "pcmso_text_blocks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pcmso_text_blocks" ADD CONSTRAINT "pcmso_text_blocks_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_text_blocks" ADD CONSTRAINT "pcmso_text_blocks_company_id_org_id_companies_id_org_id_fk" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_pcmso_text_blocks_company" ON "pcmso_text_blocks" USING btree ("org_id","company_id","block_key");--> statement-breakpoint
CREATE POLICY "pcmso_text_blocks_isolation" ON "pcmso_text_blocks" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "pcmso_text_blocks_module_access" ON "pcmso_text_blocks" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "pcmso_text_blocks"."org_id" and cm.company_id = "pcmso_text_blocks"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "pcmso_text_blocks"."org_id" and cm.company_id = "pcmso_text_blocks"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "pcmso_text_blocks_insert" ON "pcmso_text_blocks" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("pcmso_text_blocks"."authored_by_user" = current_setting('app.current_actor', true) and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = "pcmso_text_blocks"."org_id" and a.company_id = "pcmso_text_blocks"."company_id"
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id = "pcmso_text_blocks"."authored_by_medico_id"
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
-- Custom (NOB-109): blocos de texto do PCMSO são só inclusão (sem UPDATE/DELETE para o app_runtime).
GRANT SELECT, INSERT ON public.pcmso_text_blocks TO app_runtime;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.pcmso_text_blocks FROM app_runtime;
