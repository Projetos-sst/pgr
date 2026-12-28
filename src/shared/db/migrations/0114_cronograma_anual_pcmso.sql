ALTER TABLE "company_health_campaigns" ADD CONSTRAINT "uq_company_health_campaigns_identity" UNIQUE("id","org_id","company_id");--> statement-breakpoint
CREATE TABLE "pcmso_action_cycles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"start_month" date NOT NULL,
	"end_month" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"baselined_at" timestamp with time zone,
	"baselined_by" text,
	"baseline_sha256" text,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"note" text,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_pcmso_action_cycles_start" UNIQUE("org_id","company_id","start_month"),
	CONSTRAINT "uq_pcmso_action_cycles_identity" UNIQUE("id","org_id","company_id"),
	CONSTRAINT "ck_pcmso_action_cycles_months" CHECK (extract(day from "pcmso_action_cycles"."start_month") = 1 and "pcmso_action_cycles"."end_month" = ("pcmso_action_cycles"."start_month" + interval '11 months')::date),
	CONSTRAINT "ck_pcmso_action_cycles_status" CHECK ("pcmso_action_cycles"."status" in ('draft','baselined','closed')),
	CONSTRAINT "ck_pcmso_action_cycles_baselined" CHECK (("pcmso_action_cycles"."status" = 'draft') = ("pcmso_action_cycles"."baselined_at" is null)
        and ("pcmso_action_cycles"."baselined_at" is null) = ("pcmso_action_cycles"."baselined_by" is null)
        and ("pcmso_action_cycles"."baselined_at" is null) = ("pcmso_action_cycles"."baseline_sha256" is null)
        and ("pcmso_action_cycles"."baseline_sha256" is null or "pcmso_action_cycles"."baseline_sha256" ~ '^[0-9a-f]{64}$')),
	CONSTRAINT "ck_pcmso_action_cycles_closed" CHECK (("pcmso_action_cycles"."status" = 'closed') = ("pcmso_action_cycles"."closed_at" is not null)
        and ("pcmso_action_cycles"."closed_at" is null) = ("pcmso_action_cycles"."closed_by" is null)),
	CONSTRAINT "ck_pcmso_action_cycles_note" CHECK ("pcmso_action_cycles"."note" is null or char_length("pcmso_action_cycles"."note") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "pcmso_action_cycles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pcmso_schedule_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"item_number" smallint NOT NULL,
	"category" text NOT NULL,
	"source_kind" text NOT NULL,
	"exam_type" text,
	"exam_scope" text,
	"health_campaign_id" uuid,
	"what" text NOT NULL,
	"who" text NOT NULL,
	"how" text NOT NULL,
	"where" text NOT NULL,
	"why" text NOT NULL,
	"responsible_user_id" text,
	"planned_months" date[] DEFAULT '{}'::date[] NOT NULL,
	"added_after_baseline" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_pcmso_schedule_actions_item" UNIQUE("cycle_id","item_number"),
	CONSTRAINT "uq_pcmso_schedule_actions_scope" UNIQUE("id","org_id","cycle_id"),
	CONSTRAINT "ck_pcmso_schedule_actions_category" CHECK ("pcmso_schedule_actions"."category" in ('pcmso_elaboration','pcmso_review','occupational_exams','complementary_exams','campaign','immunization','educational','inspection','analytical_report','report_presentation','other')),
	CONSTRAINT "ck_pcmso_schedule_actions_source" CHECK ("pcmso_schedule_actions"."source_kind" in ('pcmso_signature','nominal_exams','on_demand_exams','health_campaign','manual','analytical_report_finalized','analytical_report_presented')),
	CONSTRAINT "ck_pcmso_schedule_actions_pairing" CHECK (("pcmso_schedule_actions"."category" in ('pcmso_elaboration','pcmso_review') and "pcmso_schedule_actions"."source_kind" = 'pcmso_signature')
        or ("pcmso_schedule_actions"."category" = 'occupational_exams' and "pcmso_schedule_actions"."source_kind" in ('nominal_exams','on_demand_exams'))
        or ("pcmso_schedule_actions"."category" = 'complementary_exams' and "pcmso_schedule_actions"."source_kind" = 'nominal_exams')
        or ("pcmso_schedule_actions"."category" = 'campaign' and "pcmso_schedule_actions"."source_kind" = 'health_campaign')
        or ("pcmso_schedule_actions"."category" = 'immunization' and "pcmso_schedule_actions"."source_kind" in ('health_campaign','manual'))
        or ("pcmso_schedule_actions"."category" in ('educational','inspection','other') and "pcmso_schedule_actions"."source_kind" = 'manual')
        or ("pcmso_schedule_actions"."category" = 'analytical_report' and "pcmso_schedule_actions"."source_kind" = 'analytical_report_finalized')
        or ("pcmso_schedule_actions"."category" = 'report_presentation' and "pcmso_schedule_actions"."source_kind" = 'analytical_report_presented')),
	CONSTRAINT "ck_pcmso_schedule_actions_exam" CHECK (("pcmso_schedule_actions"."source_kind" = 'health_campaign') = ("pcmso_schedule_actions"."health_campaign_id" is not null)
        and ("pcmso_schedule_actions"."source_kind" in ('nominal_exams','on_demand_exams')) = ("pcmso_schedule_actions"."exam_type" is not null)
        and ("pcmso_schedule_actions"."source_kind" = 'nominal_exams') = ("pcmso_schedule_actions"."exam_scope" is not null)
        and ("pcmso_schedule_actions"."exam_scope" is null or "pcmso_schedule_actions"."exam_scope" in ('clinical','complementary'))
        and ("pcmso_schedule_actions"."source_kind" <> 'nominal_exams' or "pcmso_schedule_actions"."exam_type" in ('admissional','periodic'))
        and ("pcmso_schedule_actions"."source_kind" <> 'on_demand_exams' or "pcmso_schedule_actions"."exam_type" in ('admissional','return_to_work','change_of_function','dismissal'))
        and ("pcmso_schedule_actions"."category" <> 'complementary_exams' or "pcmso_schedule_actions"."exam_scope" = 'complementary')
        and ("pcmso_schedule_actions"."category" <> 'occupational_exams' or "pcmso_schedule_actions"."exam_scope" is distinct from 'complementary')),
	CONSTRAINT "ck_pcmso_schedule_actions_months" CHECK (("pcmso_schedule_actions"."source_kind" not in ('nominal_exams','on_demand_exams') or cardinality("pcmso_schedule_actions"."planned_months") = 0)
        and cardinality("pcmso_schedule_actions"."planned_months") <= 12),
	CONSTRAINT "ck_pcmso_schedule_actions_text" CHECK (char_length(btrim("pcmso_schedule_actions"."what")) between 1 and 2000 and char_length(btrim("pcmso_schedule_actions"."who")) between 1 and 2000
        and char_length(btrim("pcmso_schedule_actions"."how")) between 1 and 2000 and char_length(btrim("pcmso_schedule_actions"."where")) between 1 and 2000
        and char_length(btrim("pcmso_schedule_actions"."why")) between 1 and 2000
        and ("pcmso_schedule_actions"."notes" is null or char_length("pcmso_schedule_actions"."notes") <= 2000)
        and ("pcmso_schedule_actions"."responsible_user_id" is null or char_length("pcmso_schedule_actions"."responsible_user_id") <= 200)
        and "pcmso_schedule_actions"."item_number" > 0)
);
--> statement-breakpoint
ALTER TABLE "pcmso_schedule_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pcmso_schedule_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"action_id" uuid,
	"kind" text NOT NULL,
	"slot_month" date,
	"from_month" date,
	"to_month" date,
	"performed_on" date,
	"evidence_reference" text,
	"reason" text,
	"snapshot" jsonb,
	"voids_id" uuid,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_pcmso_schedule_events_scope" UNIQUE("id","org_id","cycle_id"),
	CONSTRAINT "ck_pcmso_schedule_events_kind" CHECK ("pcmso_schedule_events"."kind" in ('baselined','closed','action_added','action_updated','rescheduled','performed','justified','cancelled','note','voided')),
	CONSTRAINT "ck_pcmso_schedule_events_months" CHECK (("pcmso_schedule_events"."slot_month" is null or extract(day from "pcmso_schedule_events"."slot_month") = 1)
        and ("pcmso_schedule_events"."from_month" is null or extract(day from "pcmso_schedule_events"."from_month") = 1)
        and ("pcmso_schedule_events"."to_month" is null or extract(day from "pcmso_schedule_events"."to_month") = 1)),
	CONSTRAINT "ck_pcmso_schedule_events_action" CHECK (("pcmso_schedule_events"."kind" in ('baselined','closed')) = ("pcmso_schedule_events"."action_id" is null)),
	CONSTRAINT "ck_pcmso_schedule_events_rescheduled" CHECK (("pcmso_schedule_events"."kind" = 'rescheduled') = ("pcmso_schedule_events"."to_month" is not null)
        and ("pcmso_schedule_events"."kind" = 'rescheduled') = ("pcmso_schedule_events"."from_month" is not null)
        and ("pcmso_schedule_events"."kind" <> 'rescheduled' or ("pcmso_schedule_events"."slot_month" is not null and "pcmso_schedule_events"."to_month" <> "pcmso_schedule_events"."from_month"
          and char_length(btrim("pcmso_schedule_events"."reason")) between 10 and 2000))),
	CONSTRAINT "ck_pcmso_schedule_events_performed" CHECK (("pcmso_schedule_events"."kind" = 'performed') = ("pcmso_schedule_events"."performed_on" is not null)
        and ("pcmso_schedule_events"."kind" = 'performed') = ("pcmso_schedule_events"."evidence_reference" is not null)
        and ("pcmso_schedule_events"."kind" <> 'performed' or ("pcmso_schedule_events"."slot_month" is not null and char_length(btrim("pcmso_schedule_events"."evidence_reference")) between 5 and 500))),
	CONSTRAINT "ck_pcmso_schedule_events_reason" CHECK (("pcmso_schedule_events"."kind" not in ('justified','cancelled','voided') or char_length(btrim(coalesce("pcmso_schedule_events"."reason", ''))) between 10 and 2000)
        and ("pcmso_schedule_events"."kind" <> 'justified' or "pcmso_schedule_events"."slot_month" is not null)
        and ("pcmso_schedule_events"."kind" <> 'note' or char_length(btrim(coalesce("pcmso_schedule_events"."reason", ''))) between 3 and 2000)
        and ("pcmso_schedule_events"."reason" is null or char_length("pcmso_schedule_events"."reason") <= 2000)),
	CONSTRAINT "ck_pcmso_schedule_events_void" CHECK (("pcmso_schedule_events"."kind" = 'voided') = ("pcmso_schedule_events"."voids_id" is not null) and ("pcmso_schedule_events"."voids_id" is null or "pcmso_schedule_events"."voids_id" <> "pcmso_schedule_events"."id")),
	CONSTRAINT "ck_pcmso_schedule_events_snapshot" CHECK (("pcmso_schedule_events"."kind" in ('baselined','action_added','action_updated')) = ("pcmso_schedule_events"."snapshot" is not null))
);
--> statement-breakpoint
ALTER TABLE "pcmso_schedule_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pcmso_schedule_exam_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"action_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"exam_type" text NOT NULL,
	"procedure_code" text NOT NULL,
	"other_description" text,
	"occurrence" smallint DEFAULT 0 NOT NULL,
	"due_month" date NOT NULL,
	"basis" text NOT NULL,
	"basis_date" date NOT NULL,
	"carried_over" boolean DEFAULT false NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_pcmso_schedule_exam_targets_values" CHECK ("pcmso_schedule_exam_targets"."exam_type" in ('admissional','periodic') and "pcmso_schedule_exam_targets"."basis" in ('last_exam','admission')
        and "pcmso_schedule_exam_targets"."procedure_code" ~ '^[0-9]{4}$' and "pcmso_schedule_exam_targets"."occurrence" >= 0
        and extract(day from "pcmso_schedule_exam_targets"."due_month") = 1
        and ("pcmso_schedule_exam_targets"."other_description" is null or char_length("pcmso_schedule_exam_targets"."other_description") <= 500))
);
--> statement-breakpoint
ALTER TABLE "pcmso_schedule_exam_targets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pcmso_action_cycles" ADD CONSTRAINT "pcmso_action_cycles_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_action_cycles" ADD CONSTRAINT "fk_pcmso_action_cycles_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_actions" ADD CONSTRAINT "pcmso_schedule_actions_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_actions" ADD CONSTRAINT "fk_pcmso_schedule_actions_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_actions" ADD CONSTRAINT "fk_pcmso_schedule_actions_cycle" FOREIGN KEY ("cycle_id","org_id","company_id") REFERENCES "public"."pcmso_action_cycles"("id","org_id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_actions" ADD CONSTRAINT "fk_pcmso_schedule_actions_campaign" FOREIGN KEY ("health_campaign_id","org_id","company_id") REFERENCES "public"."company_health_campaigns"("id","org_id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_events" ADD CONSTRAINT "pcmso_schedule_events_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_events" ADD CONSTRAINT "fk_pcmso_schedule_events_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_events" ADD CONSTRAINT "fk_pcmso_schedule_events_cycle" FOREIGN KEY ("cycle_id","org_id","company_id") REFERENCES "public"."pcmso_action_cycles"("id","org_id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_events" ADD CONSTRAINT "fk_pcmso_schedule_events_action" FOREIGN KEY ("action_id","org_id","cycle_id") REFERENCES "public"."pcmso_schedule_actions"("id","org_id","cycle_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_events" ADD CONSTRAINT "fk_pcmso_schedule_events_voids" FOREIGN KEY ("voids_id","org_id","cycle_id") REFERENCES "public"."pcmso_schedule_events"("id","org_id","cycle_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_exam_targets" ADD CONSTRAINT "pcmso_schedule_exam_targets_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_exam_targets" ADD CONSTRAINT "fk_pcmso_schedule_exam_targets_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_exam_targets" ADD CONSTRAINT "fk_pcmso_schedule_exam_targets_cycle" FOREIGN KEY ("cycle_id","org_id","company_id") REFERENCES "public"."pcmso_action_cycles"("id","org_id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_exam_targets" ADD CONSTRAINT "fk_pcmso_schedule_exam_targets_action" FOREIGN KEY ("action_id","org_id","cycle_id") REFERENCES "public"."pcmso_schedule_actions"("id","org_id","cycle_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcmso_schedule_exam_targets" ADD CONSTRAINT "fk_pcmso_schedule_exam_targets_employee" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pcmso_schedule_actions_campaign" ON "pcmso_schedule_actions" USING btree ("cycle_id","health_campaign_id") WHERE "pcmso_schedule_actions"."health_campaign_id" is not null;--> statement-breakpoint
CREATE INDEX "idx_pcmso_schedule_actions_campaign" ON "pcmso_schedule_actions" USING btree ("org_id","health_campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pcmso_schedule_events_voids" ON "pcmso_schedule_events" USING btree ("voids_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pcmso_schedule_events_cycle_once" ON "pcmso_schedule_events" USING btree ("cycle_id","kind") WHERE "pcmso_schedule_events"."kind" in ('baselined','closed');--> statement-breakpoint
CREATE INDEX "idx_pcmso_schedule_events_cycle" ON "pcmso_schedule_events" USING btree ("org_id","cycle_id","recorded_at");--> statement-breakpoint
CREATE INDEX "idx_pcmso_schedule_events_action" ON "pcmso_schedule_events" USING btree ("action_id","slot_month");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pcmso_schedule_exam_targets" ON "pcmso_schedule_exam_targets" USING btree ("cycle_id","employee_id","exam_type","procedure_code",coalesce("other_description", ''),"occurrence");--> statement-breakpoint
CREATE INDEX "idx_pcmso_schedule_exam_targets_employee" ON "pcmso_schedule_exam_targets" USING btree ("org_id","cycle_id","employee_id");--> statement-breakpoint
CREATE INDEX "idx_pcmso_schedule_exam_targets_employee_fk" ON "pcmso_schedule_exam_targets" USING btree ("org_id","employee_id");--> statement-breakpoint
CREATE POLICY "pcmso_action_cycles_isolation" ON "pcmso_action_cycles" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "pcmso_action_cycles_module_access" ON "pcmso_action_cycles" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "pcmso_action_cycles"."org_id" and cm.company_id = "pcmso_action_cycles"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "pcmso_action_cycles"."org_id" and cm.company_id = "pcmso_action_cycles"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "pcmso_action_cycles_insert" ON "pcmso_action_cycles" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("pcmso_action_cycles"."created_by" = current_setting('app.current_actor', true) and "pcmso_action_cycles"."updated_by" = current_setting('app.current_actor', true) and exists (select 1 from public.org_memberships om where om.org_id = "pcmso_action_cycles"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')));--> statement-breakpoint
CREATE POLICY "pcmso_action_cycles_update" ON "pcmso_action_cycles" AS RESTRICTIVE FOR UPDATE TO "app_runtime" USING ("pcmso_action_cycles"."status" <> 'closed') WITH CHECK ("pcmso_action_cycles"."updated_by" = current_setting('app.current_actor', true) and exists (select 1 from public.org_memberships om where om.org_id = "pcmso_action_cycles"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')));--> statement-breakpoint
CREATE POLICY "pcmso_action_cycles_delete" ON "pcmso_action_cycles" AS RESTRICTIVE FOR DELETE TO "app_runtime" USING ("pcmso_action_cycles"."status" = 'draft');--> statement-breakpoint
CREATE POLICY "pcmso_schedule_actions_isolation" ON "pcmso_schedule_actions" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "pcmso_schedule_actions_module_access" ON "pcmso_schedule_actions" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "pcmso_schedule_actions"."org_id" and cm.company_id = "pcmso_schedule_actions"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "pcmso_schedule_actions"."org_id" and cm.company_id = "pcmso_schedule_actions"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "pcmso_schedule_actions_insert" ON "pcmso_schedule_actions" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("pcmso_schedule_actions"."created_by" = current_setting('app.current_actor', true) and "pcmso_schedule_actions"."updated_by" = current_setting('app.current_actor', true) and exists (select 1 from public.org_memberships om where om.org_id = "pcmso_schedule_actions"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')));--> statement-breakpoint
CREATE POLICY "pcmso_schedule_actions_update" ON "pcmso_schedule_actions" AS RESTRICTIVE FOR UPDATE TO "app_runtime" USING (exists (select 1 from public.pcmso_action_cycles c where c.id = "pcmso_schedule_actions"."cycle_id" and c.org_id = "pcmso_schedule_actions"."org_id" and c.status <> 'closed')) WITH CHECK ("pcmso_schedule_actions"."updated_by" = current_setting('app.current_actor', true) and exists (select 1 from public.org_memberships om where om.org_id = "pcmso_schedule_actions"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')));--> statement-breakpoint
CREATE POLICY "pcmso_schedule_actions_delete" ON "pcmso_schedule_actions" AS RESTRICTIVE FOR DELETE TO "app_runtime" USING (exists (select 1 from public.pcmso_action_cycles c where c.id = "pcmso_schedule_actions"."cycle_id" and c.org_id = "pcmso_schedule_actions"."org_id" and c.status = 'draft'));--> statement-breakpoint
CREATE POLICY "pcmso_schedule_events_isolation" ON "pcmso_schedule_events" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "pcmso_schedule_events_module_access" ON "pcmso_schedule_events" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "pcmso_schedule_events"."org_id" and cm.company_id = "pcmso_schedule_events"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "pcmso_schedule_events"."org_id" and cm.company_id = "pcmso_schedule_events"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "pcmso_schedule_events_insert" ON "pcmso_schedule_events" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("pcmso_schedule_events"."recorded_by" = current_setting('app.current_actor', true) and exists (select 1 from public.org_memberships om where om.org_id = "pcmso_schedule_events"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')));--> statement-breakpoint
CREATE POLICY "pcmso_schedule_exam_targets_isolation" ON "pcmso_schedule_exam_targets" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "pcmso_schedule_exam_targets_module_access" ON "pcmso_schedule_exam_targets" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "pcmso_schedule_exam_targets"."org_id" and cm.company_id = "pcmso_schedule_exam_targets"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "pcmso_schedule_exam_targets"."org_id" and cm.company_id = "pcmso_schedule_exam_targets"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "pcmso_schedule_exam_targets_insert" ON "pcmso_schedule_exam_targets" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("pcmso_schedule_exam_targets"."created_by" = current_setting('app.current_actor', true) and exists (select 1 from public.org_memberships om where om.org_id = "pcmso_schedule_exam_targets"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')));--> statement-breakpoint
-- Custom (NOB-110, F5a): ciclos e ações são cadastro do escritório (exclusão só em rascunho pelas policies).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pcmso_action_cycles TO app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pcmso_schedule_actions TO app_runtime;--> statement-breakpoint
-- Custom (NOB-110, F5a): eventos e metas são só inclusão (sem UPDATE/DELETE para o app_runtime).
GRANT SELECT, INSERT ON public.pcmso_schedule_events TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.pcmso_schedule_events FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.pcmso_schedule_exam_targets TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.pcmso_schedule_exam_targets FROM app_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS set_updated_at_pcmso_action_cycles ON public.pcmso_action_cycles;--> statement-breakpoint
CREATE TRIGGER set_updated_at_pcmso_action_cycles BEFORE UPDATE ON public.pcmso_action_cycles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
DROP TRIGGER IF EXISTS set_updated_at_pcmso_schedule_actions ON public.pcmso_schedule_actions;--> statement-breakpoint
CREATE TRIGGER set_updated_at_pcmso_schedule_actions BEFORE UPDATE ON public.pcmso_schedule_actions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
-- Custom (NOB-110, F5a): guarda do ciclo. Sem sobreposição de meses entre ciclos da mesma empresa
-- (trava por empresa; o projeto não usa btree_gist), transições draft -> baselined -> closed (cada
-- uma exige o evento correspondente), mês inicial só muda em rascunho, aprovação e encerramento
-- imutáveis depois de gravados. INVOKER: só vê o que a RLS do ator vê.
CREATE OR REPLACE FUNCTION public.pcmso_action_cycle_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  NEW.end_month := (NEW.start_month + interval '11 months')::date;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.company_id IS DISTINCT FROM OLD.company_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Empresa e autoria do ciclo não mudam.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_action_cycle_guard';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
         (OLD.status = 'draft' AND NEW.status = 'baselined')
      OR (OLD.status = 'baselined' AND NEW.status = 'closed')) THEN
      RAISE EXCEPTION 'Mudança de situação do ciclo não permitida: % para %.', OLD.status, NEW.status
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_action_cycle_guard';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'baselined' AND NOT EXISTS (
         SELECT 1 FROM public.pcmso_schedule_events e
         WHERE e.cycle_id = NEW.id AND e.org_id = NEW.org_id AND e.kind = 'baselined') THEN
      RAISE EXCEPTION 'A aprovação da programação exige o registro da linha de base.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_action_cycle_guard';
    END IF;
    IF OLD.status = 'baselined' AND NEW.status = 'closed' AND NOT EXISTS (
         SELECT 1 FROM public.pcmso_schedule_events e
         WHERE e.cycle_id = NEW.id AND e.org_id = NEW.org_id AND e.kind = 'closed') THEN
      RAISE EXCEPTION 'O encerramento do ciclo exige o registro do encerramento.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_action_cycle_guard';
    END IF;
    IF NEW.start_month IS DISTINCT FROM OLD.start_month AND OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'O mês inicial só muda com o ciclo em rascunho.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_action_cycle_guard';
    END IF;
    IF OLD.baselined_at IS NOT NULL AND (NEW.baselined_at, NEW.baselined_by, NEW.baseline_sha256)
       IS DISTINCT FROM (OLD.baselined_at, OLD.baselined_by, OLD.baseline_sha256) THEN
      RAISE EXCEPTION 'A aprovação da programação não muda depois de gravada.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_action_cycle_guard';
    END IF;
    IF OLD.closed_at IS NOT NULL AND (NEW.closed_at, NEW.closed_by)
       IS DISTINCT FROM (OLD.closed_at, OLD.closed_by) THEN
      RAISE EXCEPTION 'O encerramento do ciclo não muda depois de gravado.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_action_cycle_guard';
    END IF;
    IF NEW.start_month IS NOT DISTINCT FROM OLD.start_month THEN
      RETURN NEW;
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pcmso_action_cycle:' || NEW.org_id || ':' || NEW.company_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.pcmso_action_cycles c
    WHERE c.org_id = NEW.org_id AND c.company_id = NEW.company_id AND c.id <> NEW.id
      AND c.start_month <> NEW.start_month
      AND c.start_month <= NEW.end_month AND c.end_month >= NEW.start_month) THEN
    RAISE EXCEPTION 'Os meses do ciclo se sobrepõem a outro ciclo da empresa.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_action_cycle_overlap';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_pcmso_action_cycle_guard ON public.pcmso_action_cycles;--> statement-breakpoint
CREATE TRIGGER trg_pcmso_action_cycle_guard BEFORE INSERT OR UPDATE ON public.pcmso_action_cycles
  FOR EACH ROW EXECUTE FUNCTION public.pcmso_action_cycle_guard();--> statement-breakpoint
-- Custom (NOB-110, F5a): guarda da ação. A programação original (planned_months) só muda com o
-- ciclo em rascunho; categoria, fonte, exame, campanha, item e vínculo nunca mudam; ciclo
-- encerrado não aceita ação nova nem alteração; meses no ciclo, dia 1, sem repetição.
CREATE OR REPLACE FUNCTION public.pcmso_schedule_action_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  c record;
BEGIN
  SELECT status, start_month, end_month INTO c FROM public.pcmso_action_cycles
  WHERE id = NEW.cycle_id AND org_id = NEW.org_id AND company_id = NEW.company_id;
  IF NOT FOUND THEN
    -- Ciclo invisível (outro escritório, Medicina desligada) ou inexistente: a RLS ou a FK recusam.
    RETURN NEW;
  END IF;
  IF c.status = 'closed' THEN
    RAISE EXCEPTION 'Ciclo encerrado não aceita ação nova nem alteração.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_action_guard';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.added_after_baseline := (c.status <> 'draft');
  ELSE
    IF (NEW.org_id, NEW.company_id, NEW.cycle_id, NEW.item_number, NEW.category, NEW.source_kind,
        NEW.exam_type, NEW.exam_scope, NEW.health_campaign_id, NEW.added_after_baseline,
        NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.org_id, OLD.company_id, OLD.cycle_id, OLD.item_number, OLD.category, OLD.source_kind,
        OLD.exam_type, OLD.exam_scope, OLD.health_campaign_id, OLD.added_after_baseline,
        OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Categoria, fonte do realizado, exame, campanha e item da ação não mudam.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_action_guard';
    END IF;
    IF NEW.planned_months IS DISTINCT FROM OLD.planned_months AND c.status <> 'draft' THEN
      RAISE EXCEPTION 'A programação original não muda depois da aprovação: registre uma reprogramação.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_action_planned_months';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(NEW.planned_months) AS m
             WHERE m IS NULL OR extract(day from m) <> 1 OR m < c.start_month OR m > c.end_month) THEN
    RAISE EXCEPTION 'Mês programado fora do ciclo (use o dia 1 de um dos 12 meses).'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_action_planned_months';
  END IF;
  IF cardinality(NEW.planned_months) <> (SELECT count(DISTINCT m) FROM unnest(NEW.planned_months) AS m) THEN
    RAISE EXCEPTION 'Mês programado repetido.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_action_planned_months';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_pcmso_schedule_action_guard ON public.pcmso_schedule_actions;--> statement-breakpoint
CREATE TRIGGER trg_pcmso_schedule_action_guard BEFORE INSERT OR UPDATE ON public.pcmso_schedule_actions
  FOR EACH ROW EXECUTE FUNCTION public.pcmso_schedule_action_guard();--> statement-breakpoint
-- Custom (NOB-110, F5a): guarda dos eventos (regras que dependem de outros eventos ficam aqui, não
-- na policy, para evitar a recursão 42P17). Aprovação só em rascunho; registros só com a
-- programação aprovada; ciclo encerrado aceita só nota e anulação. Reprogramação: mês de origem =
-- mês atual do slot, destino no ciclo, slot não realizado nem cancelado; a ação fica travada (FOR
-- UPDATE) para duas reprogramações simultâneas não passarem. Realização manual só em fonte manual,
-- data não futura (America/Sao_Paulo), uma ativa por slot. Justificativa só depois que o mês atual
-- do slot termina. Anulação só da última reprogramação do slot, ou de realização, justificativa,
-- cancelamento ou nota da mesma ação.
CREATE OR REPLACE FUNCTION public.pcmso_schedule_event_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  c record;
  a record;
  v record;
  cur date;
  today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  is_done boolean;
  is_cancelled boolean;
BEGIN
  NEW.recorded_at := clock_timestamp();
  SELECT status, start_month, end_month INTO c FROM public.pcmso_action_cycles
  WHERE id = NEW.cycle_id AND org_id = NEW.org_id AND company_id = NEW.company_id;
  IF NOT FOUND THEN
    -- Ciclo invisível (outro escritório, Medicina desligada) ou inexistente: a RLS ou a FK recusam.
    RETURN NEW;
  END IF;
  IF NEW.kind = 'baselined' THEN
    IF c.status <> 'draft' THEN
      RAISE EXCEPTION 'A programação deste ciclo já foi aprovada.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.kind = 'closed' THEN
    IF c.status <> 'baselined' THEN
      RAISE EXCEPTION 'Só ciclo com programação aprovada é encerrado.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
    END IF;
    RETURN NEW;
  END IF;
  IF c.status = 'draft' THEN
    RAISE EXCEPTION 'Registros do cronograma só depois da aprovação da programação.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
  END IF;
  IF c.status = 'closed' AND NEW.kind NOT IN ('note', 'voided') THEN
    RAISE EXCEPTION 'Ciclo encerrado aceita só nota e anulação de registro.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
  END IF;
  IF c.status = 'baselined' THEN
    SELECT id, source_kind, planned_months INTO a FROM public.pcmso_schedule_actions
    WHERE id = NEW.action_id AND org_id = NEW.org_id AND cycle_id = NEW.cycle_id FOR UPDATE;
  ELSE
    SELECT id, source_kind, planned_months INTO a FROM public.pcmso_schedule_actions
    WHERE id = NEW.action_id AND org_id = NEW.org_id AND cycle_id = NEW.cycle_id;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ação não encontrada neste ciclo.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
  END IF;
  IF NEW.kind IN ('action_added', 'action_updated') THEN
    RETURN NEW;
  END IF;
  IF NEW.kind = 'voided' THEN
    SELECT id, kind, action_id, slot_month, recorded_at INTO v FROM public.pcmso_schedule_events
    WHERE id = NEW.voids_id AND org_id = NEW.org_id AND cycle_id = NEW.cycle_id;
    IF NOT FOUND OR v.action_id IS DISTINCT FROM NEW.action_id
       OR v.kind NOT IN ('rescheduled', 'performed', 'justified', 'cancelled', 'note') THEN
      RAISE EXCEPTION 'Só se anula reprogramação, realização, justificativa, cancelamento ou nota da mesma ação.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
    END IF;
    IF v.kind = 'rescheduled' AND EXISTS (
         SELECT 1 FROM public.pcmso_schedule_events e
         WHERE e.action_id = v.action_id AND e.slot_month = v.slot_month AND e.kind = 'rescheduled'
           AND (e.recorded_at, e.id) > (v.recorded_at, v.id)
           AND NOT EXISTS (SELECT 1 FROM public.pcmso_schedule_events x WHERE x.voids_id = e.id)) THEN
      RAISE EXCEPTION 'Só a última reprogramação do mês pode ser anulada.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
    END IF;
    NEW.slot_month := v.slot_month;
    RETURN NEW;
  END IF;
  IF NEW.slot_month IS NOT NULL AND NOT (NEW.slot_month = ANY (a.planned_months)) THEN
    RAISE EXCEPTION 'O mês informado não é um mês programado (original) desta ação.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
  END IF;
  IF NEW.kind = 'note' THEN
    RETURN NEW;
  END IF;
  is_cancelled := EXISTS (
    SELECT 1 FROM public.pcmso_schedule_events e
    WHERE e.action_id = NEW.action_id AND e.kind = 'cancelled'
      AND (e.slot_month IS NULL OR e.slot_month = NEW.slot_month)
      AND NOT EXISTS (SELECT 1 FROM public.pcmso_schedule_events x WHERE x.voids_id = e.id));
  IF NEW.kind = 'cancelled' THEN
    IF is_cancelled THEN
      RAISE EXCEPTION 'Esta ação (ou este mês) já está cancelada.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
    END IF;
  END IF;
  IF NEW.slot_month IS NULL THEN
    RETURN NEW;
  END IF;
  is_done := EXISTS (
    SELECT 1 FROM public.pcmso_schedule_events e
    WHERE e.action_id = NEW.action_id AND e.slot_month = NEW.slot_month AND e.kind = 'performed'
      AND NOT EXISTS (SELECT 1 FROM public.pcmso_schedule_events x WHERE x.voids_id = e.id));
  SELECT coalesce((
    SELECT e.to_month FROM public.pcmso_schedule_events e
    WHERE e.action_id = NEW.action_id AND e.slot_month = NEW.slot_month AND e.kind = 'rescheduled'
      AND NOT EXISTS (SELECT 1 FROM public.pcmso_schedule_events x WHERE x.voids_id = e.id)
    ORDER BY e.recorded_at DESC, e.id DESC LIMIT 1), NEW.slot_month) INTO cur;
  IF NEW.kind = 'cancelled' THEN
    IF is_done THEN
      RAISE EXCEPTION 'Mês já realizado não é cancelado (anule a realização antes).'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
    END IF;
    RETURN NEW;
  END IF;
  IF is_cancelled THEN
    RAISE EXCEPTION 'Mês cancelado não recebe registro.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
  END IF;
  IF NEW.kind = 'rescheduled' THEN
    IF is_done THEN
      RAISE EXCEPTION 'Mês já realizado não é reprogramado.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
    END IF;
    IF NEW.from_month IS DISTINCT FROM cur THEN
      RAISE EXCEPTION 'O mês de origem não é o mês atual programado (outra reprogramação foi registrada).'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_reschedule';
    END IF;
    IF NEW.to_month < c.start_month OR NEW.to_month > c.end_month THEN
      RAISE EXCEPTION 'O novo mês precisa estar dentro do ciclo.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_reschedule';
    END IF;
  ELSIF NEW.kind = 'performed' THEN
    IF a.source_kind <> 'manual' THEN
      RAISE EXCEPTION 'Fonte automática: o realizado vem do fato registrado no sistema, não de registro manual.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_performed';
    END IF;
    IF NEW.performed_on > today THEN
      RAISE EXCEPTION 'A data da realização não pode ser futura.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_performed';
    END IF;
    IF is_done THEN
      RAISE EXCEPTION 'Já há realização registrada para este mês (anule a anterior para corrigir).'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_performed';
    END IF;
  ELSIF NEW.kind = 'justified' THEN
    IF is_done THEN
      RAISE EXCEPTION 'Mês realizado não precisa de justificativa de atraso.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
    END IF;
    IF cur >= date_trunc('month', today)::date THEN
      RAISE EXCEPTION 'Só se justifica o atraso depois que o mês programado termina.'
        USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_event_guard';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_pcmso_schedule_event_guard ON public.pcmso_schedule_events;--> statement-breakpoint
CREATE TRIGGER trg_pcmso_schedule_event_guard BEFORE INSERT ON public.pcmso_schedule_events
  FOR EACH ROW EXECUTE FUNCTION public.pcmso_schedule_event_guard();--> statement-breakpoint
-- Custom (NOB-110, F5a): metas nominais só na aprovação (ciclo em rascunho), ligadas a uma ação de
-- metas nominais do mesmo tipo e escopo, de trabalhador da mesma empresa, com mês até o fim do
-- ciclo; "atrasado herdado" = mês anterior ao início (calculado aqui).
CREATE OR REPLACE FUNCTION public.pcmso_schedule_exam_target_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  c record;
  a record;
BEGIN
  SELECT status, start_month, end_month INTO c FROM public.pcmso_action_cycles
  WHERE id = NEW.cycle_id AND org_id = NEW.org_id AND company_id = NEW.company_id;
  IF NOT FOUND THEN
    -- Ciclo invisível (outro escritório, Medicina desligada) ou inexistente: a RLS ou a FK recusam.
    RETURN NEW;
  END IF;
  IF c.status <> 'draft' THEN
    RAISE EXCEPTION 'Metas de exame só são gravadas na aprovação da programação (ciclo em rascunho).'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_exam_target_guard';
  END IF;
  SELECT source_kind, exam_type, exam_scope INTO a FROM public.pcmso_schedule_actions
  WHERE id = NEW.action_id AND org_id = NEW.org_id AND cycle_id = NEW.cycle_id;
  IF NOT FOUND OR a.source_kind <> 'nominal_exams' OR a.exam_type <> NEW.exam_type
     OR a.exam_scope <> (CASE WHEN NEW.procedure_code = '0295' THEN 'clinical' ELSE 'complementary' END) THEN
    RAISE EXCEPTION 'A meta precisa de uma ação de metas nominais do mesmo tipo e escopo de exame.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_exam_target_guard';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.employees e
                 WHERE e.id = NEW.employee_id AND e.org_id = NEW.org_id AND e.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Trabalhador de outra empresa.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_exam_target_guard';
  END IF;
  IF NEW.due_month > c.end_month THEN
    RAISE EXCEPTION 'Mês previsto da meta depois do fim do ciclo.'
      USING ERRCODE = '23514', CONSTRAINT = 'pcmso_schedule_exam_target_guard';
  END IF;
  NEW.carried_over := NEW.due_month < c.start_month;
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_pcmso_schedule_exam_target_guard ON public.pcmso_schedule_exam_targets;--> statement-breakpoint
CREATE TRIGGER trg_pcmso_schedule_exam_target_guard BEFORE INSERT ON public.pcmso_schedule_exam_targets
  FOR EACH ROW EXECUTE FUNCTION public.pcmso_schedule_exam_target_guard();
