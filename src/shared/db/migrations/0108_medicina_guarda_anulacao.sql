CREATE TABLE "health_record_lifecycle_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"actor_user_id" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_health_record_lifecycle_entity_type" CHECK ("health_record_lifecycle_events"."entity_type" in ('health_exam','standalone_procedure')),
	CONSTRAINT "ck_health_record_lifecycle_action" CHECK ("health_record_lifecycle_events"."action" in ('annulled','reinstated')),
	CONSTRAINT "ck_health_record_lifecycle_reason" CHECK (char_length(btrim("health_record_lifecycle_events"."reason")) between 10 and 2000)
);
--> statement-breakpoint
ALTER TABLE "health_record_lifecycle_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "health_exams" ADD COLUMN "annulled_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "health_exams" ADD COLUMN "annulled_by" text;
--> statement-breakpoint
ALTER TABLE "health_exams" ADD COLUMN "annulment_reason" text;
--> statement-breakpoint
ALTER TABLE "health_record_lifecycle_events" ADD CONSTRAINT "health_record_lifecycle_events_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_health_record_lifecycle_events_entity" ON "health_record_lifecycle_events" USING btree ("org_id","entity_type","entity_id","occurred_at");
--> statement-breakpoint
CREATE INDEX "idx_health_exams_active" ON "health_exams" USING btree ("org_id","employee_id","performed_at") WHERE "health_exams"."annulled_at" is null;
--> statement-breakpoint
ALTER TABLE "health_exams" ADD CONSTRAINT "ck_health_exams_annulment" CHECK (("health_exams"."annulled_at" is null and "health_exams"."annulled_by" is null and "health_exams"."annulment_reason" is null) or ("health_exams"."annulled_at" is not null and "health_exams"."annulled_by" is not null and char_length(btrim("health_exams"."annulment_reason")) between 10 and 2000));
--> statement-breakpoint
CREATE POLICY "health_record_lifecycle_events_isolation" ON "health_record_lifecycle_events" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));
--> statement-breakpoint
CREATE POLICY "health_record_lifecycle_events_module_access" ON "health_record_lifecycle_events" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ("health_record_lifecycle_events"."company_id" is null or exists (select 1 from public.company_modules cm where cm.org_id = "health_record_lifecycle_events"."org_id" and cm.company_id = "health_record_lifecycle_events"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK ("health_record_lifecycle_events"."company_id" is null or exists (select 1 from public.company_modules cm where cm.org_id = "health_record_lifecycle_events"."org_id" and cm.company_id = "health_record_lifecycle_events"."company_id" and cm.module = 'medicine' and cm.enabled = true));
--> statement-breakpoint
CREATE POLICY "health_record_lifecycle_events_insert" ON "health_record_lifecycle_events" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("health_record_lifecycle_events"."actor_user_id" = current_setting('app.current_actor', true) and exists (select 1 from public.org_memberships om
        where om.org_id = "health_record_lifecycle_events"."org_id" and om.user_id = current_setting('app.current_actor', true)
          and (("health_record_lifecycle_events"."action" = 'annulled' and om.role in ('owner','collaborator','org:admin','org:member'))
            or ("health_record_lifecycle_events"."action" = 'reinstated' and om.role in ('owner','org:admin')))));
--> statement-breakpoint
-- Custom (NOB-110, F2a, NR-7 7.6.1 e 7.6.1.1): nenhum registro de saúde sai por cascata. As FKs
-- de exame, complementar, aptidões específicas, cadeia do ASO, afastamento e acidente para a empresa
-- e o funcionário (e do complementar e das aptidões para o exame) passam de CASCADE a RESTRICT.
-- Excluir empresa ou funcionário com histórico de saúde é recusado (23503 -> IN_USE no app). As FKs
-- org_id -> orgs continuam CASCADE: a trava do escritório é o gatilho orgs_health_records_guard
-- (abaixo). Cada FK é recriada NOT VALID e validada em seguida (trava curta; os dados atuais já
-- satisfazem a referência). Nada é apagado nem alterado.
ALTER TABLE "accidents" DROP CONSTRAINT "accidents_company_id_companies_id_fk";
--> statement-breakpoint
ALTER TABLE "aso_deliveries" DROP CONSTRAINT "fk_aso_deliveries_company";
--> statement-breakpoint
ALTER TABLE "aso_documents" DROP CONSTRAINT "aso_documents_company_id_org_id_companies_id_org_id_fk";
--> statement-breakpoint
ALTER TABLE "aso_examiner_conclusions" DROP CONSTRAINT "aso_examiner_conclusions_company_id_org_id_companies_id_org_id_fk";
--> statement-breakpoint
ALTER TABLE "aso_external_releases" DROP CONSTRAINT "fk_aso_external_releases_company";
--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" DROP CONSTRAINT "fk_aso_procedure_reuses_company";
--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" DROP CONSTRAINT "fk_aso_procedure_waivers_company";
--> statement-breakpoint
ALTER TABLE "aso_signed_documents" DROP CONSTRAINT "fk_aso_signed_company";
--> statement-breakpoint
ALTER TABLE "employee_absences" DROP CONSTRAINT "fk_employee_absences_company";
--> statement-breakpoint
ALTER TABLE "employee_absences" DROP CONSTRAINT "fk_employee_absences_employee";
--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitude_events" DROP CONSTRAINT "fk_health_exam_specific_aptitude_events_exam";
--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitudes" DROP CONSTRAINT "fk_health_exam_specific_aptitudes_exam";
--> statement-breakpoint
-- A FK antiga do complementar para o exame tem nome gerado com mais de 63 caracteres (o Postgres
-- trunca): localizada pelo catálogo (tabela, tabela alvo e colunas), nunca pelo nome literal.
DO $$
DECLARE fk text;
BEGIN
  FOR fk IN
    SELECT c.conname FROM pg_constraint c
     WHERE c.contype = 'f'
       AND c.conrelid = 'public.health_exam_procedures'::regclass
       AND c.confrelid = 'public.health_exams'::regclass
       AND c.conname <> 'fk_health_exam_procedures_exam'
       AND (SELECT array_agg(a.attname::text ORDER BY k.ord)
              FROM unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum)
           = ARRAY['health_exam_id','org_id','company_id']
  LOOP
    EXECUTE format('ALTER TABLE public.health_exam_procedures DROP CONSTRAINT %I', fk);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE "health_exams" DROP CONSTRAINT "health_exams_employee_id_employees_id_fk";
--> statement-breakpoint
ALTER TABLE "health_exams" DROP CONSTRAINT "health_exams_company_id_org_id_companies_id_org_id_fk";
--> statement-breakpoint
ALTER TABLE "accidents" ADD CONSTRAINT "fk_accidents_company" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "accidents" VALIDATE CONSTRAINT "fk_accidents_company";
--> statement-breakpoint
ALTER TABLE "aso_deliveries" ADD CONSTRAINT "fk_aso_deliveries_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "aso_deliveries" VALIDATE CONSTRAINT "fk_aso_deliveries_company";
--> statement-breakpoint
ALTER TABLE "aso_documents" ADD CONSTRAINT "fk_aso_documents_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "aso_documents" VALIDATE CONSTRAINT "fk_aso_documents_company";
--> statement-breakpoint
ALTER TABLE "aso_examiner_conclusions" ADD CONSTRAINT "fk_aso_examiner_conclusions_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "aso_examiner_conclusions" VALIDATE CONSTRAINT "fk_aso_examiner_conclusions_company";
--> statement-breakpoint
ALTER TABLE "aso_external_releases" ADD CONSTRAINT "fk_aso_external_releases_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "aso_external_releases" VALIDATE CONSTRAINT "fk_aso_external_releases_company";
--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" ADD CONSTRAINT "fk_aso_procedure_reuses_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" VALIDATE CONSTRAINT "fk_aso_procedure_reuses_company";
--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" ADD CONSTRAINT "fk_aso_procedure_waivers_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" VALIDATE CONSTRAINT "fk_aso_procedure_waivers_company";
--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD CONSTRAINT "fk_aso_signed_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "aso_signed_documents" VALIDATE CONSTRAINT "fk_aso_signed_company";
--> statement-breakpoint
ALTER TABLE "employee_absences" ADD CONSTRAINT "fk_employee_absences_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "employee_absences" VALIDATE CONSTRAINT "fk_employee_absences_company";
--> statement-breakpoint
ALTER TABLE "employee_absences" ADD CONSTRAINT "fk_employee_absences_employee" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "employee_absences" VALIDATE CONSTRAINT "fk_employee_absences_employee";
--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitude_events" ADD CONSTRAINT "fk_health_exam_specific_aptitude_events_exam" FOREIGN KEY ("health_exam_id","org_id","company_id") REFERENCES "public"."health_exams"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitude_events" VALIDATE CONSTRAINT "fk_health_exam_specific_aptitude_events_exam";
--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitudes" ADD CONSTRAINT "fk_health_exam_specific_aptitudes_exam" FOREIGN KEY ("health_exam_id","org_id","company_id") REFERENCES "public"."health_exams"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "health_exam_specific_aptitudes" VALIDATE CONSTRAINT "fk_health_exam_specific_aptitudes_exam";
--> statement-breakpoint
ALTER TABLE "health_exam_procedures" ADD CONSTRAINT "fk_health_exam_procedures_exam" FOREIGN KEY ("health_exam_id","org_id","company_id") REFERENCES "public"."health_exams"("id","org_id","company_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "health_exam_procedures" VALIDATE CONSTRAINT "fk_health_exam_procedures_exam";
--> statement-breakpoint
ALTER TABLE "health_exams" ADD CONSTRAINT "fk_health_exams_employee" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "health_exams" VALIDATE CONSTRAINT "fk_health_exams_employee";
--> statement-breakpoint
ALTER TABLE "health_exams" ADD CONSTRAINT "fk_health_exams_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "health_exams" VALIDATE CONSTRAINT "fk_health_exams_company";
--> statement-breakpoint
-- Custom (NOB-110, F2a, B): o exame não é apagado pelo app. A correção é a anulação auditada
-- (health_record_lifecycle_events). O gatilho health_exams_delete_guard (0106) fica, redundante.
REVOKE DELETE ON public.health_exams FROM app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, F2a, C, D2.7): complementar com resultado registrado é prontuário (NR-7 7.6.1)
-- e não é excluído, por nenhum papel (sem o desvio de current_user do gatilho da 0101). Só o
-- registro com resultado pendente e sem interpretação continua removível (digitado por engano).
-- 23503 com a constraint health_exam_procedures_in_use: o app já traduz para IN_USE.
CREATE OR REPLACE FUNCTION public.health_exam_procedures_result_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.result_status = 'available' OR OLD.result_interpretation IS NOT NULL THEN
    RAISE EXCEPTION 'Complementar com resultado registrado é prontuário (NR-7 7.6.1): não é excluído. Para corrigir, anule o registro do exame.'
      USING ERRCODE = '23503', CONSTRAINT = 'health_exam_procedures_in_use';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exam_procedures_result_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER health_exam_procedures_result_guard BEFORE DELETE ON public.health_exam_procedures
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_procedures_result_guard();
--> statement-breakpoint
-- Custom (NOB-110, F2a, D): anulação e reativação do exame só pelo evento de ciclo de vida. O
-- gatilho confere o estado e aplica annulled_* no exame, sob a trava da linha do exame (FOR UPDATE,
-- o mesmo protocolo da F1). SECURITY DEFINER porque as conferências leem tabelas que a RLS esconde
-- de quem anula (ASO, entrega, liberação, eSocial, afastamento); só responde pelo tenant da sessão
-- (NEW.org_id = app.current_org, senão 42501) e só lê linhas desse org_id.
-- Recusa a anulação (D2.6, padrão conservador): ASO assinado, entrega, liberação clínica do ASO
-- externo, S-2220 fora de rascunho, retorno de afastamento vinculado e complementar aproveitado
-- (aceite vigente) em outro exame. O ASO tem fluxo próprio de substituição.
CREATE OR REPLACE FUNCTION public.health_record_lifecycle_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_company uuid;
  v_annulled timestamptz;
BEGIN
  IF NEW.org_id IS DISTINCT FROM current_setting('app.current_org', true) THEN
    RAISE EXCEPTION 'Evento de ciclo de vida fora do escritório da sessão.' USING ERRCODE = '42501';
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
CREATE TRIGGER health_record_lifecycle_apply AFTER INSERT ON public.health_record_lifecycle_events
  FOR EACH ROW EXECUTE FUNCTION public.health_record_lifecycle_apply();
--> statement-breakpoint
-- Custom (NOB-110, F2a, D): as colunas annulled_* só mudam pelo gatilho do evento (profundidade
-- >= 2), e exame anulado não é editado por ninguém (reativar antes). updated_at fica fora da
-- comparação (o gatilho set_updated_at e o app o tocam).
CREATE OR REPLACE FUNCTION public.health_exams_annulment_freeze() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.annulled_at, NEW.annulled_by, NEW.annulment_reason)
     IS DISTINCT FROM (OLD.annulled_at, OLD.annulled_by, OLD.annulment_reason) THEN
    IF pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION 'A anulação do exame só é registrada pelo evento de ciclo de vida, com motivo e autoria.'
        USING ERRCODE = '23514', CONSTRAINT = 'health_exam_annulment_via_event';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.annulled_at IS NOT NULL
     AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RAISE EXCEPTION 'Exame com registro anulado não é editado. Só o administrador reativa o registro.'
      USING ERRCODE = '23514', CONSTRAINT = 'health_exam_annulled';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exams_annulment_freeze() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER health_exams_annulment_freeze BEFORE UPDATE ON public.health_exams
  FOR EACH ROW EXECUTE FUNCTION public.health_exams_annulment_freeze();
--> statement-breakpoint
-- Custom (NOB-110, F2a, D): exame anulado não recebe prévia, ASO, confirmação do examinador,
-- complementar, aptidão específica, dispensa nem aproveitamento (destino; no aproveitamento, também a
-- origem). Revogação de dispensa ou de aproveitamento continua permitida. Nota clínica e comunicação
-- de restrição continuam permitidas (o médico registra o porquê). SECURITY DEFINER: a RLS de módulo
-- não esconde o exame do gatilho; quando a sessão tem tenant e a linha é de outro, o gatilho não
-- responde (a RLS da tabela recusa), então não serve de oráculo entre escritórios.
CREATE OR REPLACE FUNCTION public.health_exam_not_annulled_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_tenant text := nullif(current_setting('app.current_org', true), '');
BEGIN
  IF v_tenant IS NOT NULL AND NEW.org_id IS DISTINCT FROM v_tenant THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME IN ('aso_procedure_waivers', 'aso_procedure_reuses')
     AND (to_jsonb(NEW) ->> 'revokes_id') IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.health_exams h
              WHERE h.id = NEW.health_exam_id AND h.org_id = NEW.org_id
                AND h.annulled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'O registro do exame foi anulado: nada do ASO é gravado nele.'
      USING ERRCODE = '23514', CONSTRAINT = 'health_exam_annulled';
  END IF;
  IF TG_TABLE_NAME = 'aso_procedure_reuses'
     AND EXISTS (SELECT 1 FROM public.health_exam_procedures p
                   JOIN public.health_exams h ON h.id = p.health_exam_id AND h.org_id = p.org_id
                  WHERE p.id = (to_jsonb(NEW) ->> 'source_procedure_id')::uuid
                    AND p.org_id = NEW.org_id AND h.annulled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'O complementar de origem pertence a um exame com registro anulado: não é aproveitado.'
      USING ERRCODE = '23514', CONSTRAINT = 'health_exam_annulled';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exam_not_annulled_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER health_exam_not_annulled_guard BEFORE INSERT ON public.aso_documents
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_not_annulled_guard();
--> statement-breakpoint
CREATE TRIGGER health_exam_not_annulled_guard BEFORE INSERT ON public.aso_signed_documents
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_not_annulled_guard();
--> statement-breakpoint
CREATE TRIGGER health_exam_not_annulled_guard BEFORE INSERT ON public.aso_examiner_conclusions
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_not_annulled_guard();
--> statement-breakpoint
CREATE TRIGGER health_exam_not_annulled_guard BEFORE INSERT ON public.health_exam_procedures
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_not_annulled_guard();
--> statement-breakpoint
CREATE TRIGGER health_exam_not_annulled_guard BEFORE INSERT ON public.health_exam_specific_aptitudes
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_not_annulled_guard();
--> statement-breakpoint
CREATE TRIGGER health_exam_not_annulled_guard BEFORE INSERT ON public.aso_procedure_waivers
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_not_annulled_guard();
--> statement-breakpoint
CREATE TRIGGER health_exam_not_annulled_guard BEFORE INSERT ON public.aso_procedure_reuses
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_not_annulled_guard();
--> statement-breakpoint
-- Custom (NOB-110, F2a, E, D2.9): o escritório com registro de saúde sob guarda (NR-7 7.6.1.1) não é
-- apagado: nem pelo webhook organization.deleted do Clerk, nem por manutenção. As FKs org_id ->
-- orgs seguem CASCADE; a trava fica aqui, para qualquer papel. Só lê linhas do próprio escritório
-- apagado (OLD.id); função de gatilho, não chamável direto. A dica (HINT) leva o marcador porque o
-- PostgREST (cliente do webhook) devolve code/message/details/hint, sem o nome da constraint.
-- TRUNCATE (helper dos testes) não dispara gatilho de DELETE.
CREATE OR REPLACE FUNCTION public.orgs_health_records_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.health_exams WHERE org_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.employee_absences WHERE org_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.employee_chronic_conditions WHERE org_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.fatigue_checkins WHERE org_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.accidents WHERE org_id = OLD.id) THEN
    RAISE EXCEPTION 'O escritório tem registros de saúde sob guarda (NR-7 7.6.1.1): não é excluído.'
      USING ERRCODE = '23503', CONSTRAINT = 'orgs_health_records_retained',
            HINT = 'orgs_health_records_retained';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.orgs_health_records_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER orgs_health_records_guard BEFORE DELETE ON public.orgs
  FOR EACH ROW EXECUTE FUNCTION public.orgs_health_records_guard();
--> statement-breakpoint
-- Custom (NOB-110, F2a, G): eventos só por inclusão; nada de UPDATE ou DELETE para o app.
REVOKE ALL ON public.health_record_lifecycle_events FROM app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.health_record_lifecycle_events TO app_runtime;
