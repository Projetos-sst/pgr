ALTER TABLE "pcmso_coordinator_assignments" ADD CONSTRAINT "uq_pcmso_coordinators_identity" UNIQUE("id","org_id","company_id");--> statement-breakpoint
CREATE TABLE "medical_record_custody_transfer_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"note" text,
	"medico_id" uuid,
	"successor_assignment_id" uuid,
	"actor_user_id" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_custody_transfer_events_kind" CHECK ("medical_record_custody_transfer_events"."kind" in ('accepted','accepted_with_reservations','not_received','custody_by_organization','cancelled','successor_designated')),
	CONSTRAINT "ck_custody_transfer_events_medico" CHECK (("medical_record_custody_transfer_events"."kind" in ('accepted','accepted_with_reservations','not_received')) = ("medical_record_custody_transfer_events"."medico_id" is not null)),
	CONSTRAINT "ck_custody_transfer_events_successor" CHECK (("medical_record_custody_transfer_events"."kind" = 'successor_designated') = ("medical_record_custody_transfer_events"."successor_assignment_id" is not null)),
	CONSTRAINT "ck_custody_transfer_events_note" CHECK (("medical_record_custody_transfer_events"."note" is null or (char_length(btrim("medical_record_custody_transfer_events"."note")) between 10 and 2000 and "medical_record_custody_transfer_events"."note" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}'))
        and ("medical_record_custody_transfer_events"."kind" in ('accepted','successor_designated') or "medical_record_custody_transfer_events"."note" is not null))
);
--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfer_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "medical_record_custody_transfer_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"exam_count" integer NOT NULL,
	CONSTRAINT "ck_custody_transfer_items_count" CHECK ("medical_record_custody_transfer_items"."exam_count" > 0)
);
--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfer_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "medical_record_custody_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"from_assignment_id" uuid NOT NULL,
	"to_assignment_id" uuid,
	"transfer_on" date NOT NULL,
	"inventory_counts" jsonb NOT NULL,
	"inventory_sha256" text NOT NULL,
	"physical_archive_note" text,
	"custodian_note" text,
	"opened_by" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_custody_transfers_identity" UNIQUE("id","org_id","company_id"),
	CONSTRAINT "ck_custody_transfers_inventory" CHECK (jsonb_typeof("medical_record_custody_transfers"."inventory_counts") = 'object' and "medical_record_custody_transfers"."inventory_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "ck_custody_transfers_archive" CHECK ("medical_record_custody_transfers"."physical_archive_note" is null or (char_length(btrim("medical_record_custody_transfers"."physical_archive_note")) between 1 and 1000 and "medical_record_custody_transfers"."physical_archive_note" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}')),
	CONSTRAINT "ck_custody_transfers_custodian" CHECK ("medical_record_custody_transfers"."custodian_note" is null or (char_length(btrim("medical_record_custody_transfers"."custodian_note")) between 1 and 1000 and "medical_record_custody_transfers"."custodian_note" !~ '\d{3}\.?\d{3}\.?\d{3}-?\d{2}')),
	CONSTRAINT "ck_custody_transfers_not_self" CHECK ("medical_record_custody_transfers"."to_assignment_id" is null or "medical_record_custody_transfers"."to_assignment_id" <> "medical_record_custody_transfers"."from_assignment_id")
);
--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfer_events" ADD CONSTRAINT "medical_record_custody_transfer_events_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfer_events" ADD CONSTRAINT "fk_custody_transfer_events_transfer" FOREIGN KEY ("transfer_id","org_id","company_id") REFERENCES "public"."medical_record_custody_transfers"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfer_events" ADD CONSTRAINT "fk_custody_transfer_events_medico" FOREIGN KEY ("medico_id","org_id") REFERENCES "public"."medicos"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfer_events" ADD CONSTRAINT "fk_custody_transfer_events_successor" FOREIGN KEY ("successor_assignment_id","org_id","company_id") REFERENCES "public"."pcmso_coordinator_assignments"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfer_items" ADD CONSTRAINT "medical_record_custody_transfer_items_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfer_items" ADD CONSTRAINT "fk_custody_transfer_items_transfer" FOREIGN KEY ("transfer_id","org_id","company_id") REFERENCES "public"."medical_record_custody_transfers"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfer_items" ADD CONSTRAINT "fk_custody_transfer_items_employee" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfers" ADD CONSTRAINT "medical_record_custody_transfers_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfers" ADD CONSTRAINT "fk_custody_transfers_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfers" ADD CONSTRAINT "fk_custody_transfers_from" FOREIGN KEY ("from_assignment_id","org_id","company_id") REFERENCES "public"."pcmso_coordinator_assignments"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_record_custody_transfers" ADD CONSTRAINT "fk_custody_transfers_to" FOREIGN KEY ("to_assignment_id","org_id","company_id") REFERENCES "public"."pcmso_coordinator_assignments"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_custody_transfer_events_transfer" ON "medical_record_custody_transfer_events" USING btree ("org_id","transfer_id","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_custody_transfer_items" ON "medical_record_custody_transfer_items" USING btree ("org_id","transfer_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_custody_transfers_from" ON "medical_record_custody_transfers" USING btree ("org_id","from_assignment_id");--> statement-breakpoint
CREATE INDEX "idx_custody_transfers_company" ON "medical_record_custody_transfers" USING btree ("org_id","company_id","transfer_on");--> statement-breakpoint
CREATE POLICY "custody_transfer_events_isolation" ON "medical_record_custody_transfer_events" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "custody_transfer_events_module_access" ON "medical_record_custody_transfer_events" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "medical_record_custody_transfer_events"."org_id" and cm.company_id = "medical_record_custody_transfer_events"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "medical_record_custody_transfer_events"."org_id" and cm.company_id = "medical_record_custody_transfer_events"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "custody_transfer_events_actor_scope" ON "medical_record_custody_transfer_events" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_record_custody_transfer_events"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_record_custody_transfer_events"."company_id")));--> statement-breakpoint
CREATE POLICY "custody_transfer_events_insert" ON "medical_record_custody_transfer_events" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("medical_record_custody_transfer_events"."actor_user_id" = current_setting('app.current_actor', true) and (
        ("medical_record_custody_transfer_events"."kind" in ('accepted','accepted_with_reservations','not_received')
          and "medical_record_custody_transfer_events"."medico_id" in (select public.actor_clinical_medico_ids("medical_record_custody_transfer_events"."org_id")))
        or ("medical_record_custody_transfer_events"."kind" in ('custody_by_organization','cancelled','successor_designated') and exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = current_setting('app.current_actor', true) and m.role in ('owner','org:admin')))));--> statement-breakpoint
CREATE POLICY "custody_transfer_items_isolation" ON "medical_record_custody_transfer_items" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "custody_transfer_items_module_access" ON "medical_record_custody_transfer_items" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "medical_record_custody_transfer_items"."org_id" and cm.company_id = "medical_record_custody_transfer_items"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "medical_record_custody_transfer_items"."org_id" and cm.company_id = "medical_record_custody_transfer_items"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "custody_transfer_items_actor_scope" ON "medical_record_custody_transfer_items" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_record_custody_transfer_items"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_record_custody_transfer_items"."company_id")));--> statement-breakpoint
CREATE POLICY "custody_transfer_items_read" ON "medical_record_custody_transfer_items" AS RESTRICTIVE FOR SELECT TO "app_runtime" USING (exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = current_setting('app.current_actor', true) and m.role in ('owner','org:admin')) or (exists (select 1 from public.medical_record_custody_transfers t
    join public.pcmso_coordinator_assignments a on a.org_id = t.org_id
      and a.id in (t.from_assignment_id, t.to_assignment_id)
    where t.id = "medical_record_custody_transfer_items"."transfer_id" and t.org_id = "medical_record_custody_transfer_items"."org_id"
      and a.medico_id in (select public.actor_clinical_medico_ids(t.org_id)))
  or exists (select 1 from public.medical_record_custody_transfer_events e
    join public.pcmso_coordinator_assignments a on a.org_id = e.org_id
      and a.id = e.successor_assignment_id
    where e.transfer_id = "medical_record_custody_transfer_items"."transfer_id" and e.org_id = "medical_record_custody_transfer_items"."org_id" and e.kind = 'successor_designated'
      and a.medico_id in (select public.actor_clinical_medico_ids(e.org_id)))));--> statement-breakpoint
CREATE POLICY "custody_transfer_items_owner_insert" ON "medical_record_custody_transfer_items" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK (exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = current_setting('app.current_actor', true) and m.role in ('owner','org:admin')));--> statement-breakpoint
CREATE POLICY "custody_transfers_isolation" ON "medical_record_custody_transfers" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "custody_transfers_module_access" ON "medical_record_custody_transfers" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "medical_record_custody_transfers"."org_id" and cm.company_id = "medical_record_custody_transfers"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "medical_record_custody_transfers"."org_id" and cm.company_id = "medical_record_custody_transfers"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "custody_transfers_actor_scope" ON "medical_record_custody_transfers" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_record_custody_transfers"."company_id"))) WITH CHECK ((nullif(current_setting('app.current_actor', true), '') is null or exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = nullif(current_setting('app.current_actor', true), '') and m.role in ('owner','org:admin')) or not exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '')) or exists (select 1 from public.member_access_scopes s where s.org_id = current_setting('app.current_org', true) and s.user_id = nullif(current_setting('app.current_actor', true), '') and s.company_id = "medical_record_custody_transfers"."company_id")));--> statement-breakpoint
CREATE POLICY "custody_transfers_owner_insert" ON "medical_record_custody_transfers" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK (exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = current_setting('app.current_actor', true) and m.role in ('owner','org:admin')) and "medical_record_custody_transfers"."opened_by" = current_setting('app.current_actor', true));--> statement-breakpoint
-- Custom (NOB-110, F6b, lacuna 3): termo, lista e eventos só inclusão (sem UPDATE e sem DELETE
-- para o app_runtime). Nada é copiado nem movido; o acesso clínico segue o coordenador em vigor.
GRANT SELECT, INSERT ON public.medical_record_custody_transfers TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.medical_record_custody_transfers FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.medical_record_custody_transfer_items TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.medical_record_custody_transfer_items FROM app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON public.medical_record_custody_transfer_events TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.medical_record_custody_transfer_events FROM app_runtime;--> statement-breakpoint
-- Custom (NOB-110, F6b, NR-7 7.6.1.2): o termo parte de uma designação já encerrada; o sucessor,
-- quando houver, começa no dia seguinte ao fim da anterior; a data do termo é o início do
-- sucessor ou o fim da anterior. A hora de abertura é a do banco. INVOKER.
CREATE OR REPLACE FUNCTION public.medical_record_custody_transfers_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  from_ends date;
  to_starts date;
BEGIN
  SELECT a.ends_on INTO from_ends FROM public.pcmso_coordinator_assignments a
    WHERE a.id = NEW.from_assignment_id AND a.org_id = NEW.org_id;
  IF from_ends IS NULL THEN
    RAISE EXCEPTION 'O termo parte de uma designação de coordenador já encerrada.'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.to_assignment_id IS NOT NULL THEN
    SELECT a.starts_on INTO to_starts FROM public.pcmso_coordinator_assignments a
      WHERE a.id = NEW.to_assignment_id AND a.org_id = NEW.org_id;
    IF to_starts IS DISTINCT FROM from_ends + 1 THEN
      RAISE EXCEPTION 'O sucessor do termo começa no dia seguinte ao fim da designação anterior.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.transfer_on IS DISTINCT FROM coalesce(to_starts, from_ends) THEN
    RAISE EXCEPTION 'A data do termo é o início do sucessor ou o fim da designação anterior.'
      USING ERRCODE = '23514';
  END IF;
  NEW.opened_at := now();
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS medical_record_custody_transfers_guard ON public.medical_record_custody_transfers;--> statement-breakpoint
CREATE TRIGGER medical_record_custody_transfers_guard BEFORE INSERT ON public.medical_record_custody_transfers
  FOR EACH ROW EXECUTE FUNCTION public.medical_record_custody_transfers_guard();--> statement-breakpoint
-- Custom (NOB-110, F6b): transições do termo (mesma tabela do domínio), serializadas por termo
-- com trava transacional (o app_runtime não tem UPDATE para FOR UPDATE). O sucessor é o da
-- designação ligada no termo ou o ligado depois por successor_designated (owner, termo sem
-- sucessor e sem evento, ou com a guarda pela organização registrada). Aceite, ressalva e "não
-- recebido" só com medico_id = médico do sucessor (a policy confere a conta clínica). INVOKER.
CREATE OR REPLACE FUNCTION public.medical_record_custody_transfer_events_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  successor uuid;
  successor_medico uuid;
  from_ends date;
  successor_starts date;
  last_kind text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('custody_transfer:' || NEW.transfer_id::text, 0));
  SELECT t.to_assignment_id, f.ends_on INTO successor, from_ends
    FROM public.medical_record_custody_transfers t
    JOIN public.pcmso_coordinator_assignments f ON f.id = t.from_assignment_id AND f.org_id = t.org_id
    WHERE t.id = NEW.transfer_id AND t.org_id = NEW.org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Termo de transferência inexistente.' USING ERRCODE = '23503';
  END IF;
  IF successor IS NULL THEN
    SELECT e.successor_assignment_id INTO successor FROM public.medical_record_custody_transfer_events e
      WHERE e.transfer_id = NEW.transfer_id AND e.org_id = NEW.org_id AND e.kind = 'successor_designated'
      ORDER BY e.recorded_at DESC, e.id DESC LIMIT 1;
  END IF;
  SELECT e.kind INTO last_kind FROM public.medical_record_custody_transfer_events e
    WHERE e.transfer_id = NEW.transfer_id AND e.org_id = NEW.org_id
    ORDER BY e.recorded_at DESC, e.id DESC LIMIT 1;
  IF NOT (
    (successor IS NOT NULL AND (last_kind IS NULL OR last_kind = 'successor_designated')
      AND NEW.kind IN ('accepted','accepted_with_reservations','not_received','cancelled'))
    OR (successor IS NOT NULL AND last_kind = 'not_received'
      AND NEW.kind IN ('accepted','accepted_with_reservations','cancelled'))
    OR (successor IS NULL AND last_kind IS NULL
      AND NEW.kind IN ('custody_by_organization','cancelled'))
    OR (successor IS NULL AND (last_kind IS NULL OR last_kind = 'custody_by_organization')
      AND NEW.kind = 'successor_designated')
  ) THEN
    RAISE EXCEPTION 'Evento não permitido na situação atual do termo.' USING ERRCODE = '23514';
  END IF;
  IF NEW.kind = 'successor_designated' THEN
    SELECT a.starts_on INTO successor_starts FROM public.pcmso_coordinator_assignments a
      WHERE a.id = NEW.successor_assignment_id AND a.org_id = NEW.org_id;
    IF successor_starts IS NULL OR successor_starts <= from_ends OR EXISTS (
      SELECT 1 FROM public.pcmso_coordinator_assignments o
      WHERE o.org_id = NEW.org_id AND o.company_id = NEW.company_id
        AND o.starts_on > from_ends AND o.starts_on < successor_starts
    ) THEN
      RAISE EXCEPTION 'O sucessor é a primeira designação depois do fim da anterior.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.kind IN ('accepted','accepted_with_reservations','not_received') THEN
    SELECT a.medico_id INTO successor_medico FROM public.pcmso_coordinator_assignments a
      WHERE a.id = successor AND a.org_id = NEW.org_id;
    IF NEW.medico_id IS DISTINCT FROM successor_medico THEN
      RAISE EXCEPTION 'Só o médico sucessor registra o recebimento dos prontuários.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  NEW.recorded_at := clock_timestamp();
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS medical_record_custody_transfer_events_guard ON public.medical_record_custody_transfer_events;--> statement-breakpoint
CREATE TRIGGER medical_record_custody_transfer_events_guard BEFORE INSERT ON public.medical_record_custody_transfer_events
  FOR EACH ROW EXECUTE FUNCTION public.medical_record_custody_transfer_events_guard();--> statement-breakpoint
-- Custom (NOB-110, F6b, NR-7 7.6.1.2): inventário do termo por health_exams.company_id (a RLS de
-- leitura dos exames olha a empresa ATUAL do trabalhador e esconderia quem foi para empresa sem
-- Medicina). Exame legado sem empresa de origem entra se o trabalhador está hoje na empresa do
-- termo. Só leitura, só contagens e ids; só no tenant da sessão e só para o owner (quem abre o
-- termo). DEFINER com search_path fixo; EXECUTE só para o app_runtime.
CREATE OR REPLACE FUNCTION public.custody_transfer_inventory(p_org text, p_company uuid)
RETURNS TABLE (employee_id uuid, exam_count integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
#variable_conflict use_column
DECLARE
  v_tenant text := nullif(current_setting('app.current_org', true), '');
BEGIN
  IF v_tenant IS NULL OR p_org IS DISTINCT FROM v_tenant THEN
    RAISE EXCEPTION 'Consulta fora do escritório da sessão.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.org_memberships m
    WHERE m.org_id = p_org AND m.user_id = current_setting('app.current_actor', true)
      AND m.role IN ('owner','org:admin')
  ) THEN
    RAISE EXCEPTION 'Só o responsável pelo escritório abre o termo de transferência.'
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company AND c.org_id = p_org) THEN
    RAISE EXCEPTION 'Empresa fora do escritório da sessão.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT h.employee_id, count(*)::integer
      FROM public.health_exams h
     WHERE h.org_id = p_org
       AND (h.company_id = p_company OR (h.company_id IS NULL AND EXISTS (
         SELECT 1 FROM public.employees e
         WHERE e.id = h.employee_id AND e.org_id = p_org AND e.company_id = p_company)))
     GROUP BY h.employee_id;
END $fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.custody_transfer_inventory(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.custody_transfer_inventory(text, uuid) TO app_runtime;
