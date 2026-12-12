CREATE TABLE "complementary_result_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"procedure_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"method" text,
	"channel_description" text,
	"delivered_by_kind" text,
	"delivered_by_name" text,
	"content" jsonb,
	"content_sha256" text,
	"evidence_kind" text,
	"evidence_path" text,
	"evidence_sha256" text,
	"evidence_size_bytes" integer,
	"evidence_content_type" text,
	"voids_id" uuid,
	"void_reason" text,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_result_receipts_id_scope" UNIQUE("id","org_id","procedure_id"),
	CONSTRAINT "ck_result_receipts_kind" CHECK ("complementary_result_receipts"."kind" in ('delivered','physical_copy_requested','voided')),
	CONSTRAINT "ck_result_receipts_delivered" CHECK (("complementary_result_receipts"."kind" = 'delivered') = ("complementary_result_receipts"."method" is not null)
        and ("complementary_result_receipts"."kind" = 'delivered') = ("complementary_result_receipts"."delivered_by_kind" is not null)
        and ("complementary_result_receipts"."kind" = 'delivered') = ("complementary_result_receipts"."delivered_by_name" is not null)
        and ("complementary_result_receipts"."kind" = 'delivered') = ("complementary_result_receipts"."content" is not null)
        and ("complementary_result_receipts"."content" is null) = ("complementary_result_receipts"."content_sha256" is null)
        and ("complementary_result_receipts"."method" is null or "complementary_result_receipts"."method" in ('physical_copy','digital_copy'))
        and ("complementary_result_receipts"."delivered_by_kind" is null or "complementary_result_receipts"."delivered_by_kind" in ('health_team','clinic','office'))
        and ("complementary_result_receipts"."delivered_by_name" is null or char_length(btrim("complementary_result_receipts"."delivered_by_name")) between 2 and 200)
        and ("complementary_result_receipts"."content_sha256" is null or "complementary_result_receipts"."content_sha256" ~ '^[0-9a-f]{64}$')
        and ("complementary_result_receipts"."method" is distinct from 'digital_copy' or char_length(btrim(coalesce("complementary_result_receipts"."channel_description", ''))) >= 5)
        and ("complementary_result_receipts"."channel_description" is null or "complementary_result_receipts"."method" = 'digital_copy')),
	CONSTRAINT "ck_result_receipts_evidence" CHECK ((("complementary_result_receipts"."evidence_kind" is null) = ("complementary_result_receipts"."evidence_path" is null)
          and ("complementary_result_receipts"."evidence_path" is null) = ("complementary_result_receipts"."evidence_sha256" is null)
          and ("complementary_result_receipts"."evidence_path" is null) = ("complementary_result_receipts"."evidence_size_bytes" is null)
          and ("complementary_result_receipts"."evidence_path" is null) = ("complementary_result_receipts"."evidence_content_type" is null))
        and ("complementary_result_receipts"."evidence_kind" is null or ("complementary_result_receipts"."kind" = 'delivered' and "complementary_result_receipts"."evidence_kind" in ('signed_receipt','channel_confirmation')))
        and ("complementary_result_receipts"."evidence_sha256" is null or "complementary_result_receipts"."evidence_sha256" ~ '^[0-9a-f]{64}$')
        and ("complementary_result_receipts"."evidence_size_bytes" is null or "complementary_result_receipts"."evidence_size_bytes" > 0)
        and ("complementary_result_receipts"."evidence_content_type" is null or "complementary_result_receipts"."evidence_content_type" in ('application/pdf','image/jpeg','image/png'))),
	CONSTRAINT "ck_result_receipts_void" CHECK (("complementary_result_receipts"."kind" = 'voided') = ("complementary_result_receipts"."voids_id" is not null)
        and ("complementary_result_receipts"."voids_id" is null) = ("complementary_result_receipts"."void_reason" is null)
        and ("complementary_result_receipts"."void_reason" is null or char_length(btrim("complementary_result_receipts"."void_reason")) between 10 and 1000)
        and ("complementary_result_receipts"."voids_id" is null or "complementary_result_receipts"."voids_id" <> "complementary_result_receipts"."id"))
);
--> statement-breakpoint
ALTER TABLE "complementary_result_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "standalone_complementary_procedures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"procedure_code" text NOT NULL,
	"other_description" text,
	"performed_at" date NOT NULL,
	"result_status" text DEFAULT 'pending' NOT NULL,
	"result_available_on" date,
	"clinic_id" uuid,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"annulled_at" timestamp with time zone,
	"annulled_by" text,
	"annulment_reason" text,
	CONSTRAINT "uq_standalone_procedures_identity" UNIQUE("id","org_id","company_id","employee_id"),
	CONSTRAINT "ck_standalone_procedures_code" CHECK ("standalone_complementary_procedures"."procedure_code" ~ '^[0-9]{4}$' and "standalone_complementary_procedures"."procedure_code" <> '0295'),
	CONSTRAINT "ck_standalone_procedures_other" CHECK (("standalone_complementary_procedures"."procedure_code" = '9999') = ("standalone_complementary_procedures"."other_description" is not null)
        and ("standalone_complementary_procedures"."other_description" is null or char_length(btrim("standalone_complementary_procedures"."other_description")) between 1 and 500)),
	CONSTRAINT "ck_standalone_procedures_result" CHECK ("standalone_complementary_procedures"."result_status" in ('pending','available')
        and ("standalone_complementary_procedures"."result_status" = 'available') = ("standalone_complementary_procedures"."result_available_on" is not null)
        and ("standalone_complementary_procedures"."result_available_on" is null or "standalone_complementary_procedures"."result_available_on" >= "standalone_complementary_procedures"."performed_at")),
	CONSTRAINT "ck_standalone_procedures_annulment" CHECK (("standalone_complementary_procedures"."annulled_at" is null and "standalone_complementary_procedures"."annulled_by" is null and "standalone_complementary_procedures"."annulment_reason" is null) or ("standalone_complementary_procedures"."annulled_at" is not null and "standalone_complementary_procedures"."annulled_by" is not null and char_length(btrim("standalone_complementary_procedures"."annulment_reason")) between 10 and 2000))
);
--> statement-breakpoint
ALTER TABLE "standalone_complementary_procedures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "complementary_result_receipts" ADD CONSTRAINT "complementary_result_receipts_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_result_receipts" ADD CONSTRAINT "fk_result_receipts_procedure" FOREIGN KEY ("procedure_id","org_id","company_id","employee_id") REFERENCES "public"."standalone_complementary_procedures"("id","org_id","company_id","employee_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_result_receipts" ADD CONSTRAINT "fk_result_receipts_voids" FOREIGN KEY ("voids_id","org_id","procedure_id") REFERENCES "public"."complementary_result_receipts"("id","org_id","procedure_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standalone_complementary_procedures" ADD CONSTRAINT "standalone_complementary_procedures_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standalone_complementary_procedures" ADD CONSTRAINT "fk_standalone_procedures_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standalone_complementary_procedures" ADD CONSTRAINT "fk_standalone_procedures_employee" FOREIGN KEY ("employee_id","org_id") REFERENCES "public"."employees"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standalone_complementary_procedures" ADD CONSTRAINT "fk_standalone_procedures_clinic" FOREIGN KEY ("clinic_id","org_id") REFERENCES "public"."clinics"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_result_receipts_voids" ON "complementary_result_receipts" USING btree ("voids_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_result_receipts_evidence_path" ON "complementary_result_receipts" USING btree ("evidence_path");--> statement-breakpoint
CREATE INDEX "idx_result_receipts_procedure" ON "complementary_result_receipts" USING btree ("org_id","procedure_id","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_standalone_procedures_active" ON "standalone_complementary_procedures" USING btree ("org_id","employee_id","procedure_code","performed_at",coalesce("other_description", '')) WHERE "standalone_complementary_procedures"."annulled_at" is null;--> statement-breakpoint
CREATE INDEX "idx_standalone_procedures_employee" ON "standalone_complementary_procedures" USING btree ("org_id","employee_id","performed_at");--> statement-breakpoint
CREATE INDEX "idx_standalone_procedures_company" ON "standalone_complementary_procedures" USING btree ("org_id","company_id");--> statement-breakpoint
CREATE POLICY "complementary_result_receipts_isolation" ON "complementary_result_receipts" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "complementary_result_receipts_module_access" ON "complementary_result_receipts" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "complementary_result_receipts"."org_id" and cm.company_id = "complementary_result_receipts"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "complementary_result_receipts"."org_id" and cm.company_id = "complementary_result_receipts"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "complementary_result_receipts_insert" ON "complementary_result_receipts" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("complementary_result_receipts"."recorded_by" = current_setting('app.current_actor', true)
        and exists (select 1 from public.org_memberships om where om.org_id = "complementary_result_receipts"."org_id"
    and om.user_id = current_setting('app.current_actor', true)
    and om.role in ('owner','collaborator','org:admin','org:member'))
        and exists (select 1 from public.standalone_complementary_procedures p
          where p.id = "complementary_result_receipts"."procedure_id" and p.org_id = "complementary_result_receipts"."org_id" and p.company_id = "complementary_result_receipts"."company_id"
            and p.employee_id = "complementary_result_receipts"."employee_id" and p.annulled_at is null
            and ("complementary_result_receipts"."kind" <> 'delivered' or p.result_status = 'available')));--> statement-breakpoint
CREATE POLICY "standalone_complementary_procedures_isolation" ON "standalone_complementary_procedures" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "standalone_complementary_procedures_module_access" ON "standalone_complementary_procedures" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "standalone_complementary_procedures"."org_id" and cm.company_id = "standalone_complementary_procedures"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "standalone_complementary_procedures"."org_id" and cm.company_id = "standalone_complementary_procedures"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "standalone_complementary_procedures_insert" ON "standalone_complementary_procedures" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("standalone_complementary_procedures"."created_by" = current_setting('app.current_actor', true) and "standalone_complementary_procedures"."updated_by" = current_setting('app.current_actor', true)
        and "standalone_complementary_procedures"."annulled_at" is null
        and exists (select 1 from public.org_memberships om where om.org_id = "standalone_complementary_procedures"."org_id"
    and om.user_id = current_setting('app.current_actor', true)
    and om.role in ('owner','collaborator','org:admin','org:member'))
        and exists (select 1 from public.employees e where e.id = "standalone_complementary_procedures"."employee_id"
          and e.org_id = "standalone_complementary_procedures"."org_id" and e.company_id = "standalone_complementary_procedures"."company_id"));--> statement-breakpoint
CREATE POLICY "standalone_complementary_procedures_update" ON "standalone_complementary_procedures" AS RESTRICTIVE FOR UPDATE TO "app_runtime" USING ("standalone_complementary_procedures"."annulled_at" is null) WITH CHECK ("standalone_complementary_procedures"."updated_by" = current_setting('app.current_actor', true) and exists (select 1 from public.org_memberships om where om.org_id = "standalone_complementary_procedures"."org_id"
    and om.user_id = current_setting('app.current_actor', true)
    and om.role in ('owner','collaborator','org:admin','org:member')));--> statement-breakpoint
-- Custom (NOB-110, F2d, frente 1; NR-7 7.5.19.3 e 7.6.1): o avulso é prontuário. Sem DELETE para o
-- app (a correção é a anulação auditada); só a situação do resultado, a clínica e a autoria da
-- alteração mudam (GRANT por coluna). Os recibos são só de inclusão.
REVOKE ALL ON public.standalone_complementary_procedures FROM app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.standalone_complementary_procedures TO app_runtime;
--> statement-breakpoint
GRANT UPDATE (result_status, result_available_on, clinic_id, updated_by, updated_at)
  ON public.standalone_complementary_procedures TO app_runtime;
--> statement-breakpoint
REVOKE ALL ON public.complementary_result_receipts FROM app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.complementary_result_receipts TO app_runtime;
--> statement-breakpoint
DROP TRIGGER IF EXISTS set_updated_at_standalone_complementary_procedures ON public.standalone_complementary_procedures;
--> statement-breakpoint
CREATE TRIGGER set_updated_at_standalone_complementary_procedures BEFORE UPDATE ON public.standalone_complementary_procedures
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
-- Custom (NOB-110, F2d): guarda do avulso, para qualquer papel.
-- - datas de realização e de resultado disponível não são futuras (calendário de São Paulo);
-- - empresa, trabalhador, procedimento, data e autoria da criação não mudam;
-- - annulled_* só pelo gatilho do evento de ciclo de vida (profundidade >= 2), nunca na criação;
-- - avulso anulado não é editado (reativar antes);
-- - depois de uma entrega do resultado (não corrigida), a situação e a data do resultado não mudam.
CREATE OR REPLACE FUNCTION public.standalone_procedure_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.annulled_at IS NOT NULL OR NEW.annulled_by IS NOT NULL OR NEW.annulment_reason IS NOT NULL THEN
      RAISE EXCEPTION 'O complementar nasce ativo; a anulação é um evento de ciclo de vida, com motivo e autoria.'
        USING ERRCODE = '23514', CONSTRAINT = 'standalone_procedure_annulment_via_event';
    END IF;
    IF NEW.performed_at > v_today OR NEW.result_available_on > v_today THEN
      RAISE EXCEPTION 'Data de realização ou de resultado disponível não pode ser futura.'
        USING ERRCODE = '23514', CONSTRAINT = 'standalone_procedure_future_date';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.annulled_at, NEW.annulled_by, NEW.annulment_reason)
     IS DISTINCT FROM (OLD.annulled_at, OLD.annulled_by, OLD.annulment_reason) THEN
    IF pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION 'A anulação do complementar só é registrada pelo evento de ciclo de vida, com motivo e autoria.'
        USING ERRCODE = '23514', CONSTRAINT = 'standalone_procedure_annulment_via_event';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.annulled_at IS NOT NULL
     AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RAISE EXCEPTION 'Complementar com registro anulado não é editado.'
      USING ERRCODE = '23514', CONSTRAINT = 'standalone_procedure_annulled';
  END IF;
  IF (NEW.org_id, NEW.company_id, NEW.employee_id, NEW.procedure_code, NEW.other_description,
      NEW.performed_at, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.org_id, OLD.company_id, OLD.employee_id, OLD.procedure_code,
      OLD.other_description, OLD.performed_at, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Empresa, trabalhador, procedimento e data do complementar não mudam. Para corrigir, anule o registro e registre de novo.'
      USING ERRCODE = '23514', CONSTRAINT = 'standalone_procedure_frozen';
  END IF;
  IF NEW.result_available_on IS DISTINCT FROM OLD.result_available_on
     AND NEW.result_available_on > v_today THEN
    RAISE EXCEPTION 'Data de resultado disponível não pode ser futura.'
      USING ERRCODE = '23514', CONSTRAINT = 'standalone_procedure_future_date';
  END IF;
  IF (NEW.result_status, NEW.result_available_on) IS DISTINCT FROM (OLD.result_status, OLD.result_available_on)
     AND EXISTS (SELECT 1 FROM public.complementary_result_receipts r
                  WHERE r.org_id = OLD.org_id AND r.procedure_id = OLD.id AND r.kind = 'delivered'
                    AND NOT EXISTS (SELECT 1 FROM public.complementary_result_receipts v
                                     WHERE v.org_id = r.org_id AND v.voids_id = r.id)) THEN
    RAISE EXCEPTION 'O resultado já foi entregue ao trabalhador: a situação e a data do resultado não mudam. Corrija a entrega antes.'
      USING ERRCODE = '23514', CONSTRAINT = 'standalone_procedure_result_delivered';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.standalone_procedure_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER standalone_procedure_guard BEFORE INSERT OR UPDATE ON public.standalone_complementary_procedures
  FOR EACH ROW EXECUTE FUNCTION public.standalone_procedure_guard();
--> statement-breakpoint
-- Custom (NOB-110, F2d): momento do registro e alvo da correção, para qualquer papel.
-- - entrega: não futura (tolerância de 5 minutos) e não anterior ao dia em que o resultado ficou
--   disponível; pedido de via física: não futuro e não anterior à realização;
-- - correção: o registro corrigido não é outra correção (a FK composta já o prende ao mesmo
--   avulso; a policy de inclusão não lê a própria tabela, por causa da recursão de policy).
-- Lê sob a RLS de quem grava (INVOKER); linha invisível fica com a policy de inclusão, que recusa.
CREATE OR REPLACE FUNCTION public.complementary_result_receipt_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_performed date;
  v_available date;
  v_local date := (NEW.occurred_at AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF NEW.kind = 'voided' THEN
    IF EXISTS (SELECT 1 FROM public.complementary_result_receipts r
                WHERE r.id = NEW.voids_id AND r.org_id = NEW.org_id AND r.kind = 'voided') THEN
      RAISE EXCEPTION 'Uma correção não é corrigida: registre de novo.'
        USING ERRCODE = '23514', CONSTRAINT = 'result_receipt_void_target';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.occurred_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'A data do registro não pode ser futura.'
      USING ERRCODE = '23514', CONSTRAINT = 'result_receipt_occurred_at';
  END IF;
  SELECT p.performed_at, p.result_available_on INTO v_performed, v_available
    FROM public.standalone_complementary_procedures p
   WHERE p.id = NEW.procedure_id AND p.org_id = NEW.org_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF v_local < v_performed THEN
    RAISE EXCEPTION 'O registro não pode ser anterior à realização do exame.'
      USING ERRCODE = '23514', CONSTRAINT = 'result_receipt_occurred_at';
  END IF;
  IF NEW.kind = 'delivered' AND v_available IS NOT NULL AND v_local < v_available THEN
    RAISE EXCEPTION 'A entrega não pode ser anterior à data em que o resultado ficou disponível.'
      USING ERRCODE = '23514', CONSTRAINT = 'result_receipt_occurred_at';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complementary_result_receipt_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER complementary_result_receipt_guard BEFORE INSERT ON public.complementary_result_receipts
  FOR EACH ROW EXECUTE FUNCTION public.complementary_result_receipt_guard();
--> statement-breakpoint
-- Custom (NOB-110, F2d): o evento de ciclo de vida (0108) passa a tratar o avulso
-- (`standalone_procedure`). Anular não apaga nem altera os recibos (ficam no histórico); o avulso
-- anulado não recebe novos registros (policy de inclusão dos recibos). Reativar: só o
-- administrador (policy dos eventos da 0108). O ramo do exame (health_exam) não muda.
CREATE OR REPLACE FUNCTION public.health_record_lifecycle_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_company uuid;
  v_annulled timestamptz;
BEGIN
  IF NEW.org_id IS DISTINCT FROM current_setting('app.current_org', true) THEN
    RAISE EXCEPTION 'Evento de ciclo de vida fora do escritório da sessão.' USING ERRCODE = '42501';
  END IF;
  IF NEW.entity_type = 'standalone_procedure' THEN
    SELECT p.company_id, p.annulled_at INTO v_company, v_annulled
      FROM public.standalone_complementary_procedures p
     WHERE p.id = NEW.entity_id AND p.org_id = NEW.org_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Complementar não encontrado neste escritório.'
        USING ERRCODE = '23503', CONSTRAINT = 'health_record_lifecycle_entity';
    END IF;
    IF NEW.company_id IS DISTINCT FROM v_company THEN
      RAISE EXCEPTION 'A empresa do evento difere da empresa do complementar.'
        USING ERRCODE = '23514', CONSTRAINT = 'health_record_lifecycle_entity';
    END IF;
    IF NEW.action = 'annulled' THEN
      IF v_annulled IS NOT NULL THEN
        RAISE EXCEPTION 'O registro do complementar já está anulado.'
          USING ERRCODE = '23514', CONSTRAINT = 'standalone_procedure_annul_blocked';
      END IF;
      UPDATE public.standalone_complementary_procedures
         SET annulled_at = NEW.occurred_at, annulled_by = NEW.actor_user_id,
             annulment_reason = NEW.reason
       WHERE id = NEW.entity_id AND org_id = NEW.org_id;
    ELSE
      IF v_annulled IS NULL THEN
        RAISE EXCEPTION 'O registro do complementar não está anulado.'
          USING ERRCODE = '23514', CONSTRAINT = 'standalone_procedure_reinstate_blocked';
      END IF;
      UPDATE public.standalone_complementary_procedures
         SET annulled_at = NULL, annulled_by = NULL, annulment_reason = NULL
       WHERE id = NEW.entity_id AND org_id = NEW.org_id;
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.entity_type <> 'health_exam' THEN
    RAISE EXCEPTION 'Tipo de registro sem ciclo de vida nesta versão.'
      USING ERRCODE = '23514', CONSTRAINT = 'health_record_lifecycle_entity';
  END IF;
  SELECT h.company_id, h.annulled_at INTO v_company, v_annulled
    FROM public.health_exams h
   WHERE h.id = NEW.entity_id AND h.org_id = NEW.org_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Exame não encontrado neste escritório.'
      USING ERRCODE = '23503', CONSTRAINT = 'health_record_lifecycle_entity';
  END IF;
  IF NEW.company_id IS DISTINCT FROM v_company THEN
    RAISE EXCEPTION 'A empresa do evento difere da empresa do exame.'
      USING ERRCODE = '23514', CONSTRAINT = 'health_record_lifecycle_entity';
  END IF;
  IF NEW.action = 'annulled' THEN
    IF v_annulled IS NOT NULL THEN
      RAISE EXCEPTION 'O registro do exame já está anulado.'
        USING ERRCODE = '23514', CONSTRAINT = 'health_exam_annul_blocked';
    END IF;
    IF EXISTS (SELECT 1 FROM public.aso_signed_documents s
                WHERE s.org_id = NEW.org_id AND s.health_exam_id = NEW.entity_id)
       OR EXISTS (SELECT 1 FROM public.aso_deliveries d
                   WHERE d.org_id = NEW.org_id AND d.health_exam_id = NEW.entity_id)
       OR EXISTS (SELECT 1 FROM public.aso_external_releases r
                   WHERE r.org_id = NEW.org_id AND r.health_exam_id = NEW.entity_id) THEN
      RAISE EXCEPTION 'O exame tem ASO assinado, entrega ou liberação registrados: o registro não é anulado. Corrija pelo fluxo de substituição do ASO.'
        USING ERRCODE = '23514', CONSTRAINT = 'health_exam_annul_blocked';
    END IF;
    IF EXISTS (SELECT 1 FROM public.esocial_events e
                WHERE e.org_id = NEW.org_id AND e.event_type = 'S-2220' AND e.status <> 'draft'
                  AND (e.reference_id = NEW.entity_id
                       OR e.reference_id IN (SELECT s.id FROM public.aso_signed_documents s
                                              WHERE s.org_id = NEW.org_id
                                                AND s.health_exam_id = NEW.entity_id))) THEN
      RAISE EXCEPTION 'O exame tem S-2220 fora de rascunho: o registro não é anulado.'
        USING ERRCODE = '23514', CONSTRAINT = 'health_exam_annul_blocked';
    END IF;
    IF EXISTS (SELECT 1 FROM public.employee_absences a
                WHERE a.org_id = NEW.org_id AND a.return_exam_id = NEW.entity_id
                  AND a.cancelled_at IS NULL) THEN
      RAISE EXCEPTION 'O exame está vinculado como exame de retorno de um afastamento: o registro não é anulado.'
        USING ERRCODE = '23514', CONSTRAINT = 'health_exam_annul_blocked';
    END IF;
    IF EXISTS (SELECT 1 FROM public.aso_procedure_reuses r
                 JOIN public.health_exam_procedures p ON p.id = r.source_procedure_id AND p.org_id = r.org_id
                WHERE r.org_id = NEW.org_id AND p.health_exam_id = NEW.entity_id AND r.action = 'accepted'
                  AND NOT EXISTS (SELECT 1 FROM public.aso_procedure_reuses v
                                   WHERE v.org_id = r.org_id AND v.revokes_id = r.id)) THEN
      RAISE EXCEPTION 'Um complementar deste exame está aproveitado (aceite vigente) em outro exame: o registro não é anulado enquanto o aceite valer.'
        USING ERRCODE = '23514', CONSTRAINT = 'health_exam_annul_blocked';
    END IF;
    UPDATE public.health_exams
       SET annulled_at = NEW.occurred_at, annulled_by = NEW.actor_user_id,
           annulment_reason = NEW.reason
     WHERE id = NEW.entity_id AND org_id = NEW.org_id;
  ELSE
    IF v_annulled IS NULL THEN
      RAISE EXCEPTION 'O registro do exame não está anulado.'
        USING ERRCODE = '23514', CONSTRAINT = 'health_exam_reinstate_blocked';
    END IF;
    UPDATE public.health_exams
       SET annulled_at = NULL, annulled_by = NULL, annulment_reason = NULL
     WHERE id = NEW.entity_id AND org_id = NEW.org_id;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_record_lifecycle_apply() FROM PUBLIC;
--> statement-breakpoint
-- Custom (NOB-110, F2d): o escritório com complementar avulso ou recibo sob guarda também não é
-- apagado (NR-7 7.6.1.1). Mesma função da 0108, com as duas tabelas novas.
CREATE OR REPLACE FUNCTION public.orgs_health_records_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.health_exams WHERE org_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.employee_absences WHERE org_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.employee_chronic_conditions WHERE org_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.fatigue_checkins WHERE org_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.accidents WHERE org_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.standalone_complementary_procedures WHERE org_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.complementary_result_receipts WHERE org_id = OLD.id) THEN
    RAISE EXCEPTION 'O escritório tem registros de saúde sob guarda (NR-7 7.6.1.1): não é excluído.'
      USING ERRCODE = '23503', CONSTRAINT = 'orgs_health_records_retained',
            HINT = 'orgs_health_records_retained';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.orgs_health_records_guard() FROM PUBLIC;
--> statement-breakpoint
-- Custom (NOB-110, F2d): o último registro de saúde do trabalhador (0109) passa a contar o
-- complementar avulso (data de realização) e os recibos (data do registro). Só a data.
CREATE OR REPLACE FUNCTION public.health_record_last_activity(p_org text, p_employee uuid)
RETURNS date
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := nullif(current_setting('app.current_org', true), '');
BEGIN
  IF v_tenant IS NULL OR p_org IS DISTINCT FROM v_tenant THEN
    RAISE EXCEPTION 'Consulta fora do escritório da sessão.' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT max(d) FROM (
      SELECT h.performed_at AS d FROM public.health_exams h
       WHERE h.org_id = p_org AND h.employee_id = p_employee
      UNION ALL
      SELECT p.performed_at FROM public.health_exam_procedures p
        JOIN public.health_exams h ON h.id = p.health_exam_id AND h.org_id = p.org_id
       WHERE p.org_id = p_org AND h.employee_id = p_employee
      UNION ALL
      SELECT (n.recorded_at AT TIME ZONE 'America/Sao_Paulo')::date FROM public.health_exam_clinical_notes n
        JOIN public.health_exams h ON h.id = n.health_exam_id AND h.org_id = n.org_id
       WHERE n.org_id = p_org AND h.employee_id = p_employee
      UNION ALL
      SELECT greatest(a.starts_on, a.ends_on, a.returned_on) FROM public.employee_absences a
       WHERE a.org_id = p_org AND a.employee_id = p_employee
      UNION ALL
      SELECT s.signed_on FROM public.aso_signed_documents s
        JOIN public.health_exams h ON h.id = s.health_exam_id AND h.org_id = s.org_id
       WHERE s.org_id = p_org AND h.employee_id = p_employee
      UNION ALL
      SELECT (d.occurred_at AT TIME ZONE 'America/Sao_Paulo')::date FROM public.aso_deliveries d
       WHERE d.org_id = p_org AND d.employee_id = p_employee
      UNION ALL
      SELECT sp.performed_at FROM public.standalone_complementary_procedures sp
       WHERE sp.org_id = p_org AND sp.employee_id = p_employee
      UNION ALL
      SELECT (r.occurred_at AT TIME ZONE 'America/Sao_Paulo')::date FROM public.complementary_result_receipts r
       WHERE r.org_id = p_org AND r.employee_id = p_employee AND r.kind <> 'voided'
    ) x
  );
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_record_last_activity(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.health_record_last_activity(text, uuid) TO app_runtime;
