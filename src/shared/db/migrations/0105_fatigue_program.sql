CREATE TABLE "fatigue_checkin_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"checkin_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"value_number" numeric(5, 2),
	"value_bool" boolean,
	"value_text" text,
	CONSTRAINT "uq_fatigue_checkin_answers_question" UNIQUE("org_id","checkin_id","question_id"),
	CONSTRAINT "ck_fatigue_checkin_answers_one_value" CHECK (num_nonnulls("fatigue_checkin_answers"."value_number", "fatigue_checkin_answers"."value_bool", "fatigue_checkin_answers"."value_text") = 1),
	CONSTRAINT "ck_fatigue_checkin_answers_number" CHECK ("fatigue_checkin_answers"."value_number" is null or "fatigue_checkin_answers"."value_number" between 0 and 24),
	CONSTRAINT "ck_fatigue_checkin_answers_text" CHECK ("fatigue_checkin_answers"."value_text" is null or length(btrim("fatigue_checkin_answers"."value_text")) between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "fatigue_checkin_answers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fatigue_checkins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"program_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"ges_id" uuid,
	"checkin_date" date NOT NULL,
	"channel" text DEFAULT 'health_team' NOT NULL,
	"supersedes_id" uuid,
	"recorded_by_medico_id" uuid NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_fatigue_checkins_identity" UNIQUE("id","org_id"),
	CONSTRAINT "ck_fatigue_checkins_channel" CHECK ("fatigue_checkins"."channel" in ('health_team','worker_portal')),
	CONSTRAINT "ck_fatigue_checkins_worker_portal_disabled" CHECK ("fatigue_checkins"."channel" <> 'worker_portal'),
	CONSTRAINT "ck_fatigue_checkins_supersedes" CHECK ("fatigue_checkins"."supersedes_id" is null or "fatigue_checkins"."supersedes_id" <> "fatigue_checkins"."id")
);
--> statement-breakpoint
ALTER TABLE "fatigue_checkins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fatigue_programs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"objective" text NOT NULL,
	"scope" text NOT NULL,
	"target_ges_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date,
	"min_group_size" integer DEFAULT 5 NOT NULL,
	"responsible_medico_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_fatigue_programs_company" UNIQUE("org_id","company_id"),
	CONSTRAINT "uq_fatigue_programs_identity" UNIQUE("id","org_id","company_id"),
	CONSTRAINT "ck_fatigue_programs_objective" CHECK (length(btrim("fatigue_programs"."objective")) between 1 and 2000),
	CONSTRAINT "ck_fatigue_programs_scope" CHECK (("fatigue_programs"."scope" = 'company' and cardinality("fatigue_programs"."target_ges_ids") = 0) or ("fatigue_programs"."scope" = 'ges' and cardinality("fatigue_programs"."target_ges_ids") between 1 and 200)),
	CONSTRAINT "ck_fatigue_programs_period" CHECK ("fatigue_programs"."period_end" is null or "fatigue_programs"."period_end" >= "fatigue_programs"."period_start"),
	CONSTRAINT "ck_fatigue_programs_min_group" CHECK ("fatigue_programs"."min_group_size" between 3 and 1000)
);
--> statement-breakpoint
ALTER TABLE "fatigue_programs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fatigue_questionnaire_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"program_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by_medico_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_by_medico_id" uuid,
	"published_by" text,
	"published_at" timestamp with time zone,
	CONSTRAINT "uq_fatigue_questionnaire_versions_number" UNIQUE("org_id","program_id","version"),
	CONSTRAINT "uq_fatigue_questionnaire_versions_identity" UNIQUE("id","org_id"),
	CONSTRAINT "uq_fatigue_questionnaire_versions_program" UNIQUE("id","org_id","program_id"),
	CONSTRAINT "ck_fatigue_questionnaire_versions_number" CHECK ("fatigue_questionnaire_versions"."version" > 0),
	CONSTRAINT "ck_fatigue_questionnaire_versions_status" CHECK ("fatigue_questionnaire_versions"."status" in ('draft','published')),
	CONSTRAINT "ck_fatigue_questionnaire_versions_published" CHECK (("fatigue_questionnaire_versions"."status" = 'published') = ("fatigue_questionnaire_versions"."published_at" is not null and "fatigue_questionnaire_versions"."published_by" is not null and "fatigue_questionnaire_versions"."published_by_medico_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "fatigue_questionnaire_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fatigue_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"version_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"source_note" text,
	CONSTRAINT "uq_fatigue_questions_position" UNIQUE("org_id","version_id","position"),
	CONSTRAINT "uq_fatigue_questions_identity" UNIQUE("id","org_id"),
	CONSTRAINT "ck_fatigue_questions_position" CHECK ("fatigue_questions"."position" between 1 and 50),
	CONSTRAINT "ck_fatigue_questions_kind" CHECK ("fatigue_questions"."kind" in ('scale_0_10','yes_no','hours','free_text')),
	CONSTRAINT "ck_fatigue_questions_text" CHECK (length(btrim("fatigue_questions"."text")) between 1 and 500),
	CONSTRAINT "ck_fatigue_questions_source_note" CHECK ("fatigue_questions"."source_note" is null or length(btrim("fatigue_questions"."source_note")) between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "fatigue_questions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fatigue_checkin_answers" ADD CONSTRAINT "fatigue_checkin_answers_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_checkin_answers" ADD CONSTRAINT "fk_fatigue_checkin_answers_checkin" FOREIGN KEY ("checkin_id","org_id") REFERENCES "public"."fatigue_checkins"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_checkin_answers" ADD CONSTRAINT "fk_fatigue_checkin_answers_question" FOREIGN KEY ("question_id","org_id") REFERENCES "public"."fatigue_questions"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_checkins" ADD CONSTRAINT "fatigue_checkins_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_checkins" ADD CONSTRAINT "fk_fatigue_checkins_program" FOREIGN KEY ("program_id","org_id","company_id") REFERENCES "public"."fatigue_programs"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_checkins" ADD CONSTRAINT "fk_fatigue_checkins_version" FOREIGN KEY ("version_id","org_id","program_id") REFERENCES "public"."fatigue_questionnaire_versions"("id","org_id","program_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_checkins" ADD CONSTRAINT "fk_fatigue_checkins_employee" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_checkins" ADD CONSTRAINT "fk_fatigue_checkins_supersedes" FOREIGN KEY ("supersedes_id","org_id") REFERENCES "public"."fatigue_checkins"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_programs" ADD CONSTRAINT "fatigue_programs_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_programs" ADD CONSTRAINT "fk_fatigue_programs_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_questionnaire_versions" ADD CONSTRAINT "fatigue_questionnaire_versions_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_questionnaire_versions" ADD CONSTRAINT "fk_fatigue_questionnaire_versions_program" FOREIGN KEY ("program_id","org_id","company_id") REFERENCES "public"."fatigue_programs"("id","org_id","company_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_questions" ADD CONSTRAINT "fatigue_questions_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_questions" ADD CONSTRAINT "fk_fatigue_questions_version" FOREIGN KEY ("version_id","org_id") REFERENCES "public"."fatigue_questionnaire_versions"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_fatigue_checkins_supersedes" ON "fatigue_checkins" USING btree ("org_id","supersedes_id") WHERE "fatigue_checkins"."supersedes_id" is not null;--> statement-breakpoint
CREATE INDEX "idx_fatigue_checkins_program" ON "fatigue_checkins" USING btree ("org_id","program_id","version_id");--> statement-breakpoint
CREATE INDEX "idx_fatigue_checkins_employee" ON "fatigue_checkins" USING btree ("org_id","company_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_fatigue_questionnaire_versions_one_draft" ON "fatigue_questionnaire_versions" USING btree ("org_id","program_id") WHERE "fatigue_questionnaire_versions"."status" = 'draft';--> statement-breakpoint
CREATE POLICY "fatigue_checkin_answers_isolation" ON "fatigue_checkin_answers" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "fatigue_checkin_answers_checkin_scope" ON "fatigue_checkin_answers" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.fatigue_checkins c where c.id = "fatigue_checkin_answers"."checkin_id" and c.org_id = "fatigue_checkin_answers"."org_id")) WITH CHECK (exists (select 1 from public.fatigue_checkins c where c.id = "fatigue_checkin_answers"."checkin_id" and c.org_id = "fatigue_checkin_answers"."org_id"));--> statement-breakpoint
CREATE POLICY "fatigue_checkin_answers_insert" ON "fatigue_checkin_answers" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK (exists (select 1 from public.fatigue_checkins c where c.id = "fatigue_checkin_answers"."checkin_id" and c.org_id = "fatigue_checkin_answers"."org_id" and c.recorded_by = current_setting('app.current_actor', true) and c.recorded_at = now()));--> statement-breakpoint
CREATE POLICY "fatigue_checkins_isolation" ON "fatigue_checkins" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "fatigue_checkins_module_access" ON "fatigue_checkins" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "fatigue_checkins"."org_id" and cm.company_id = "fatigue_checkins"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "fatigue_checkins"."org_id" and cm.company_id = "fatigue_checkins"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "fatigue_checkins_clinician" ON "fatigue_checkins" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.actor_clinical_medico_ids("fatigue_checkins"."org_id") c(medico_id)
        where true
          and (exists (select 1 from public.health_exams h
                where h.org_id = "fatigue_checkins"."org_id" and h.company_id = "fatigue_checkins"."company_id"
                  and h.employee_id = "fatigue_checkins"."employee_id" and h.doctor_id = c.medico_id)
            or exists (select 1 from public.pcmso_coordinator_assignments a
                where a.org_id = "fatigue_checkins"."org_id" and a.company_id = "fatigue_checkins"."company_id" and a.medico_id = c.medico_id
                  and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)))))) WITH CHECK (exists (select 1 from public.actor_clinical_medico_ids("fatigue_checkins"."org_id") c(medico_id)
        where true
          and (exists (select 1 from public.health_exams h
                where h.org_id = "fatigue_checkins"."org_id" and h.company_id = "fatigue_checkins"."company_id"
                  and h.employee_id = "fatigue_checkins"."employee_id" and h.doctor_id = c.medico_id)
            or exists (select 1 from public.pcmso_coordinator_assignments a
                where a.org_id = "fatigue_checkins"."org_id" and a.company_id = "fatigue_checkins"."company_id" and a.medico_id = c.medico_id
                  and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))))));--> statement-breakpoint
CREATE POLICY "fatigue_checkins_insert" ON "fatigue_checkins" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("fatigue_checkins"."recorded_by" = current_setting('app.current_actor', true) and exists (select 1 from public.actor_clinical_medico_ids("fatigue_checkins"."org_id") c(medico_id)
        where true and c.medico_id = "fatigue_checkins"."recorded_by_medico_id"
          and (exists (select 1 from public.health_exams h
                where h.org_id = "fatigue_checkins"."org_id" and h.company_id = "fatigue_checkins"."company_id"
                  and h.employee_id = "fatigue_checkins"."employee_id" and h.doctor_id = c.medico_id)
            or exists (select 1 from public.pcmso_coordinator_assignments a
                where a.org_id = "fatigue_checkins"."org_id" and a.company_id = "fatigue_checkins"."company_id" and a.medico_id = c.medico_id
                  and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))))));--> statement-breakpoint
CREATE POLICY "fatigue_programs_isolation" ON "fatigue_programs" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "fatigue_programs_module_access" ON "fatigue_programs" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "fatigue_programs"."org_id" and cm.company_id = "fatigue_programs"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "fatigue_programs"."org_id" and cm.company_id = "fatigue_programs"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "fatigue_programs_insert" ON "fatigue_programs" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("fatigue_programs"."created_by" = current_setting('app.current_actor', true) and "fatigue_programs"."updated_by" = current_setting('app.current_actor', true) and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = "fatigue_programs"."org_id" and a.company_id = "fatigue_programs"."company_id" and a.medico_id = "fatigue_programs"."responsible_medico_id"
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
CREATE POLICY "fatigue_programs_update" ON "fatigue_programs" AS RESTRICTIVE FOR UPDATE TO "app_runtime" USING (exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = "fatigue_programs"."org_id" and a.company_id = "fatigue_programs"."company_id"
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))) WITH CHECK ("fatigue_programs"."updated_by" = current_setting('app.current_actor', true) and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = "fatigue_programs"."org_id" and a.company_id = "fatigue_programs"."company_id" and a.medico_id = "fatigue_programs"."responsible_medico_id"
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
CREATE POLICY "fatigue_questionnaire_versions_isolation" ON "fatigue_questionnaire_versions" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "fatigue_questionnaire_versions_module_access" ON "fatigue_questionnaire_versions" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "fatigue_questionnaire_versions"."org_id" and cm.company_id = "fatigue_questionnaire_versions"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "fatigue_questionnaire_versions"."org_id" and cm.company_id = "fatigue_questionnaire_versions"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "fatigue_questionnaire_versions_insert" ON "fatigue_questionnaire_versions" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("fatigue_questionnaire_versions"."created_by" = current_setting('app.current_actor', true) and "fatigue_questionnaire_versions"."status" = 'draft' and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = "fatigue_questionnaire_versions"."org_id" and a.company_id = "fatigue_questionnaire_versions"."company_id" and a.medico_id = "fatigue_questionnaire_versions"."created_by_medico_id"
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
CREATE POLICY "fatigue_questionnaire_versions_update" ON "fatigue_questionnaire_versions" AS RESTRICTIVE FOR UPDATE TO "app_runtime" USING ("fatigue_questionnaire_versions"."status" = 'draft' and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = "fatigue_questionnaire_versions"."org_id" and a.company_id = "fatigue_questionnaire_versions"."company_id"
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))) WITH CHECK ("fatigue_questionnaire_versions"."published_by" = current_setting('app.current_actor', true) and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = "fatigue_questionnaire_versions"."org_id" and a.company_id = "fatigue_questionnaire_versions"."company_id" and a.medico_id = "fatigue_questionnaire_versions"."published_by_medico_id"
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
CREATE POLICY "fatigue_questionnaire_versions_delete" ON "fatigue_questionnaire_versions" AS RESTRICTIVE FOR DELETE TO "app_runtime" USING ("fatigue_questionnaire_versions"."status" = 'draft' and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = "fatigue_questionnaire_versions"."org_id" and a.company_id = "fatigue_questionnaire_versions"."company_id"
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
CREATE POLICY "fatigue_questions_isolation" ON "fatigue_questions" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "fatigue_questions_version_scope" ON "fatigue_questions" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.fatigue_questionnaire_versions v where v.id = "fatigue_questions"."version_id" and v.org_id = "fatigue_questions"."org_id")) WITH CHECK (exists (select 1 from public.fatigue_questionnaire_versions v where v.id = "fatigue_questions"."version_id" and v.org_id = "fatigue_questions"."org_id"));--> statement-breakpoint
CREATE POLICY "fatigue_questions_insert" ON "fatigue_questions" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK (exists (select 1 from public.fatigue_questionnaire_versions v
        where v.id = "fatigue_questions"."version_id" and v.org_id = "fatigue_questions"."org_id" and v.status = 'draft'
          and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = v.org_id and a.company_id = v.company_id
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))));--> statement-breakpoint
CREATE POLICY "fatigue_questions_delete" ON "fatigue_questions" AS RESTRICTIVE FOR DELETE TO "app_runtime" USING (exists (select 1 from public.fatigue_questionnaire_versions v
        where v.id = "fatigue_questions"."version_id" and v.org_id = "fatigue_questions"."org_id" and v.status = 'draft'
          and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = v.org_id and a.company_id = v.company_id
          and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))));--> statement-breakpoint
-- Custom (NOB-142): programa de fadiga. O escritório lê o programa; só o coordenador em vigor
-- grava (policies). Sem DELETE: desligar o programa encerra novos check-ins e guarda o histórico.
REVOKE ALL ON public.fatigue_programs FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.fatigue_programs TO app_runtime;--> statement-breakpoint
GRANT UPDATE (enabled, objective, scope, target_ges_ids, period_start, period_end, min_group_size, responsible_medico_id, updated_by, updated_at) ON public.fatigue_programs TO app_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS set_updated_at_fatigue_programs ON public.fatigue_programs;--> statement-breakpoint
CREATE TRIGGER set_updated_at_fatigue_programs BEFORE UPDATE ON public.fatigue_programs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
-- Custom (NOB-142): versões do questionário. Só rascunho sai (DELETE) e só a publicação muda a
-- linha; publicada é imutável (gatilho com mensagem própria, além das policies).
REVOKE ALL ON public.fatigue_questionnaire_versions FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.fatigue_questionnaire_versions TO app_runtime;--> statement-breakpoint
GRANT UPDATE (status, published_at, published_by, published_by_medico_id) ON public.fatigue_questionnaire_versions TO app_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.fatigue_questionnaire_versions_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'published' THEN
    RAISE EXCEPTION 'Versão publicada do questionário de fadiga é imutável.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_questionnaire_version_immutable';
  END IF;
  IF (NEW.id, NEW.org_id, NEW.company_id, NEW.program_id, NEW.version, NEW.created_by_medico_id,
      NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.org_id, OLD.company_id, OLD.program_id, OLD.version, OLD.created_by_medico_id,
      OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'A identificação da versão do questionário não muda.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_questionnaire_version_immutable';
  END IF;
  IF NEW.status = 'published' AND NOT EXISTS (
       SELECT 1 FROM public.fatigue_questions q
        WHERE q.version_id = NEW.id AND q.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'O questionário só é publicado com ao menos uma pergunta.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_questionnaire_version_empty';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS fatigue_questionnaire_versions_guard ON public.fatigue_questionnaire_versions;--> statement-breakpoint
CREATE TRIGGER fatigue_questionnaire_versions_guard BEFORE UPDATE ON public.fatigue_questionnaire_versions
  FOR EACH ROW EXECUTE FUNCTION public.fatigue_questionnaire_versions_guard();--> statement-breakpoint
-- Custom (NOB-142): perguntas só entram ou mudam em versão rascunho (a exclusão segue a policy).
REVOKE ALL ON public.fatigue_questions FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.fatigue_questions TO app_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.fatigue_questions_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM public.fatigue_questionnaire_versions v
        WHERE v.id = NEW.version_id AND v.org_id = NEW.org_id AND v.status = 'draft')
     OR (TG_OP = 'UPDATE' AND NOT EXISTS (
       SELECT 1 FROM public.fatigue_questionnaire_versions v
        WHERE v.id = OLD.version_id AND v.org_id = OLD.org_id AND v.status = 'draft')) THEN
    RAISE EXCEPTION 'Versão publicada do questionário de fadiga é imutável.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_questionnaire_version_immutable';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS fatigue_questions_guard ON public.fatigue_questions;--> statement-breakpoint
CREATE TRIGGER fatigue_questions_guard BEFORE INSERT OR UPDATE ON public.fatigue_questions
  FOR EACH ROW EXECUTE FUNCTION public.fatigue_questions_guard();--> statement-breakpoint
-- Custom (NOB-142): check-ins e respostas são dado clínico só de inclusão (correção = nova linha
-- com supersedes_id). O canal worker_portal é recusado com mensagem própria (também pelo CHECK)
-- até existir o portal do trabalhador (NOB-122/123). O gatilho confere programa ligado, versão
-- publicada vigente, data no período, funcionário da empresa e do público-alvo, e fixa o GES.
REVOKE ALL ON public.fatigue_checkins FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.fatigue_checkins TO app_runtime;--> statement-breakpoint
REVOKE ALL ON public.fatigue_checkin_answers FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.fatigue_checkin_answers TO app_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.fatigue_checkins_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  prog record;
  ver record;
  emp record;
  prev record;
BEGIN
  IF NEW.channel = 'worker_portal' THEN
    RAISE EXCEPTION 'Portal do trabalhador indisponível (NOB-122/123).'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_worker_portal_unavailable';
  END IF;
  SELECT p.enabled, p.scope, p.target_ges_ids, p.period_start, p.period_end INTO prog
    FROM public.fatigue_programs p
   WHERE p.id = NEW.program_id AND p.org_id = NEW.org_id AND p.company_id = NEW.company_id;
  IF NOT FOUND OR NOT prog.enabled THEN
    RAISE EXCEPTION 'Programa de fadiga desligado ou inexistente: check-in não registrado.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_program_enabled';
  END IF;
  SELECT v.status, v.version INTO ver
    FROM public.fatigue_questionnaire_versions v
   WHERE v.id = NEW.version_id AND v.org_id = NEW.org_id AND v.program_id = NEW.program_id;
  IF NOT FOUND OR ver.status <> 'published' OR EXISTS (
       SELECT 1 FROM public.fatigue_questionnaire_versions n
        WHERE n.org_id = NEW.org_id AND n.program_id = NEW.program_id
          AND n.status = 'published' AND n.version > ver.version) THEN
    RAISE EXCEPTION 'O check-in usa a versão publicada vigente do questionário.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_current_version';
  END IF;
  IF NEW.checkin_date < prog.period_start
     OR (prog.period_end IS NOT NULL AND NEW.checkin_date > prog.period_end)
     OR NEW.checkin_date > (now() at time zone 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'Data do check-in fora do período do programa ou no futuro.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_period';
  END IF;
  SELECT e.company_id, e.ges_id INTO emp
    FROM public.employees e
   WHERE e.id = NEW.employee_id AND e.org_id = NEW.org_id;
  IF NOT FOUND OR emp.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'Funcionário não pertence à empresa do programa.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_employee';
  END IF;
  IF prog.scope = 'ges' AND (emp.ges_id IS NULL OR NOT (emp.ges_id = ANY (prog.target_ges_ids))) THEN
    RAISE EXCEPTION 'Funcionário fora do público-alvo do programa.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_scope';
  END IF;
  NEW.ges_id := emp.ges_id;
  IF NEW.supersedes_id IS NOT NULL THEN
    SELECT c.employee_id, c.program_id INTO prev
      FROM public.fatigue_checkins c
     WHERE c.id = NEW.supersedes_id AND c.org_id = NEW.org_id;
    IF NOT FOUND OR prev.employee_id <> NEW.employee_id OR prev.program_id <> NEW.program_id THEN
      RAISE EXCEPTION 'A correção substitui um check-in do mesmo trabalhador no mesmo programa.'
        USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_supersedes_scope';
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS fatigue_checkins_guard ON public.fatigue_checkins;--> statement-breakpoint
CREATE TRIGGER fatigue_checkins_guard BEFORE INSERT ON public.fatigue_checkins
  FOR EACH ROW EXECUTE FUNCTION public.fatigue_checkins_guard();--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.fatigue_checkin_answers_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  chk record;
  q record;
BEGIN
  SELECT c.version_id INTO chk
    FROM public.fatigue_checkins c
   WHERE c.id = NEW.checkin_id AND c.org_id = NEW.org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Check-in inexistente.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkin_answers_question';
  END IF;
  SELECT x.kind, x.version_id INTO q
    FROM public.fatigue_questions x
   WHERE x.id = NEW.question_id AND x.org_id = NEW.org_id;
  IF NOT FOUND OR q.version_id <> chk.version_id THEN
    RAISE EXCEPTION 'A resposta é de uma pergunta da versão do check-in.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkin_answers_question';
  END IF;
  IF (q.kind = 'scale_0_10' AND (NEW.value_number IS NULL OR NEW.value_number > 10
        OR NEW.value_number <> trunc(NEW.value_number)))
     OR (q.kind = 'hours' AND NEW.value_number IS NULL)
     OR (q.kind = 'yes_no' AND NEW.value_bool IS NULL)
     OR (q.kind = 'free_text' AND NEW.value_text IS NULL) THEN
    RAISE EXCEPTION 'Resposta incompatível com o tipo da pergunta.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkin_answers_kind';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS fatigue_checkin_answers_guard ON public.fatigue_checkin_answers;--> statement-breakpoint
CREATE TRIGGER fatigue_checkin_answers_guard BEFORE INSERT ON public.fatigue_checkin_answers
  FOR EACH ROW EXECUTE FUNCTION public.fatigue_checkin_answers_guard();--> statement-breakpoint
-- Custom (NOB-142): agregados que a empresa vê. SECURITY DEFINER porque o escritório não lê
-- nenhuma linha individual (RLS clínica); a função confere o tenant da sessão e o módulo Medicina
-- e devolve só células seguras, sem identificação:
-- (1) célula (grupo x pergunta) com menos trabalhadores distintos que o mínimo do programa sai
--     como insufficient, sem números;
-- (2) complementar: se alguma célula do detalhamento (GES ou sem GES) de uma pergunta é
--     insuficiente, todo o detalhamento dessa pergunta sai como withheld (o total da empresa menos
--     os GES visíveis revelaria o suprimido); o total da empresa continua;
-- (3) texto livre nunca é agregado; check-in substituído por correção não conta.
-- O app repete a mesma regra (domains/medicine/fatigue-program.ts) e calcula média, mediana e
-- faixas a partir dos valores das células seguras; os valores nunca saem do servidor.
CREATE OR REPLACE FUNCTION public.fatigue_program_aggregate_cells(p_program_id uuid, p_version_id uuid)
RETURNS TABLE (cell_group text, cell_ges_id uuid, cell_question_id uuid, cell_status text,
  cell_workers integer, cell_answers integer, cell_values numeric[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  WITH prog AS (
    SELECT p.id, p.org_id, p.min_group_size
      FROM public.fatigue_programs p
     WHERE p.id = p_program_id
       AND p.org_id = current_setting('app.current_org', true)
       AND EXISTS (SELECT 1 FROM public.company_modules cm
                    WHERE cm.org_id = p.org_id AND cm.company_id = p.company_id
                      AND cm.module = 'medicine' AND cm.enabled = true)
  ), ver AS (
    SELECT v.id, v.org_id
      FROM public.fatigue_questionnaire_versions v
      JOIN prog ON prog.id = v.program_id AND prog.org_id = v.org_id
     WHERE v.id = p_version_id AND v.status = 'published'
  ), current_checkins AS (
    SELECT c.id, c.org_id, c.employee_id, c.ges_id
      FROM public.fatigue_checkins c
      JOIN ver ON ver.id = c.version_id AND ver.org_id = c.org_id
     WHERE NOT EXISTS (SELECT 1 FROM public.fatigue_checkins s
                        WHERE s.org_id = c.org_id AND s.supersedes_id = c.id)
  ), answer_values AS (
    SELECT cc.employee_id, cc.ges_id, a.question_id,
           CASE WHEN q.kind = 'yes_no' THEN (CASE WHEN a.value_bool THEN 1 ELSE 0 END)::numeric
                ELSE a.value_number END AS value
      FROM current_checkins cc
      JOIN public.fatigue_checkin_answers a ON a.checkin_id = cc.id AND a.org_id = cc.org_id
      JOIN public.fatigue_questions q ON q.id = a.question_id AND q.org_id = a.org_id
     WHERE q.kind <> 'free_text'
  ), cells AS (
    SELECT 'company'::text AS grp, NULL::uuid AS ges, question_id AS qid,
           count(DISTINCT employee_id)::int AS workers, count(*)::int AS answers,
           array_agg(value ORDER BY value) AS vals
      FROM answer_values GROUP BY question_id
    UNION ALL
    SELECT CASE WHEN ges_id IS NULL THEN 'no_ges' ELSE 'ges' END, ges_id, question_id,
           count(DISTINCT employee_id)::int, count(*)::int, array_agg(value ORDER BY value)
      FROM answer_values GROUP BY ges_id, question_id
  ), flagged AS (
    SELECT cells.*, cells.workers >= (SELECT min_group_size FROM prog) AS sufficient FROM cells
  ), classified AS (
    SELECT f.*,
           CASE WHEN NOT f.sufficient THEN 'insufficient'
                WHEN f.grp <> 'company' AND EXISTS (
                  SELECT 1 FROM flagged b
                   WHERE b.qid = f.qid AND b.grp <> 'company' AND NOT b.sufficient) THEN 'withheld'
                ELSE 'ok' END AS status
      FROM flagged f
  )
  SELECT grp, ges, qid, status,
         CASE WHEN status = 'ok' THEN workers END,
         CASE WHEN status = 'ok' THEN answers END,
         CASE WHEN status = 'ok' THEN vals END
    FROM classified
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.fatigue_program_aggregate_cells(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.fatigue_program_aggregate_cells(uuid, uuid) TO app_runtime;
