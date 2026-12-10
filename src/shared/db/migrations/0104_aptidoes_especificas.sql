CREATE TABLE "health_exam_specific_aptitude_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"health_exam_id" uuid NOT NULL,
	"activity_code" text,
	"kind" text NOT NULL,
	"result_before" text,
	"result_after" text,
	"notes_before" text,
	"notes_after" text,
	"medico_before" uuid,
	"medico_after" uuid,
	"actor" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_health_exam_specific_aptitude_events_kind" CHECK ("health_exam_specific_aptitude_events"."kind" in ('recorded','changed','withdrawn','examiner_changed'))
);
--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitude_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "health_exam_specific_aptitudes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"health_exam_id" uuid NOT NULL,
	"activity_code" text NOT NULL,
	"result" text NOT NULL,
	"notes" text,
	"recorded_by" text NOT NULL,
	"recorded_by_medico_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_health_exam_specific_aptitudes" UNIQUE("org_id","health_exam_id","activity_code"),
	CONSTRAINT "ck_health_exam_specific_aptitudes_code" CHECK ("health_exam_specific_aptitudes"."activity_code" in ('height_work','confined_space','ionizing_radiation')),
	CONSTRAINT "ck_health_exam_specific_aptitudes_result" CHECK ("health_exam_specific_aptitudes"."result" in ('fit','unfit')),
	CONSTRAINT "ck_health_exam_specific_aptitudes_notes" CHECK ("health_exam_specific_aptitudes"."notes" is null or char_length("health_exam_specific_aptitudes"."notes") <= 500)
);
--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitudes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "medical_exam_plan_critical_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"exposure_group" text NOT NULL,
	"job_role" text DEFAULT '' NOT NULL,
	"ges_id" uuid,
	"activity_code" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_exam_plan_critical_activities_code" CHECK ("medical_exam_plan_critical_activities"."activity_code" in ('height_work','confined_space','ionizing_radiation')),
	CONSTRAINT "ck_exam_plan_critical_activities_group" CHECK (char_length(btrim("medical_exam_plan_critical_activities"."exposure_group")) between 1 and 500 and char_length("medical_exam_plan_critical_activities"."job_role") <= 500)
);
--> statement-breakpoint
ALTER TABLE "medical_exam_plan_critical_activities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD COLUMN "doc_specific_aptitudes" jsonb;--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitude_events" ADD CONSTRAINT "health_exam_specific_aptitude_events_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitude_events" ADD CONSTRAINT "fk_health_exam_specific_aptitude_events_exam" FOREIGN KEY ("health_exam_id","org_id","company_id") REFERENCES "public"."health_exams"("id","org_id","company_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitudes" ADD CONSTRAINT "health_exam_specific_aptitudes_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitudes" ADD CONSTRAINT "fk_health_exam_specific_aptitudes_exam" FOREIGN KEY ("health_exam_id","org_id","company_id") REFERENCES "public"."health_exams"("id","org_id","company_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_exam_plan_critical_activities" ADD CONSTRAINT "medical_exam_plan_critical_activities_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_exam_plan_critical_activities" ADD CONSTRAINT "fk_exam_plan_critical_activities_plan" FOREIGN KEY ("plan_id","org_id","company_id") REFERENCES "public"."medical_exam_plans"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_health_exam_specific_aptitude_events_exam" ON "health_exam_specific_aptitude_events" USING btree ("org_id","health_exam_id","occurred_at");--> statement-breakpoint
CREATE INDEX "idx_health_exam_specific_aptitudes_exam" ON "health_exam_specific_aptitudes" USING btree ("org_id","health_exam_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_exam_plan_critical_activities" ON "medical_exam_plan_critical_activities" USING btree ("plan_id","exposure_group","job_role","activity_code");--> statement-breakpoint
CREATE INDEX "idx_exam_plan_critical_activities_plan" ON "medical_exam_plan_critical_activities" USING btree ("org_id","plan_id");--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD CONSTRAINT "ck_aso_signed_doc_specific_aptitudes" CHECK ("aso_signed_documents"."doc_specific_aptitudes" is null or ("aso_signed_documents"."origin" = 'external_clinic' and "aso_signed_documents"."doc_worker_name" is not null and jsonb_typeof("aso_signed_documents"."doc_specific_aptitudes") = 'array'));--> statement-breakpoint
CREATE POLICY "health_exam_specific_aptitude_events_isolation" ON "health_exam_specific_aptitude_events" AS PERMISSIVE FOR SELECT TO "app_runtime" USING (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "health_exam_specific_aptitude_events_module_access" ON "health_exam_specific_aptitude_events" AS RESTRICTIVE FOR SELECT TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "health_exam_specific_aptitude_events"."org_id" and cm.company_id = "health_exam_specific_aptitude_events"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "health_exam_specific_aptitudes_isolation" ON "health_exam_specific_aptitudes" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "health_exam_specific_aptitudes_module_access" ON "health_exam_specific_aptitudes" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "health_exam_specific_aptitudes"."org_id" and cm.company_id = "health_exam_specific_aptitudes"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "health_exam_specific_aptitudes"."org_id" and cm.company_id = "health_exam_specific_aptitudes"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "health_exam_specific_aptitudes_insert" ON "health_exam_specific_aptitudes" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("health_exam_specific_aptitudes"."recorded_by" = current_setting('app.current_actor', true) and exists (select 1 from public.health_exams h
      where h.id = "health_exam_specific_aptitudes"."health_exam_id" and h.org_id = "health_exam_specific_aptitudes"."org_id" and h.company_id = "health_exam_specific_aptitudes"."company_id"
        and h.doctor_id = "health_exam_specific_aptitudes"."recorded_by_medico_id"
        and h.doctor_id in (select public.actor_clinical_medico_ids(h.org_id))));--> statement-breakpoint
CREATE POLICY "health_exam_specific_aptitudes_update" ON "health_exam_specific_aptitudes" AS RESTRICTIVE FOR UPDATE TO "app_runtime" USING (exists (select 1 from public.health_exams h
      where h.id = "health_exam_specific_aptitudes"."health_exam_id" and h.org_id = "health_exam_specific_aptitudes"."org_id" and h.company_id = "health_exam_specific_aptitudes"."company_id"
        and h.doctor_id in (select public.actor_clinical_medico_ids(h.org_id)))) WITH CHECK ("health_exam_specific_aptitudes"."recorded_by" = current_setting('app.current_actor', true) and exists (select 1 from public.health_exams h
      where h.id = "health_exam_specific_aptitudes"."health_exam_id" and h.org_id = "health_exam_specific_aptitudes"."org_id" and h.company_id = "health_exam_specific_aptitudes"."company_id"
        and h.doctor_id = "health_exam_specific_aptitudes"."recorded_by_medico_id"
        and h.doctor_id in (select public.actor_clinical_medico_ids(h.org_id))));--> statement-breakpoint
CREATE POLICY "health_exam_specific_aptitudes_delete" ON "health_exam_specific_aptitudes" AS RESTRICTIVE FOR DELETE TO "app_runtime" USING (exists (select 1 from public.health_exams h
      where h.id = "health_exam_specific_aptitudes"."health_exam_id" and h.org_id = "health_exam_specific_aptitudes"."org_id" and h.company_id = "health_exam_specific_aptitudes"."company_id"
        and h.doctor_id in (select public.actor_clinical_medico_ids(h.org_id))));--> statement-breakpoint
CREATE POLICY "exam_plan_critical_activities_isolation" ON "medical_exam_plan_critical_activities" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "exam_plan_critical_activities_module_access" ON "medical_exam_plan_critical_activities" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "medical_exam_plan_critical_activities"."org_id" and cm.company_id = "medical_exam_plan_critical_activities"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "medical_exam_plan_critical_activities"."org_id" and cm.company_id = "medical_exam_plan_critical_activities"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "exam_plan_critical_activities_insert" ON "medical_exam_plan_critical_activities" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK (exists (select 1 from public.medical_exam_plans p where p.id = "medical_exam_plan_critical_activities"."plan_id" and p.org_id = "medical_exam_plan_critical_activities"."org_id" and p.status = 'draft') and "medical_exam_plan_critical_activities"."created_by" = current_setting('app.current_actor', true) and exists (select 1 from public.pcmso_coordinator_assignments a
    where a.org_id = "medical_exam_plan_critical_activities"."org_id" and a.company_id = "medical_exam_plan_critical_activities"."company_id"
      and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
      and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
CREATE POLICY "exam_plan_critical_activities_delete" ON "medical_exam_plan_critical_activities" AS RESTRICTIVE FOR DELETE TO "app_runtime" USING (exists (select 1 from public.medical_exam_plans p where p.id = "medical_exam_plan_critical_activities"."plan_id" and p.org_id = "medical_exam_plan_critical_activities"."org_id" and p.status = 'draft') and exists (select 1 from public.pcmso_coordinator_assignments a
    where a.org_id = "medical_exam_plan_critical_activities"."org_id" and a.company_id = "medical_exam_plan_critical_activities"."company_id"
      and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
      and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
-- Custom (NOB-110, NR-7 7.5.19.2): aptidão para atividade específica é registro do médico
-- examinador. O app_runtime lê, insere e retira; UPDATE só das colunas da avaliação e da autoria.
GRANT SELECT, INSERT, DELETE ON public.health_exam_specific_aptitudes TO app_runtime;--> statement-breakpoint
REVOKE UPDATE ON public.health_exam_specific_aptitudes FROM app_runtime;--> statement-breakpoint
GRANT UPDATE (result, notes, recorded_by, recorded_by_medico_id, recorded_at) ON public.health_exam_specific_aptitudes TO app_runtime;--> statement-breakpoint
-- Custom (NOB-110): atividades críticas do plano são decisão da coordenadora, só em rascunho.
-- Sem UPDATE: retirar é DELETE no rascunho; aprovado não muda.
GRANT SELECT, INSERT, DELETE ON public.medical_exam_plan_critical_activities TO app_runtime;--> statement-breakpoint
REVOKE UPDATE ON public.medical_exam_plan_critical_activities FROM app_runtime;--> statement-breakpoint
-- Custom (NOB-110): além da RLS, o gatilho recusa (42501) com mensagem explícita quem não é o
-- médico examinador do exame (conta vinculada, identidade verificada, profissão médico): owner,
-- equipe e outros médicos. Fixa a autoria (recorded_by) na conta da sessão e a hora (recorded_at)
-- no relógio do banco, e impede trocar exame ou atividade numa linha existente. Vale para o app_runtime (o papel da aplicação, como a RLS); o
-- owner (migrations e manutenção) não passa por aqui.
CREATE OR REPLACE FUNCTION public.health_exam_specific_aptitudes_examiner_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  ex record;
  acting text := nullif(current_setting('app.current_actor', true), '');
BEGIN
  IF current_user <> 'app_runtime' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.org_id, NEW.company_id, NEW.health_exam_id, NEW.activity_code)
     IS DISTINCT FROM (OLD.org_id, OLD.company_id, OLD.health_exam_id, OLD.activity_code) THEN
    RAISE EXCEPTION 'A aptidão específica não muda de exame nem de atividade.'
      USING ERRCODE = '42501';
  END IF;
  SELECT h.doctor_id INTO ex
    FROM public.health_exams h
   WHERE h.id = NEW.health_exam_id AND h.org_id = NEW.org_id AND h.company_id = NEW.company_id;
  IF NOT FOUND OR ex.doctor_id IS NULL OR acting IS NULL
     OR NEW.recorded_by_medico_id IS DISTINCT FROM ex.doctor_id
     OR NOT EXISTS (
       SELECT 1 FROM public.actor_clinical_medico_ids(NEW.org_id) AS actor(medico_id)
         JOIN public.medicos m ON m.id = actor.medico_id AND m.org_id = NEW.org_id
        WHERE actor.medico_id = ex.doctor_id AND m.profession = 'physician') THEN
    RAISE EXCEPTION 'Só o médico examinador do exame, pela conta vinculada e com identidade verificada, registra a aptidão para atividade específica.'
      USING ERRCODE = '42501';
  END IF;
  -- Autoria e hora fixadas pelo banco: o cliente não escolhe quem nem quando.
  NEW.recorded_by := acting;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exam_specific_aptitudes_examiner_guard() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS health_exam_specific_aptitudes_examiner_guard ON public.health_exam_specific_aptitudes;--> statement-breakpoint
CREATE TRIGGER health_exam_specific_aptitudes_examiner_guard BEFORE INSERT OR UPDATE ON public.health_exam_specific_aptitudes
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_specific_aptitudes_examiner_guard();--> statement-breakpoint
-- Custom (NOB-110): histórico das aptidões específicas, só inclusão. O app_runtime só lê; os
-- gatilhos (SECURITY DEFINER) gravam cada registro, mudança e retirada (antes e depois, médico, conta
-- e hora) e cada troca de examinador de exame que já tinha aptidões. A retirada em cascata pela
-- exclusão do exame não gera evento (o histórico do exame sai com ele).
GRANT SELECT ON public.health_exam_specific_aptitude_events TO app_runtime;--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON public.health_exam_specific_aptitude_events FROM app_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.health_exam_specific_aptitudes_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  acting text := nullif(current_setting('app.current_actor', true), '');
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.health_exam_specific_aptitude_events
      (org_id, company_id, health_exam_id, activity_code, kind, result_after, notes_after, medico_after, actor)
    VALUES (NEW.org_id, NEW.company_id, NEW.health_exam_id, NEW.activity_code, 'recorded',
      NEW.result, NEW.notes, NEW.recorded_by_medico_id, coalesce(acting, NEW.recorded_by));
    RETURN NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (NEW.result, NEW.notes, NEW.recorded_by_medico_id, NEW.recorded_at)
       IS NOT DISTINCT FROM (OLD.result, OLD.notes, OLD.recorded_by_medico_id, OLD.recorded_at) THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.health_exam_specific_aptitude_events
      (org_id, company_id, health_exam_id, activity_code, kind, result_before, result_after,
       notes_before, notes_after, medico_before, medico_after, actor)
    VALUES (NEW.org_id, NEW.company_id, NEW.health_exam_id, NEW.activity_code, 'changed',
      OLD.result, NEW.result, OLD.notes, NEW.notes, OLD.recorded_by_medico_id,
      NEW.recorded_by_medico_id, coalesce(acting, NEW.recorded_by));
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.health_exams h
                  WHERE h.id = OLD.health_exam_id AND h.org_id = OLD.org_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.health_exam_specific_aptitude_events
    (org_id, company_id, health_exam_id, activity_code, kind, result_before, notes_before,
     medico_before, actor)
  VALUES (OLD.org_id, OLD.company_id, OLD.health_exam_id, OLD.activity_code, 'withdrawn',
    OLD.result, OLD.notes, OLD.recorded_by_medico_id, acting);
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exam_specific_aptitudes_history() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS health_exam_specific_aptitudes_history ON public.health_exam_specific_aptitudes;--> statement-breakpoint
CREATE TRIGGER health_exam_specific_aptitudes_history AFTER INSERT OR UPDATE OR DELETE ON public.health_exam_specific_aptitudes
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_specific_aptitudes_history();--> statement-breakpoint
-- Custom (NOB-110): troca de examinador de exame com aptidões registradas. As aptidões anteriores
-- deixam de contar para o ASO (só valem as do examinador atual registradas depois da última troca),
-- inclusive quando o examinador volta a ser o anterior (A -> B -> A).
CREATE OR REPLACE FUNCTION public.health_exams_specific_aptitudes_examiner_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.company_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.health_exam_specific_aptitudes a
        WHERE a.health_exam_id = NEW.id AND a.org_id = NEW.org_id) THEN
    INSERT INTO public.health_exam_specific_aptitude_events
      (org_id, company_id, health_exam_id, kind, medico_before, medico_after, actor)
    VALUES (NEW.org_id, NEW.company_id, NEW.id, 'examiner_changed', OLD.doctor_id, NEW.doctor_id,
      nullif(current_setting('app.current_actor', true), ''));
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exams_specific_aptitudes_examiner_change() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS health_exams_specific_aptitudes_examiner_change ON public.health_exams;--> statement-breakpoint
CREATE TRIGGER health_exams_specific_aptitudes_examiner_change AFTER UPDATE OF doctor_id ON public.health_exams
  FOR EACH ROW WHEN (OLD.doctor_id IS DISTINCT FROM NEW.doctor_id)
  EXECUTE FUNCTION public.health_exams_specific_aptitudes_examiner_change();
