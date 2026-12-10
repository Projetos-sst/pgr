CREATE TABLE "employee_chronic_condition_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"condition_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"medico_id" uuid NOT NULL,
	"actor_user_id" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_employee_chronic_condition_events_kind" CHECK ("employee_chronic_condition_events"."kind" in ('created','updated','periodicity_confirmed'))
);
--> statement-breakpoint
ALTER TABLE "employee_chronic_condition_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "employee_chronic_conditions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"description" text NOT NULL,
	"icd10_code" text,
	"diagnosed_on" date,
	"status" text NOT NULL,
	"notes" text,
	"follow_up_periodicity_months" integer,
	"periodicity_confirmed_by" text,
	"periodicity_confirmed_by_medico_id" uuid,
	"periodicity_confirmed_at" timestamp with time zone,
	"created_by_medico_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_medico_id" uuid NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_employee_chronic_conditions_identity" UNIQUE("id","org_id","company_id"),
	CONSTRAINT "ck_employee_chronic_conditions_description" CHECK (length(btrim("employee_chronic_conditions"."description")) between 1 and 500),
	CONSTRAINT "ck_employee_chronic_conditions_icd10" CHECK ("employee_chronic_conditions"."icd10_code" is null or "employee_chronic_conditions"."icd10_code" ~ '^[A-Z][0-9]{2}(\.[0-9A-Z]{1,2})?$'),
	CONSTRAINT "ck_employee_chronic_conditions_status" CHECK ("employee_chronic_conditions"."status" in ('active','controlled','resolved')),
	CONSTRAINT "ck_employee_chronic_conditions_notes" CHECK ("employee_chronic_conditions"."notes" is null or length("employee_chronic_conditions"."notes") <= 5000),
	CONSTRAINT "ck_employee_chronic_conditions_periodicity" CHECK ("employee_chronic_conditions"."follow_up_periodicity_months" is null or "employee_chronic_conditions"."follow_up_periodicity_months" between 1 and 60),
	CONSTRAINT "ck_employee_chronic_conditions_confirmation" CHECK (("employee_chronic_conditions"."periodicity_confirmed_by" is null) = ("employee_chronic_conditions"."periodicity_confirmed_at" is null) and ("employee_chronic_conditions"."periodicity_confirmed_by" is null) = ("employee_chronic_conditions"."periodicity_confirmed_by_medico_id" is null) and ("employee_chronic_conditions"."periodicity_confirmed_by" is null or "employee_chronic_conditions"."follow_up_periodicity_months" is not null))
);
--> statement-breakpoint
ALTER TABLE "employee_chronic_conditions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "clinical_record_access_events" DROP CONSTRAINT "ck_clinical_record_access_events_action";--> statement-breakpoint
ALTER TABLE "employee_absence_events" DROP CONSTRAINT "ck_employee_absence_events_kind";--> statement-breakpoint
ALTER TABLE "employee_absence_events" ADD COLUMN "return_exam_id" uuid;--> statement-breakpoint
ALTER TABLE "employee_absence_events" ADD COLUMN "previous_returned_on" date;--> statement-breakpoint
ALTER TABLE "employee_absence_events" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "employee_absences" ADD COLUMN "return_exam_id" uuid;--> statement-breakpoint
ALTER TABLE "employee_chronic_condition_events" ADD CONSTRAINT "fk_employee_chronic_condition_events_condition" FOREIGN KEY ("condition_id","org_id","company_id") REFERENCES "public"."employee_chronic_conditions"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_chronic_conditions" ADD CONSTRAINT "employee_chronic_conditions_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_chronic_conditions" ADD CONSTRAINT "fk_employee_chronic_conditions_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_chronic_conditions" ADD CONSTRAINT "fk_employee_chronic_conditions_employee" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_employee_chronic_condition_events_condition" ON "employee_chronic_condition_events" USING btree ("org_id","condition_id","occurred_at");--> statement-breakpoint
CREATE INDEX "idx_employee_chronic_conditions_employee" ON "employee_chronic_conditions" USING btree ("org_id","company_id","employee_id");--> statement-breakpoint
ALTER TABLE "employee_absences" ADD CONSTRAINT "fk_employee_absences_return_exam" FOREIGN KEY ("return_exam_id","org_id") REFERENCES "public"."health_exams"("id","org_id") ON DELETE SET NULL ("return_exam_id") ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_employee_absences_return_exam" ON "employee_absences" USING btree ("org_id","return_exam_id") WHERE "employee_absences"."return_exam_id" is not null;--> statement-breakpoint
ALTER TABLE "clinical_record_access_events" ADD CONSTRAINT "ck_clinical_record_access_events_action" CHECK ("clinical_record_access_events"."action" in ('read','note_added','restriction_recorded','chronic_read','chronic_recorded'));--> statement-breakpoint
ALTER TABLE "employee_absence_events" ADD CONSTRAINT "ck_employee_absence_events_correction" CHECK ("employee_absence_events"."kind" <> 'return_corrected' or ("employee_absence_events"."returned_on" is not null and "employee_absence_events"."previous_returned_on" is not null and "employee_absence_events"."reason" is not null and length(btrim("employee_absence_events"."reason")) >= 10));--> statement-breakpoint
ALTER TABLE "employee_absence_events" ADD CONSTRAINT "ck_employee_absence_events_kind" CHECK ("employee_absence_events"."kind" in ('created','end_updated','returned','cancelled','return_exam_linked','return_exam_unlinked','return_corrected'));--> statement-breakpoint
ALTER TABLE "employee_absences" ADD CONSTRAINT "ck_employee_absences_return_exam" CHECK ("employee_absences"."return_exam_id" is null or ("employee_absences"."returned_on" is not null and "employee_absences"."cancelled_at" is null));--> statement-breakpoint
CREATE POLICY "employee_chronic_condition_events_isolation" ON "employee_chronic_condition_events" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "employee_chronic_condition_events_condition_scope" ON "employee_chronic_condition_events" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.employee_chronic_conditions c where c.id = "employee_chronic_condition_events"."condition_id" and c.org_id = "employee_chronic_condition_events"."org_id")) WITH CHECK (exists (select 1 from public.employee_chronic_conditions c where c.id = "employee_chronic_condition_events"."condition_id" and c.org_id = "employee_chronic_condition_events"."org_id"));--> statement-breakpoint
CREATE POLICY "employee_chronic_condition_events_insert" ON "employee_chronic_condition_events" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("employee_chronic_condition_events"."actor_user_id" = current_setting('app.current_actor', true) and "employee_chronic_condition_events"."medico_id" in (select public.actor_clinical_medico_ids("employee_chronic_condition_events"."org_id")));--> statement-breakpoint
CREATE POLICY "employee_chronic_conditions_isolation" ON "employee_chronic_conditions" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "employee_chronic_conditions_module_access" ON "employee_chronic_conditions" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "employee_chronic_conditions"."org_id" and cm.company_id = "employee_chronic_conditions"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "employee_chronic_conditions"."org_id" and cm.company_id = "employee_chronic_conditions"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "employee_chronic_conditions_clinician" ON "employee_chronic_conditions" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.actor_clinical_medico_ids("employee_chronic_conditions"."org_id") c(medico_id)
        where true
          and (exists (select 1 from public.health_exams h
                where h.org_id = "employee_chronic_conditions"."org_id" and h.company_id = "employee_chronic_conditions"."company_id"
                  and h.employee_id = "employee_chronic_conditions"."employee_id" and h.doctor_id = c.medico_id)
            or exists (select 1 from public.pcmso_coordinator_assignments a
                where a.org_id = "employee_chronic_conditions"."org_id" and a.company_id = "employee_chronic_conditions"."company_id" and a.medico_id = c.medico_id
                  and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)))))) WITH CHECK (exists (select 1 from public.actor_clinical_medico_ids("employee_chronic_conditions"."org_id") c(medico_id)
        where true
          and (exists (select 1 from public.health_exams h
                where h.org_id = "employee_chronic_conditions"."org_id" and h.company_id = "employee_chronic_conditions"."company_id"
                  and h.employee_id = "employee_chronic_conditions"."employee_id" and h.doctor_id = c.medico_id)
            or exists (select 1 from public.pcmso_coordinator_assignments a
                where a.org_id = "employee_chronic_conditions"."org_id" and a.company_id = "employee_chronic_conditions"."company_id" and a.medico_id = c.medico_id
                  and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))))));--> statement-breakpoint
CREATE POLICY "employee_chronic_conditions_insert" ON "employee_chronic_conditions" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("employee_chronic_conditions"."created_by" = current_setting('app.current_actor', true) and "employee_chronic_conditions"."updated_by" = current_setting('app.current_actor', true) and "employee_chronic_conditions"."periodicity_confirmed_by" is null and "employee_chronic_conditions"."created_by_medico_id" = "employee_chronic_conditions"."updated_by_medico_id" and exists (select 1 from public.actor_clinical_medico_ids("employee_chronic_conditions"."org_id") c(medico_id)
        where true and c.medico_id = "employee_chronic_conditions"."created_by_medico_id"
          and (exists (select 1 from public.health_exams h
                where h.org_id = "employee_chronic_conditions"."org_id" and h.company_id = "employee_chronic_conditions"."company_id"
                  and h.employee_id = "employee_chronic_conditions"."employee_id" and h.doctor_id = c.medico_id)
            or exists (select 1 from public.pcmso_coordinator_assignments a
                where a.org_id = "employee_chronic_conditions"."org_id" and a.company_id = "employee_chronic_conditions"."company_id" and a.medico_id = c.medico_id
                  and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))))));--> statement-breakpoint
CREATE POLICY "employee_chronic_conditions_update" ON "employee_chronic_conditions" AS RESTRICTIVE FOR UPDATE TO "app_runtime" USING (true) WITH CHECK ("employee_chronic_conditions"."updated_by" = current_setting('app.current_actor', true) and exists (select 1 from public.actor_clinical_medico_ids("employee_chronic_conditions"."org_id") c(medico_id)
        where true and c.medico_id = "employee_chronic_conditions"."updated_by_medico_id"
          and (exists (select 1 from public.health_exams h
                where h.org_id = "employee_chronic_conditions"."org_id" and h.company_id = "employee_chronic_conditions"."company_id"
                  and h.employee_id = "employee_chronic_conditions"."employee_id" and h.doctor_id = c.medico_id)
            or exists (select 1 from public.pcmso_coordinator_assignments a
                where a.org_id = "employee_chronic_conditions"."org_id" and a.company_id = "employee_chronic_conditions"."company_id" and a.medico_id = c.medico_id
                  and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))))));--> statement-breakpoint
ALTER POLICY "clinical_record_access_events_read" ON "clinical_record_access_events" TO app_runtime USING ((exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = current_setting('app.current_actor', true) and m.role in ('owner','org:admin')) and "clinical_record_access_events"."action" not in ('chronic_read','chronic_recorded')) or "clinical_record_access_events"."actor_user_id" = current_setting('app.current_actor', true));--> statement-breakpoint
ALTER POLICY "employee_absences_update" ON "employee_absences" TO app_runtime USING ("employee_absences"."cancelled_at" is null) WITH CHECK ("employee_absences"."last_changed_by" = current_setting('app.current_actor', true));--> statement-breakpoint
-- Custom (NOB-143): condições crônicas são prontuário. Sem DELETE para o app_runtime (a condição
-- superada fica como resolvida); só as colunas clínicas e de autoria da mudança são alteráveis.
GRANT SELECT, INSERT ON public.employee_chronic_conditions TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.employee_chronic_conditions FROM app_runtime;--> statement-breakpoint
GRANT UPDATE (description, icd10_code, diagnosed_on, status, notes, follow_up_periodicity_months, periodicity_confirmed_by, periodicity_confirmed_by_medico_id, periodicity_confirmed_at, updated_by_medico_id, updated_by, updated_at) ON public.employee_chronic_conditions TO app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.employee_chronic_condition_events TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.employee_chronic_condition_events FROM app_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS set_updated_at_employee_chronic_conditions ON public.employee_chronic_conditions;--> statement-breakpoint
CREATE TRIGGER set_updated_at_employee_chronic_conditions BEFORE UPDATE ON public.employee_chronic_conditions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
-- Custom (NOB-143): a periodicidade sugerida só vale confirmada por médico. Mudar o valor exige
-- desfazer a confirmação; confirmar é ato da conta da sessão, em nome do profissional dela
-- (o mesmo `updated_by_medico_id` que a policy de UPDATE confere).
CREATE OR REPLACE FUNCTION public.employee_chronic_conditions_periodicity_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.follow_up_periodicity_months IS DISTINCT FROM OLD.follow_up_periodicity_months
     AND NEW.periodicity_confirmed_by IS NOT NULL THEN
    RAISE EXCEPTION 'Periodicidade alterada precisa de nova confirmação médica.'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.periodicity_confirmed_by IS NOT NULL
     AND (NEW.periodicity_confirmed_by IS DISTINCT FROM OLD.periodicity_confirmed_by
       OR NEW.periodicity_confirmed_at IS DISTINCT FROM OLD.periodicity_confirmed_at
       OR NEW.periodicity_confirmed_by_medico_id IS DISTINCT FROM OLD.periodicity_confirmed_by_medico_id)
     AND (NEW.periodicity_confirmed_by IS DISTINCT FROM current_setting('app.current_actor', true)
       OR NEW.periodicity_confirmed_by_medico_id IS DISTINCT FROM NEW.updated_by_medico_id) THEN
    RAISE EXCEPTION 'A confirmação da periodicidade é feita só pelo médico da conta da sessão.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS employee_chronic_conditions_periodicity_guard ON public.employee_chronic_conditions;--> statement-breakpoint
CREATE TRIGGER employee_chronic_conditions_periodicity_guard BEFORE UPDATE ON public.employee_chronic_conditions
  FOR EACH ROW EXECUTE FUNCTION public.employee_chronic_conditions_periodicity_guard();--> statement-breakpoint
-- Custom (NOB-139): com retorno confirmado, só mudam (a) o vínculo do exame de retorno e (b) a
-- correção da data do retorno (o fim acompanha: CHECK ck_employee_absences_return), esta só sem
-- exame vinculado; nunca volta a "sem retorno". O vínculo passa pela regra: mesmo funcionário,
-- tipo retorno ao trabalho e data entre max(início, retorno - 15 dias) e o dia do retorno
-- (janela: decisão de produto, RETURN_EXAM_LINK_WINDOW_DAYS em domains/medicine/absences.ts).
GRANT UPDATE (return_exam_id) ON public.employee_absences TO app_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.employee_absences_closed_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  exam record;
BEGIN
  IF OLD.returned_on IS NOT NULL THEN
    IF (NEW.starts_on, NEW.return_recorded_by, NEW.return_recorded_at,
        NEW.cancelled_at, NEW.cancelled_by, NEW.cancel_reason)
       IS DISTINCT FROM
       (OLD.starts_on, OLD.return_recorded_by, OLD.return_recorded_at,
        OLD.cancelled_at, OLD.cancelled_by, OLD.cancel_reason) THEN
      RAISE EXCEPTION 'Afastamento com retorno confirmado: só o vínculo do exame e a correção do retorno mudam.'
        USING ERRCODE = '42501';
    END IF;
    IF (NEW.returned_on, NEW.ends_on) IS DISTINCT FROM (OLD.returned_on, OLD.ends_on)
       AND (NEW.returned_on IS NULL OR OLD.return_exam_id IS NOT NULL
         OR NEW.return_exam_id IS NOT NULL) THEN
      RAISE EXCEPTION 'A data do retorno só é corrigida sem exame de retorno vinculado.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.return_exam_id IS NOT NULL AND NEW.return_exam_id IS DISTINCT FROM OLD.return_exam_id THEN
    SELECT h.employee_id, h.exam_type, h.performed_at INTO exam
      FROM public.health_exams h
      WHERE h.id = NEW.return_exam_id AND h.org_id = NEW.org_id;
    IF NOT FOUND OR exam.employee_id <> NEW.employee_id OR exam.exam_type <> 'return_to_work'
       OR NEW.returned_on IS NULL OR exam.performed_at > NEW.returned_on
       OR exam.performed_at < greatest(NEW.starts_on, NEW.returned_on - 15) THEN
      RAISE EXCEPTION 'Exame de retorno fora da regra do vínculo (funcionário, tipo ou data).'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS employee_absences_closed_guard ON public.employee_absences;--> statement-breakpoint
CREATE TRIGGER employee_absences_closed_guard BEFORE UPDATE ON public.employee_absences
  FOR EACH ROW EXECUTE FUNCTION public.employee_absences_closed_guard();--> statement-breakpoint
-- Custom (NOB-139): vínculo desfeito pela exclusão do exame (ON DELETE SET NULL, sem passar pelo
-- app, que sempre atualiza last_changed_at) fica no histórico do afastamento. SECURITY DEFINER:
-- a ação referencial não passa pela policy de autoria do histórico (o evento é derivado da própria
-- mudança, com o exame anterior e motivo fixo); o ator, quando houver, vem da sessão.
CREATE OR REPLACE FUNCTION public.employee_absences_unlink_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.return_exam_id IS NOT NULL AND NEW.return_exam_id IS NULL
     AND NEW.last_changed_at IS NOT DISTINCT FROM OLD.last_changed_at THEN
    INSERT INTO public.employee_absence_events
      (org_id, company_id, absence_id, kind, ends_on, returned_on, return_exam_id, reason, actor_user_id)
    VALUES (NEW.org_id, NEW.company_id, NEW.id, 'return_exam_unlinked', NEW.ends_on, NEW.returned_on,
      OLD.return_exam_id, 'Exame de retorno excluído do cadastro de exames.',
      coalesce(nullif(current_setting('app.current_actor', true), ''), 'system:health_exam_deleted'));
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS employee_absences_unlink_history ON public.employee_absences;--> statement-breakpoint
CREATE TRIGGER employee_absences_unlink_history AFTER UPDATE OF return_exam_id ON public.employee_absences
  FOR EACH ROW EXECUTE FUNCTION public.employee_absences_unlink_history();--> statement-breakpoint
REVOKE ALL ON FUNCTION public.employee_absences_unlink_history() FROM PUBLIC;
