ALTER TABLE "accidents" ADD CONSTRAINT "uq_accidents_id_org" UNIQUE("id","org_id");--> statement-breakpoint
CREATE TABLE "medical_cat_notice_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"notice_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"accident_id" uuid,
	"note" text,
	"actor_user_id" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_medical_cat_notice_events_kind" CHECK ("medical_cat_notice_events"."kind" in ('cat_registered','not_issued','cancelled')),
	CONSTRAINT "ck_medical_cat_notice_events_accident" CHECK (("medical_cat_notice_events"."kind" = 'cat_registered') = ("medical_cat_notice_events"."accident_id" is not null)),
	CONSTRAINT "ck_medical_cat_notice_events_note" CHECK (("medical_cat_notice_events"."note" is null or (char_length(btrim("medical_cat_notice_events"."note")) between 10 and 1000 and ("medical_cat_notice_events"."note" is null or ("medical_cat_notice_events"."note" !~* '(^|[^A-Za-z0-9])[A-TV-Z][0-9]{2}' and "medical_cat_notice_events"."note" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}'))))
        and ("medical_cat_notice_events"."kind" <> 'not_issued' or "medical_cat_notice_events"."note" is not null))
);
--> statement-breakpoint
ALTER TABLE "medical_cat_notice_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "medical_cat_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"health_exam_id" uuid,
	"absence_id" uuid,
	"nature" text NOT NULL,
	"event_on" date NOT NULL,
	"leave_recommended" boolean NOT NULL,
	"social_security_referral_recommended" boolean NOT NULL,
	"note" text,
	"authored_by_medico_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_medical_cat_notices_identity" UNIQUE("id","org_id","company_id"),
	CONSTRAINT "ck_medical_cat_notices_nature" CHECK ("medical_cat_notices"."nature" in ('occupational_disease','work_accident')),
	CONSTRAINT "ck_medical_cat_notices_note" CHECK ("medical_cat_notices"."note" is null or (char_length(btrim("medical_cat_notices"."note")) between 1 and 1000 and ("medical_cat_notices"."note" is null or ("medical_cat_notices"."note" !~* '(^|[^A-Za-z0-9])[A-TV-Z][0-9]{2}' and "medical_cat_notices"."note" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}'))))
);
--> statement-breakpoint
ALTER TABLE "medical_cat_notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "medical_cat_notice_events" ADD CONSTRAINT "medical_cat_notice_events_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_cat_notice_events" ADD CONSTRAINT "fk_medical_cat_notice_events_notice" FOREIGN KEY ("notice_id","org_id","company_id") REFERENCES "public"."medical_cat_notices"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_cat_notice_events" ADD CONSTRAINT "fk_medical_cat_notice_events_accident" FOREIGN KEY ("accident_id","org_id") REFERENCES "public"."accidents"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_cat_notices" ADD CONSTRAINT "medical_cat_notices_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_cat_notices" ADD CONSTRAINT "fk_medical_cat_notices_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_cat_notices" ADD CONSTRAINT "fk_medical_cat_notices_employee" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_cat_notices" ADD CONSTRAINT "fk_medical_cat_notices_exam" FOREIGN KEY ("health_exam_id","org_id","company_id") REFERENCES "public"."health_exams"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_cat_notices" ADD CONSTRAINT "fk_medical_cat_notices_absence" FOREIGN KEY ("absence_id","org_id","company_id") REFERENCES "public"."employee_absences"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_cat_notices" ADD CONSTRAINT "fk_medical_cat_notices_medico" FOREIGN KEY ("authored_by_medico_id","org_id") REFERENCES "public"."medicos"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_medical_cat_notice_events_notice" ON "medical_cat_notice_events" USING btree ("org_id","notice_id");--> statement-breakpoint
CREATE INDEX "idx_medical_cat_notices_employee" ON "medical_cat_notices" USING btree ("org_id","employee_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_medical_cat_notices_company" ON "medical_cat_notices" USING btree ("org_id","company_id","created_at");--> statement-breakpoint
CREATE POLICY "medical_cat_notice_events_isolation" ON "medical_cat_notice_events" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "medical_cat_notice_events_module_access" ON "medical_cat_notice_events" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "medical_cat_notice_events"."org_id" and cm.company_id = "medical_cat_notice_events"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "medical_cat_notice_events"."org_id" and cm.company_id = "medical_cat_notice_events"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "medical_cat_notice_events_actor_scope" ON "medical_cat_notice_events" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_cat_notice_events"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_cat_notice_events"."company_id")));--> statement-breakpoint
CREATE POLICY "medical_cat_notice_events_insert" ON "medical_cat_notice_events" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("medical_cat_notice_events"."actor_user_id" = current_setting('app.current_actor', true) and (
        ("medical_cat_notice_events"."kind" in ('cat_registered','not_issued') and exists (select 1 from public.org_memberships om where om.org_id = "medical_cat_notice_events"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member'))
          and not exists (select 1 from public.medical_cat_notices n
            where n.id = "medical_cat_notice_events"."notice_id" and n.org_id = "medical_cat_notice_events"."org_id" and n.created_by = current_setting('app.current_actor', true)))
        or ("medical_cat_notice_events"."kind" = 'cancelled' and exists (select 1 from public.medical_cat_notices n
          where n.id = "medical_cat_notice_events"."notice_id" and n.org_id = "medical_cat_notice_events"."org_id" and n.created_by = current_setting('app.current_actor', true)))));--> statement-breakpoint
CREATE POLICY "medical_cat_notices_isolation" ON "medical_cat_notices" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "medical_cat_notices_module_access" ON "medical_cat_notices" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "medical_cat_notices"."org_id" and cm.company_id = "medical_cat_notices"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "medical_cat_notices"."org_id" and cm.company_id = "medical_cat_notices"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "medical_cat_notices_actor_scope" ON "medical_cat_notices" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_cat_notices"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_cat_notices"."company_id")));--> statement-breakpoint
CREATE POLICY "medical_cat_notices_insert" ON "medical_cat_notices" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("medical_cat_notices"."created_by" = current_setting('app.current_actor', true) and (
        ("medical_cat_notices"."health_exam_id" is not null and exists (select 1 from public.health_exams h
        join lateral public.actor_clinical_medico_ids(h.org_id) c(medico_id) on true
        where h.id = "medical_cat_notices"."health_exam_id" and h.org_id = "medical_cat_notices"."org_id" and c.medico_id = "medical_cat_notices"."authored_by_medico_id"
          and (h.doctor_id = c.medico_id or exists (select 1 from public.pcmso_coordinator_assignments a
            where a.org_id = h.org_id and a.company_id = h.company_id and a.medico_id = c.medico_id
              and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))))))
        or ("medical_cat_notices"."health_exam_id" is null and exists (select 1 from public.pcmso_coordinator_assignments a
          where a.org_id = "medical_cat_notices"."org_id" and a.company_id = "medical_cat_notices"."company_id" and a.medico_id = "medical_cat_notices"."authored_by_medico_id"
            and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
            and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))))));--> statement-breakpoint
-- Custom (NOB-110, F6b, lacuna 10): indicação de CAT e desfecho são só inclusão (sem UPDATE e sem
-- DELETE para o app_runtime). A indicação não emite a CAT e nada é transmitido.
GRANT SELECT, INSERT ON public.medical_cat_notices TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.medical_cat_notices FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.medical_cat_notice_events TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.medical_cat_notice_events FROM app_runtime;--> statement-breakpoint
-- Custom (NOB-110, F6b, D10.1/D10.2): a data do evento não é futura (America/Sao_Paulo); o exame e
-- o afastamento ligados são do mesmo trabalhador (a empresa já vem da FK composta); sem exame, a
-- empresa é a atual do trabalhador. A hora da criação é a do banco. INVOKER.
CREATE OR REPLACE FUNCTION public.medical_cat_notices_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.event_on > (now() at time zone 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'A data do evento não pode ser futura.' USING ERRCODE = '23514';
  END IF;
  IF NEW.health_exam_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.health_exams h
    WHERE h.id = NEW.health_exam_id AND h.org_id = NEW.org_id AND h.employee_id = NEW.employee_id
  ) THEN
    RAISE EXCEPTION 'O exame ligado não é deste trabalhador.' USING ERRCODE = '23514';
  END IF;
  IF NEW.absence_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.employee_absences a
    WHERE a.id = NEW.absence_id AND a.org_id = NEW.org_id AND a.employee_id = NEW.employee_id
  ) THEN
    RAISE EXCEPTION 'O afastamento ligado não é deste trabalhador.' USING ERRCODE = '23514';
  END IF;
  IF NEW.health_exam_id IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = NEW.employee_id AND e.org_id = NEW.org_id AND e.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Sem exame ligado, a indicação é da empresa atual do trabalhador.'
      USING ERRCODE = '23514';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS medical_cat_notices_guard ON public.medical_cat_notices;--> statement-breakpoint
CREATE TRIGGER medical_cat_notices_guard BEFORE INSERT ON public.medical_cat_notices
  FOR EACH ROW EXECUTE FUNCTION public.medical_cat_notices_guard();--> statement-breakpoint
-- Custom (NOB-110, F6b): a CAT registrada liga um acidente da MESMA empresa e do MESMO trabalhador
-- da indicação (o módulo de Incidentes não muda de regra). Um desfecho por indicação (índice
-- único). A hora do registro é a do banco. INVOKER.
CREATE OR REPLACE FUNCTION public.medical_cat_notice_events_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  notice record;
BEGIN
  SELECT n.company_id, n.employee_id INTO notice
    FROM public.medical_cat_notices n
    WHERE n.id = NEW.notice_id AND n.org_id = NEW.org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Indicação de CAT inexistente.' USING ERRCODE = '23503';
  END IF;
  IF NEW.accident_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.accidents x
    WHERE x.id = NEW.accident_id AND x.org_id = NEW.org_id
      AND x.company_id = notice.company_id AND x.employee_id = notice.employee_id
  ) THEN
    RAISE EXCEPTION 'O acidente ligado precisa ser da mesma empresa e do mesmo trabalhador da indicação.'
      USING ERRCODE = '23514';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS medical_cat_notice_events_guard ON public.medical_cat_notice_events;--> statement-breakpoint
CREATE TRIGGER medical_cat_notice_events_guard BEFORE INSERT ON public.medical_cat_notice_events
  FOR EACH ROW EXECUTE FUNCTION public.medical_cat_notice_events_guard();
