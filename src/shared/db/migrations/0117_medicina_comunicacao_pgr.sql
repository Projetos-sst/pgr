CREATE TABLE "medical_pgr_communication_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"communication_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"note" text,
	"action_plan_id" uuid,
	"delivered_on" date,
	"actor_user_id" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_medical_pgr_communication_events_kind" CHECK ("medical_pgr_communication_events"."kind" in ('acknowledged','responded','delivered_externally','closed','cancelled')),
	CONSTRAINT "ck_medical_pgr_communication_events_note" CHECK (("medical_pgr_communication_events"."note" is null or (char_length(btrim("medical_pgr_communication_events"."note")) between 10 and 2000 and "medical_pgr_communication_events"."note" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}'))
        and ("medical_pgr_communication_events"."kind" not in ('responded','delivered_externally') or "medical_pgr_communication_events"."note" is not null)),
	CONSTRAINT "ck_medical_pgr_communication_events_delivery" CHECK (("medical_pgr_communication_events"."kind" = 'delivered_externally') = ("medical_pgr_communication_events"."delivered_on" is not null)),
	CONSTRAINT "ck_medical_pgr_communication_events_plan" CHECK ("medical_pgr_communication_events"."action_plan_id" is null or "medical_pgr_communication_events"."kind" = 'responded')
);
--> statement-breakpoint
ALTER TABLE "medical_pgr_communication_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "medical_pgr_communications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"basis" text NOT NULL,
	"scope_kind" text NOT NULL,
	"ges_id" uuid,
	"job_role_id" uuid,
	"work_unit_id" uuid,
	"scope_label" text NOT NULL,
	"subject" text NOT NULL,
	"description" text NOT NULL,
	"destination" text NOT NULL,
	"authored_by_medico_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_medical_pgr_communications_identity" UNIQUE("id","org_id","company_id"),
	CONSTRAINT "ck_medical_pgr_communications_basis" CHECK ("medical_pgr_communications"."basis" in ('inventory_inconsistency','excessive_exposure','disease_reassessment','other')),
	CONSTRAINT "ck_medical_pgr_communications_destination" CHECK ("medical_pgr_communications"."destination" in ('internal_pgr','external_pgr')),
	CONSTRAINT "ck_medical_pgr_communications_scope" CHECK (("medical_pgr_communications"."scope_kind" = 'ges' and "medical_pgr_communications"."ges_id" is not null and "medical_pgr_communications"."job_role_id" is null and "medical_pgr_communications"."work_unit_id" is null)
        or ("medical_pgr_communications"."scope_kind" = 'job_role' and "medical_pgr_communications"."job_role_id" is not null and "medical_pgr_communications"."ges_id" is null and "medical_pgr_communications"."work_unit_id" is null)
        or ("medical_pgr_communications"."scope_kind" = 'work_unit' and "medical_pgr_communications"."work_unit_id" is not null and "medical_pgr_communications"."ges_id" is null and "medical_pgr_communications"."job_role_id" is null)),
	CONSTRAINT "ck_medical_pgr_communications_text" CHECK (char_length(btrim("medical_pgr_communications"."subject")) between 5 and 200
        and char_length(btrim("medical_pgr_communications"."description")) between 20 and 4000
        and "medical_pgr_communications"."subject" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}' and "medical_pgr_communications"."description" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}')
);
--> statement-breakpoint
ALTER TABLE "medical_pgr_communications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "medical_pgr_communication_events" ADD CONSTRAINT "medical_pgr_communication_events_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_pgr_communication_events" ADD CONSTRAINT "fk_medical_pgr_communication_events_communication" FOREIGN KEY ("communication_id","org_id","company_id") REFERENCES "public"."medical_pgr_communications"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_pgr_communications" ADD CONSTRAINT "medical_pgr_communications_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_pgr_communications" ADD CONSTRAINT "fk_medical_pgr_communications_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_pgr_communications" ADD CONSTRAINT "fk_medical_pgr_communications_medico" FOREIGN KEY ("authored_by_medico_id","org_id") REFERENCES "public"."medicos"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_medical_pgr_communication_events_communication" ON "medical_pgr_communication_events" USING btree ("org_id","communication_id","recorded_at");--> statement-breakpoint
CREATE INDEX "idx_medical_pgr_communications_company" ON "medical_pgr_communications" USING btree ("org_id","company_id","created_at");--> statement-breakpoint
CREATE POLICY "medical_pgr_communication_events_isolation" ON "medical_pgr_communication_events" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "medical_pgr_communication_events_module_access" ON "medical_pgr_communication_events" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communication_events"."org_id" and cm.company_id = "medical_pgr_communication_events"."company_id" and cm.module = 'medicine' and cm.enabled = true) or exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communication_events"."org_id" and cm.company_id = "medical_pgr_communication_events"."company_id" and cm.module = 'pgr' and cm.enabled = true))) WITH CHECK ((exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communication_events"."org_id" and cm.company_id = "medical_pgr_communication_events"."company_id" and cm.module = 'medicine' and cm.enabled = true) or exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communication_events"."org_id" and cm.company_id = "medical_pgr_communication_events"."company_id" and cm.module = 'pgr' and cm.enabled = true)));--> statement-breakpoint
CREATE POLICY "medical_pgr_communication_events_actor_scope" ON "medical_pgr_communication_events" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_pgr_communication_events"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_pgr_communication_events"."company_id")));--> statement-breakpoint
CREATE POLICY "medical_pgr_communication_events_insert" ON "medical_pgr_communication_events" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("medical_pgr_communication_events"."actor_user_id" = current_setting('app.current_actor', true) and exists (
        select 1 from public.medical_pgr_communications c
        where c.id = "medical_pgr_communication_events"."communication_id" and c.org_id = "medical_pgr_communication_events"."org_id" and c.company_id = "medical_pgr_communication_events"."company_id"
          and (
            ("medical_pgr_communication_events"."kind" = 'cancelled' and c.created_by = current_setting('app.current_actor', true))
            or (c.destination = 'internal_pgr' and "medical_pgr_communication_events"."kind" in ('acknowledged','responded','closed')
              and c.created_by <> current_setting('app.current_actor', true) and exists (select 1 from public.org_memberships om where om.org_id = "medical_pgr_communication_events"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')) and exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communication_events"."org_id" and cm.company_id = "medical_pgr_communication_events"."company_id" and cm.module = 'pgr' and cm.enabled = true)
              and (nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_pgr_communication_events"."company_id" and s.area = case 'pgr' when 'pgr' then 'safety' when 'medicine' then 'health' end)))
            or (c.destination = 'external_pgr' and "medical_pgr_communication_events"."kind" in ('delivered_externally','closed')
              and exists (select 1 from public.org_memberships om where om.org_id = "medical_pgr_communication_events"."org_id"
    and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')) and exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communication_events"."org_id" and cm.company_id = "medical_pgr_communication_events"."company_id" and cm.module = 'medicine' and cm.enabled = true))
          )));--> statement-breakpoint
CREATE POLICY "medical_pgr_communications_isolation" ON "medical_pgr_communications" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "medical_pgr_communications_module_access" ON "medical_pgr_communications" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communications"."org_id" and cm.company_id = "medical_pgr_communications"."company_id" and cm.module = 'medicine' and cm.enabled = true) or exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communications"."org_id" and cm.company_id = "medical_pgr_communications"."company_id" and cm.module = 'pgr' and cm.enabled = true))) WITH CHECK ((exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communications"."org_id" and cm.company_id = "medical_pgr_communications"."company_id" and cm.module = 'medicine' and cm.enabled = true) or exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communications"."org_id" and cm.company_id = "medical_pgr_communications"."company_id" and cm.module = 'pgr' and cm.enabled = true)));--> statement-breakpoint
CREATE POLICY "medical_pgr_communications_actor_scope" ON "medical_pgr_communications" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_pgr_communications"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_pgr_communications"."company_id")));--> statement-breakpoint
CREATE POLICY "medical_pgr_communications_insert" ON "medical_pgr_communications" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("medical_pgr_communications"."created_by" = current_setting('app.current_actor', true)
        and exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communications"."org_id" and cm.company_id = "medical_pgr_communications"."company_id" and cm.module = 'medicine' and cm.enabled = true)
        and ("medical_pgr_communications"."destination" = 'external_pgr' or exists (select 1 from public.company_modules cm where cm.org_id = "medical_pgr_communications"."org_id" and cm.company_id = "medical_pgr_communications"."company_id" and cm.module = 'pgr' and cm.enabled = true))
        and exists (select 1 from public.pcmso_coordinator_assignments a
          where a.org_id = "medical_pgr_communications"."org_id" and a.company_id = "medical_pgr_communications"."company_id" and a.medico_id = "medical_pgr_communications"."authored_by_medico_id"
            and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
            and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id))));--> statement-breakpoint
-- Custom (NOB-110, F6b, lacuna 9): comunicação ao PGR e eventos são só inclusão (sem UPDATE e sem
-- DELETE para o app_runtime). A situação é derivada dos eventos na leitura.
GRANT SELECT, INSERT ON public.medical_pgr_communications TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.medical_pgr_communications FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.medical_pgr_communication_events TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.medical_pgr_communication_events FROM app_runtime;--> statement-breakpoint
-- Custom (NOB-110, F6b, D9.2): o grupo (GES, função ou unidade) é da mesma empresa e do mesmo
-- escritório; o nome do grupo é gravado como foto (o grupo pode ser excluído depois). A hora da
-- criação é a do banco. INVOKER: o grupo precisa estar visível ao ator (RLS).
CREATE OR REPLACE FUNCTION public.medical_pgr_communications_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  label text;
BEGIN
  IF NEW.scope_kind = 'ges' THEN
    SELECT g.name INTO label FROM public.ges g
      WHERE g.id = NEW.ges_id AND g.org_id = NEW.org_id AND g.company_id = NEW.company_id;
  ELSIF NEW.scope_kind = 'job_role' THEN
    SELECT j.title INTO label FROM public.job_roles j
      WHERE j.id = NEW.job_role_id AND j.org_id = NEW.org_id AND j.company_id = NEW.company_id;
  ELSIF NEW.scope_kind = 'work_unit' THEN
    SELECT w.name INTO label FROM public.work_units w
      WHERE w.id = NEW.work_unit_id AND w.org_id = NEW.org_id AND w.company_id = NEW.company_id;
  END IF;
  IF label IS NULL THEN
    RAISE EXCEPTION 'O grupo (GES, função ou unidade) não é da empresa da comunicação.'
      USING ERRCODE = '23514';
  END IF;
  NEW.scope_label := label;
  NEW.created_at := now();
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS medical_pgr_communications_guard ON public.medical_pgr_communications;--> statement-breakpoint
CREATE TRIGGER medical_pgr_communications_guard BEFORE INSERT ON public.medical_pgr_communications
  FOR EACH ROW EXECUTE FUNCTION public.medical_pgr_communications_guard();--> statement-breakpoint
-- Custom (NOB-110, F6b): transição dos eventos (mesma tabela de allowedCommunicationEvents no
-- domínio). Trava por comunicação (advisory lock da transação: o app_runtime não tem UPDATE para
-- travar a linha). Nada depois de encerrada ou cancelada; o autor cancela só antes de ciência,
-- resposta ou envio; PGR no sistema tem ciência, resposta e encerramento; PGR externo tem envio
-- registrado (data não futura, não anterior à comunicação) e encerramento. INVOKER.
CREATE OR REPLACE FUNCTION public.medical_pgr_communication_events_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  dest text;
  sent_on date;
  kinds text[];
  today date := (now() at time zone 'America/Sao_Paulo')::date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('medical_pgr_communication:' || NEW.communication_id::text, 0));
  SELECT c.destination, (c.created_at at time zone 'America/Sao_Paulo')::date INTO dest, sent_on
    FROM public.medical_pgr_communications c
    WHERE c.id = NEW.communication_id AND c.org_id = NEW.org_id AND c.company_id = NEW.company_id;
  IF dest IS NULL THEN
    RAISE EXCEPTION 'Comunicação inexistente.' USING ERRCODE = '23503';
  END IF;
  SELECT coalesce(array_agg(e.kind), '{}'::text[]) INTO kinds
    FROM public.medical_pgr_communication_events e
    WHERE e.org_id = NEW.org_id AND e.communication_id = NEW.communication_id;
  IF kinds && ARRAY['closed','cancelled'] THEN
    RAISE EXCEPTION 'A comunicação já foi encerrada ou cancelada.' USING ERRCODE = '23514';
  END IF;
  IF NEW.kind = 'cancelled' THEN
    IF kinds && ARRAY['acknowledged','responded','delivered_externally'] THEN
      RAISE EXCEPTION 'O autor só cancela antes da ciência, da resposta ou do envio.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF dest = 'internal_pgr' THEN
    IF NEW.kind = 'delivered_externally' THEN
      RAISE EXCEPTION 'O envio registrado é só do PGR externo.' USING ERRCODE = '23514';
    ELSIF NEW.kind = 'acknowledged' AND kinds && ARRAY['acknowledged','responded'] THEN
      RAISE EXCEPTION 'A ciência já foi registrada.' USING ERRCODE = '23514';
    ELSIF NEW.kind = 'closed' AND NOT (kinds && ARRAY['acknowledged','responded']) THEN
      RAISE EXCEPTION 'Encerrar exige a ciência ou a resposta da equipe do PGR.'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NEW.kind IN ('acknowledged','responded') THEN
      RAISE EXCEPTION 'Ciência e resposta são do PGR no sistema; no PGR externo, registre o envio.'
        USING ERRCODE = '23514';
    ELSIF NEW.kind = 'delivered_externally' AND 'delivered_externally' = ANY (kinds) THEN
      RAISE EXCEPTION 'O envio ao PGR externo já foi registrado.' USING ERRCODE = '23514';
    ELSIF NEW.kind = 'closed' AND NOT ('delivered_externally' = ANY (kinds)) THEN
      RAISE EXCEPTION 'Encerrar exige o envio ao PGR externo registrado.' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.delivered_on IS NOT NULL AND (NEW.delivered_on > today OR NEW.delivered_on < sent_on) THEN
    RAISE EXCEPTION 'A data do envio não pode ser futura nem anterior à comunicação.'
      USING ERRCODE = '23514';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS medical_pgr_communication_events_guard ON public.medical_pgr_communication_events;--> statement-breakpoint
CREATE TRIGGER medical_pgr_communication_events_guard BEFORE INSERT ON public.medical_pgr_communication_events
  FOR EACH ROW EXECUTE FUNCTION public.medical_pgr_communication_events_guard();
