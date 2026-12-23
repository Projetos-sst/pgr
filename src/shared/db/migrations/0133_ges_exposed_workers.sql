CREATE TABLE "pgr_ges_exposed_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"pgr_id" uuid NOT NULL,
	"ges_id" uuid NOT NULL,
	"computed" integer NOT NULL,
	"informed" integer,
	"effective" integer NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_pgr_ges_exposed_snapshots_org_pgr_ges" UNIQUE("org_id","pgr_id","ges_id")
);
--> statement-breakpoint
ALTER TABLE "pgr_ges_exposed_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ges" ADD COLUMN "exposed_workers_informed" integer;--> statement-breakpoint
ALTER TABLE "ges" ADD COLUMN "exposed_workers_reason" text;--> statement-breakpoint
ALTER TABLE "ges" ADD COLUMN "exposed_workers_informed_by" text;--> statement-breakpoint
ALTER TABLE "ges" ADD COLUMN "exposed_workers_informed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pgr_ges_exposed_snapshots" ADD CONSTRAINT "pgr_ges_exposed_snapshots_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pgr_ges_exposed_snapshots" ADD CONSTRAINT "pgr_ges_exposed_snapshots_pgr_id_pgr_id_fk" FOREIGN KEY ("pgr_id") REFERENCES "public"."pgr"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pgr_ges_exposed_snapshots" ADD CONSTRAINT "pgr_ges_exposed_snapshots_ges_id_ges_id_fk" FOREIGN KEY ("ges_id") REFERENCES "public"."ges"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_pgr_ges_exposed_snapshots_org_pgr" ON "pgr_ges_exposed_snapshots" USING btree ("org_id","pgr_id");--> statement-breakpoint
CREATE INDEX "idx_pgr_ges_exposed_snapshots_ges_id" ON "pgr_ges_exposed_snapshots" USING btree ("ges_id");--> statement-breakpoint
ALTER TABLE "ges" ADD CONSTRAINT "ges_exposed_workers_informed_positive" CHECK ("ges"."exposed_workers_informed" is null or "ges"."exposed_workers_informed" > 0);--> statement-breakpoint
ALTER TABLE "ges" ADD CONSTRAINT "ges_exposed_workers_all_or_none" CHECK (("ges"."exposed_workers_informed" is null and "ges"."exposed_workers_reason" is null and "ges"."exposed_workers_informed_by" is null and "ges"."exposed_workers_informed_at" is null) or ("ges"."exposed_workers_informed" is not null and "ges"."exposed_workers_reason" is not null and "ges"."exposed_workers_informed_by" is not null and "ges"."exposed_workers_informed_at" is not null));--> statement-breakpoint
ALTER TABLE "ges" ADD CONSTRAINT "ges_exposed_workers_reason_min_length" CHECK ("ges"."exposed_workers_reason" is null or char_length(trim("ges"."exposed_workers_reason")) >= 10);--> statement-breakpoint
CREATE POLICY "pgr_ges_exposed_snapshots_module_access" ON "pgr_ges_exposed_snapshots" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.pgr parent where parent.id = "pgr_ges_exposed_snapshots"."pgr_id" and parent.org_id = "pgr_ges_exposed_snapshots"."org_id")) WITH CHECK (exists (select 1 from public.pgr parent where parent.id = "pgr_ges_exposed_snapshots"."pgr_id" and parent.org_id = "pgr_ges_exposed_snapshots"."org_id"));--> statement-breakpoint
CREATE POLICY "pgr_ges_exposed_snapshots_isolation" ON "pgr_ges_exposed_snapshots" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.pgr_ges_exposed_snapshots TO app_runtime;
