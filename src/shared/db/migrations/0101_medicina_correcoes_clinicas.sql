CREATE TABLE "aso_procedure_reuses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"health_exam_id" uuid NOT NULL,
	"action" text NOT NULL,
	"source_procedure_id" uuid NOT NULL,
	"procedure_code" text NOT NULL,
	"other_description" text,
	"justification" text NOT NULL,
	"revokes_id" uuid,
	"author_medico_id" uuid NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_aso_procedure_reuses_action" CHECK ("aso_procedure_reuses"."action" in ('accepted','revoked')),
	CONSTRAINT "ck_aso_procedure_reuses_revokes" CHECK (("aso_procedure_reuses"."action" = 'accepted') = ("aso_procedure_reuses"."revokes_id" is null) and ("aso_procedure_reuses"."revokes_id" is null or "aso_procedure_reuses"."revokes_id" <> "aso_procedure_reuses"."id")),
	CONSTRAINT "ck_aso_procedure_reuses_code" CHECK ("aso_procedure_reuses"."procedure_code" ~ '^[0-9]{4}$'),
	CONSTRAINT "ck_aso_procedure_reuses_other" CHECK (("aso_procedure_reuses"."procedure_code" = '9999') = ("aso_procedure_reuses"."other_description" is not null)),
	CONSTRAINT "ck_aso_procedure_reuses_justification" CHECK (char_length(btrim("aso_procedure_reuses"."justification")) >= 15)
);
--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "aso_external_releases" ADD COLUMN "kind" text DEFAULT 'coordinator_release' NOT NULL;--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" ADD COLUMN "normative_ref" text;--> statement-breakpoint
ALTER TABLE "health_exam_procedures" ADD COLUMN "result_interpretation" text;--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" ADD CONSTRAINT "aso_procedure_reuses_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" ADD CONSTRAINT "fk_aso_procedure_reuses_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" ADD CONSTRAINT "fk_aso_procedure_reuses_exam" FOREIGN KEY ("health_exam_id","org_id","company_id") REFERENCES "public"."health_exams"("id","org_id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aso_procedure_reuses_id_scope" ON "aso_procedure_reuses" USING btree ("id","org_id","health_exam_id");--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" ADD CONSTRAINT "fk_aso_procedure_reuses_revokes" FOREIGN KEY ("revokes_id","org_id","health_exam_id") REFERENCES "public"."aso_procedure_reuses"("id","org_id","health_exam_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aso_procedure_reuses_revokes" ON "aso_procedure_reuses" USING btree ("revokes_id");--> statement-breakpoint
CREATE INDEX "idx_aso_procedure_reuses_exam" ON "aso_procedure_reuses" USING btree ("org_id","health_exam_id","recorded_at");--> statement-breakpoint
ALTER TABLE "aso_external_releases" ADD CONSTRAINT "ck_aso_external_releases_kind" CHECK ("aso_external_releases"."kind" in ('coordinator_release','examiner_attestation'));--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" ADD CONSTRAINT "ck_aso_procedure_waivers_normative_ref" CHECK ("aso_procedure_waivers"."normative_ref" is null or ("aso_procedure_waivers"."action" = 'waived' and "aso_procedure_waivers"."reason_category" = 'normative_exception' and "aso_procedure_waivers"."normative_ref" ~ '^nr7_[a-z0-9_]+$'));--> statement-breakpoint
ALTER TABLE "health_exam_procedures" ADD CONSTRAINT "ck_health_exam_procedures_result_interpretation" CHECK ("health_exam_procedures"."result_interpretation" is null or ("health_exam_procedures"."result_interpretation" in ('normal','altered') and "health_exam_procedures"."result_status" = 'available'));--> statement-breakpoint
-- Custom (NOB-163, P4 revisado na 0101; criada antes das policies que a usam): o exame tem
-- complementar a revisar pelo coordenador do PCMSO — resultado disponível com interpretação
-- ALTERADA ou NÃO INFORMADA, no próprio exame ou no complementar aproveitado com aceite vigente.
-- Conservador: só "normal" (registrado por médico, gatilho abaixo) dispensa a revisão. Mesma regra
-- de `alteredComplementary` em src/shared/domains/medicine/aso.ts. SECURITY INVOKER: lê com a RLS
-- de quem consulta (mesmo tenant).
CREATE OR REPLACE FUNCTION public.aso_exam_needs_clinical_review(p_org text, p_exam uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.health_exam_procedures p
     WHERE p.org_id = p_org AND p.health_exam_id = p_exam
       AND p.result_status = 'available' AND p.result_interpretation IS DISTINCT FROM 'normal'
  ) OR EXISTS (
    SELECT 1 FROM public.aso_procedure_reuses r
      JOIN public.health_exam_procedures p ON p.id = r.source_procedure_id AND p.org_id = r.org_id
     WHERE r.org_id = p_org AND r.health_exam_id = p_exam AND r.action = 'accepted'
       AND NOT EXISTS (SELECT 1 FROM public.aso_procedure_reuses v
                        WHERE v.org_id = r.org_id AND v.revokes_id = r.id)
       AND p.result_status = 'available' AND p.result_interpretation IS DISTINCT FROM 'normal'
  )
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_exam_needs_clinical_review(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_exam_needs_clinical_review(text, uuid) TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-110/NOB-163, revisão 0101; criada antes da policy de entrega que a usa): o exame tem
-- complementar com resultado PENDENTE — no próprio exame (previsto ou não) ou no complementar
-- aproveitado com aceite vigente. Resultado pendente nunca sustenta um ASO externo efetivo (nem com
-- liberação): o gatilho de registro recusa e a policy de entrega barra. Mesma regra de
-- `pendingComplementaryForExternalAso` em src/shared/domains/medicine/aso.ts (o app acrescenta o
-- previsto não registrado, que depende do plano aprovado; a exclusão do complementar depois do ASO
-- assinado é barrada pelo gatilho health_exam_procedures_delete_guard).
CREATE OR REPLACE FUNCTION public.aso_exam_has_pending_result(p_org text, p_exam uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.health_exam_procedures p
     WHERE p.org_id = p_org AND p.health_exam_id = p_exam AND p.result_status = 'pending'
  ) OR EXISTS (
    SELECT 1 FROM public.aso_procedure_reuses r
      JOIN public.health_exam_procedures p ON p.id = r.source_procedure_id AND p.org_id = r.org_id
     WHERE r.org_id = p_org AND r.health_exam_id = p_exam AND r.action = 'accepted'
       AND NOT EXISTS (SELECT 1 FROM public.aso_procedure_reuses v
                        WHERE v.org_id = r.org_id AND v.revokes_id = r.id)
       AND p.result_status = 'pending'
  )
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_exam_has_pending_result(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_exam_has_pending_result(text, uuid) TO app_runtime;
--> statement-breakpoint
CREATE POLICY "aso_procedure_reuses_isolation" ON "aso_procedure_reuses" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "aso_procedure_reuses_module_access" ON "aso_procedure_reuses" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "aso_procedure_reuses"."org_id" and cm.company_id = "aso_procedure_reuses"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "aso_procedure_reuses"."org_id" and cm.company_id = "aso_procedure_reuses"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "aso_procedure_reuses_insert" ON "aso_procedure_reuses" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("aso_procedure_reuses"."recorded_by" = current_setting('app.current_actor', true)
        and exists (select 1 from public.medicos m where m.id = "aso_procedure_reuses"."author_medico_id" and m.org_id = "aso_procedure_reuses"."org_id" and m.profession = 'physician')
        and "aso_procedure_reuses"."author_medico_id" in (select public.actor_clinical_medico_ids("aso_procedure_reuses"."org_id"))
        and exists (select 1 from public.health_exams h where h.id = "aso_procedure_reuses"."health_exam_id" and h.org_id = "aso_procedure_reuses"."org_id" and h.company_id = "aso_procedure_reuses"."company_id"
          and exists (select 1 from public.pcmso_coordinator_assignments a
            where a.org_id = h.org_id and a.company_id = h.company_id and a.medico_id = "aso_procedure_reuses"."author_medico_id"
              and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)))
          and ("aso_procedure_reuses"."action" = 'revoked' or (h.exam_type = 'admissional' and exists (select 1 from public.health_exam_procedures p
            join public.health_exams src on src.id = p.health_exam_id and src.org_id = p.org_id
            where p.id = "aso_procedure_reuses"."source_procedure_id" and p.org_id = "aso_procedure_reuses"."org_id" and p.company_id = "aso_procedure_reuses"."company_id"
              and src.employee_id = h.employee_id and p.health_exam_id <> h.id
              and p.procedure_code = "aso_procedure_reuses"."procedure_code" and p.other_description is not distinct from "aso_procedure_reuses"."other_description"
              and p.result_status = 'available'
              and p.performed_at <= h.performed_at and p.performed_at >= h.performed_at - 90)))));--> statement-breakpoint
ALTER POLICY "aso_deliveries_insert" ON "aso_deliveries" TO app_runtime WITH CHECK ("aso_deliveries"."recorded_by" = current_setting('app.current_actor', true)
        and exists (select 1 from public.org_memberships om where om.org_id = "aso_deliveries"."org_id"
          and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member'))
        and exists (select 1 from public.health_exams h where h.id = "aso_deliveries"."health_exam_id" and h.org_id = "aso_deliveries"."org_id"
          and h.company_id = "aso_deliveries"."company_id" and h.employee_id = "aso_deliveries"."employee_id")
        and exists (select 1 from public.aso_signed_documents s where s.id = "aso_deliveries"."signed_document_id" and s.org_id = "aso_deliveries"."org_id"
          and s.health_exam_id = "aso_deliveries"."health_exam_id" and s.file_sha256 = "aso_deliveries"."document_sha256")
        and ("aso_deliveries"."kind" = 'voided' or not exists (select 1 from public.aso_signed_documents r
          where r.org_id = "aso_deliveries"."org_id" and r.replaces_id = "aso_deliveries"."signed_document_id"))
        and ("aso_deliveries"."kind" not in ('made_available','physical_copy_requested') or exists (select 1 from public.aso_signed_documents e
          where e.id = "aso_deliveries"."signed_document_id" and e.org_id = "aso_deliveries"."org_id"
            and (exists (select 1 from public.aso_external_releases rl
              where rl.org_id = e.org_id and rl.signed_aso_id = e.id and rl.action = 'released'
                and not exists (select 1 from public.aso_external_releases rv
                  where rv.org_id = rl.org_id and rv.revokes_id = rl.id))
              or (not e.clinical_release_required
                and (e.origin <> 'external_clinic' or e.doc_worker_name is null
                  or not public.aso_exam_needs_clinical_review(e.org_id, e.health_exam_id))))
            and (e.origin <> 'external_clinic' or e.doc_worker_name is null
              or not public.aso_exam_has_pending_result(e.org_id, e.health_exam_id)))));--> statement-breakpoint
ALTER POLICY "aso_external_releases_insert" ON "aso_external_releases" TO app_runtime WITH CHECK ("aso_external_releases"."recorded_by" = current_setting('app.current_actor', true)
        and exists (select 1 from public.medicos m where m.id = "aso_external_releases"."released_by_medico_id" and m.org_id = "aso_external_releases"."org_id" and m.profession = 'physician')
        and "aso_external_releases"."released_by_medico_id" in (select public.actor_clinical_medico_ids("aso_external_releases"."org_id"))
        and exists (select 1 from public.pcmso_coordinator_assignments a
          where a.org_id = "aso_external_releases"."org_id" and a.company_id = "aso_external_releases"."company_id" and a.medico_id = "aso_external_releases"."released_by_medico_id"
            and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)))
        and exists (select 1 from public.aso_signed_documents s
          where s.id = "aso_external_releases"."signed_aso_id" and s.org_id = "aso_external_releases"."org_id" and s.health_exam_id = "aso_external_releases"."health_exam_id"
            and s.company_id = "aso_external_releases"."company_id" and s.origin = 'external_clinic' and s.doc_worker_name is not null
            and ("aso_external_releases"."action" = 'revoked' or s.clinical_release_required
              or public.aso_exam_needs_clinical_review(s.org_id, s.health_exam_id)))
        and ("aso_external_releases"."action" = 'revoked' or not exists (select 1 from public.aso_signed_documents r
          where r.org_id = "aso_external_releases"."org_id" and r.replaces_id = "aso_external_releases"."signed_aso_id"))
        and ("aso_external_releases"."action" = 'revoked'
          or ("aso_external_releases"."kind" = 'coordinator_release'
            and not exists (select 1 from public.health_exams h
              where h.id = "aso_external_releases"."health_exam_id" and h.org_id = "aso_external_releases"."org_id" and h.doctor_id = "aso_external_releases"."released_by_medico_id")
            and not exists (select 1 from public.aso_signed_documents sd
              join public.medicos cm on cm.id = "aso_external_releases"."released_by_medico_id" and cm.org_id = sd.org_id
              where sd.id = "aso_external_releases"."signed_aso_id" and sd.org_id = "aso_external_releases"."org_id"
                and regexp_replace(cm.crm, '[-./[:space:]]', '', 'g') = regexp_replace(sd.signer_registration, '[-./[:space:]]', '', 'g')
                and upper(btrim(cm.registration_uf)) = upper(btrim(sd.signer_uf))))
          or ("aso_external_releases"."kind" = 'examiner_attestation'
            and exists (select 1 from public.aso_signed_documents sd
              join public.medicos cm on cm.id = "aso_external_releases"."released_by_medico_id" and cm.org_id = sd.org_id
              where sd.id = "aso_external_releases"."signed_aso_id" and sd.org_id = "aso_external_releases"."org_id"
                and regexp_replace(cm.crm, '[-./[:space:]]', '', 'g') <> ''
                and regexp_replace(cm.crm, '[-./[:space:]]', '', 'g') = regexp_replace(sd.signer_registration, '[-./[:space:]]', '', 'g')
                and upper(btrim(cm.registration_uf)) = upper(btrim(sd.signer_uf))))));--> statement-breakpoint
ALTER POLICY "aso_procedure_waivers_insert" ON "aso_procedure_waivers" TO app_runtime WITH CHECK ("aso_procedure_waivers"."recorded_by" = current_setting('app.current_actor', true)
        and exists (select 1 from public.medicos m where m.id = "aso_procedure_waivers"."author_medico_id" and m.org_id = "aso_procedure_waivers"."org_id" and m.profession = 'physician')
        and "aso_procedure_waivers"."author_medico_id" in (select public.actor_clinical_medico_ids("aso_procedure_waivers"."org_id"))
        and ("aso_procedure_waivers"."action" = 'revoked' or "aso_procedure_waivers"."author_basis" = 'coordinator')
        and exists (select 1 from public.health_exams h where h.id = "aso_procedure_waivers"."health_exam_id" and h.org_id = "aso_procedure_waivers"."org_id" and h.company_id = "aso_procedure_waivers"."company_id"
          and (("aso_procedure_waivers"."author_basis" = 'examiner' and h.doctor_id = "aso_procedure_waivers"."author_medico_id")
            or ("aso_procedure_waivers"."author_basis" = 'coordinator' and exists (select 1 from public.pcmso_coordinator_assignments a
              where a.org_id = h.org_id and a.company_id = h.company_id and a.medico_id = "aso_procedure_waivers"."author_medico_id"
                and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)))))));
-- Custom (NOB-110): o índice único uq_aso_procedure_reuses_id_scope foi movido para antes da FK
-- composta da revogação, que depende dele; as funções aso_exam_needs_clinical_review e
-- aso_exam_has_pending_result foram criadas antes das policies que as usam.
-- Custom (NOB-110/NOB-163): a interpretação do resultado (normal/alterado) é editável como a
-- situação do resultado (o restante do complementar registrado continua sem UPDATE), mas só por
-- ator clínico (gatilho abaixo).
GRANT UPDATE (result_interpretation) ON public.health_exam_procedures TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-163, revisão 0101): a interpretação do resultado é dado clínico. Só a conta vinculada
-- (identidade verificada, actor_clinical_medico_ids) de um MÉDICO que é o examinador do exame
-- (doctor_id) ou o coordenador do PCMSO em vigor na empresa do exame a registra ou altera. Owner,
-- equipe e psicólogo são recusados (42501). Exceção: limpar a interpretação ao marcar o resultado
-- como pendente (o CHECK exige interpretação nula com resultado pendente) — o resultado pendente
-- volta a bloquear e, disponível de novo sem interpretação, exige revisão do coordenador. Vale para
-- o app_runtime (o papel da aplicação, como a RLS); o owner (migrations e manutenção) não passa
-- por aqui.
CREATE OR REPLACE FUNCTION public.health_exam_procedures_interpretation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  ex record;
BEGIN
  IF current_user <> 'app_runtime' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.result_interpretation IS NULL THEN
      RETURN NEW;
    END IF;
  ELSIF NEW.result_interpretation IS NOT DISTINCT FROM OLD.result_interpretation
     OR (NEW.result_interpretation IS NULL AND NEW.result_status = 'pending') THEN
    RETURN NEW;
  END IF;
  SELECT h.doctor_id, h.company_id INTO ex
    FROM public.health_exams h
   WHERE h.id = NEW.health_exam_id AND h.org_id = NEW.org_id;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.actor_clinical_medico_ids(NEW.org_id) AS actor(medico_id)
      JOIN public.medicos m ON m.id = actor.medico_id AND m.org_id = NEW.org_id
     WHERE m.profession = 'physician'
       AND (actor.medico_id = ex.doctor_id
         OR EXISTS (SELECT 1 FROM public.pcmso_coordinator_assignments a
                     WHERE a.org_id = NEW.org_id AND a.company_id = ex.company_id
                       AND a.medico_id = actor.medico_id
                       AND a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
                       AND (a.ends_on IS NULL OR a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
                       AND NOT EXISTS (SELECT 1 FROM public.pcmso_coordinator_assignments concurrent
                                        WHERE concurrent.org_id = a.org_id AND concurrent.company_id = a.company_id
                                          AND concurrent.id <> a.id
                                          AND concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
                                          AND (concurrent.ends_on IS NULL OR concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))))
  ) THEN
    RAISE EXCEPTION 'Só o médico examinador do exame ou o médico responsável pelo PCMSO em vigor, pela conta vinculada e com identidade verificada, registra a interpretação do resultado.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exam_procedures_interpretation_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER health_exam_procedures_interpretation_guard BEFORE INSERT OR UPDATE ON public.health_exam_procedures
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_procedures_interpretation_guard();
--> statement-breakpoint
-- Custom (NOB-110, revisão clínica 2026): dispensa NOVA só por exceção da NR-7 da lista fechada
-- (NORMATIVE_EXCEPTIONS em src/shared/domains/medicine/aso.ts), registrada pelo coordenador do
-- PCMSO, compatível com o tipo de exame e o procedimento, e nunca com resultado pendente do mesmo
-- procedimento no exame (resultado pendente sempre bloqueia). Hoje a lista tem só o Anexo II
-- 4.1.1 (audiometria 0281 no demissional), com a janela conferida aqui também: audiometria anterior
-- do mesmo trabalhador, na mesma empresa, com resultado disponível, feita até 120 dias antes do
-- desligamento (ou da data do exame, sem desligamento anterior a ela). NR-7 7.5.15 (Quadro 1) fica
-- de fora até existir um mapeamento curado Quadro 1 → Tabela 27. Dispensas antigas (sem
-- referência) ficam no histórico e não são lidas nem alteradas aqui; o app as trata como sem efeito.
CREATE OR REPLACE FUNCTION public.aso_procedure_waivers_normative_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  ex record;
  ref_date date;
BEGIN
  IF NEW.action <> 'waived' THEN
    RETURN NEW;
  END IF;
  IF NEW.reason_category IS DISTINCT FROM 'normative_exception' OR NEW.normative_ref IS NULL
     OR NEW.author_basis IS DISTINCT FROM 'coordinator' THEN
    RAISE EXCEPTION 'Dispensa só por exceção prevista na NR-7, com a referência da lista fechada, registrada pelo médico responsável pelo PCMSO.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_procedure_waivers_normative';
  END IF;
  SELECT h.exam_type::text AS exam_type, h.performed_at, h.company_id, h.employee_id,
         e.dismissal_date
    INTO ex
    FROM public.health_exams h
    JOIN public.employees e ON e.id = h.employee_id AND e.org_id = h.org_id
   WHERE h.id = NEW.health_exam_id AND h.org_id = NEW.org_id;
  IF NOT FOUND OR NOT (
       NEW.normative_ref = 'nr7_anexo2_4_1_1_audiometria'
       AND ex.exam_type = 'dismissal' AND NEW.procedure_code = '0281'
  ) THEN
    RAISE EXCEPTION 'A exceção da NR-7 citada não se aplica a este tipo de exame ou procedimento.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_procedure_waivers_normative';
  END IF;
  ref_date := CASE WHEN ex.dismissal_date IS NOT NULL AND ex.dismissal_date < ex.performed_at
                   THEN ex.dismissal_date ELSE ex.performed_at END;
  IF NOT EXISTS (
    SELECT 1 FROM public.health_exam_procedures p
      JOIN public.health_exams src ON src.id = p.health_exam_id AND src.org_id = p.org_id
     WHERE p.org_id = NEW.org_id AND p.company_id = ex.company_id
       AND src.employee_id = ex.employee_id AND p.health_exam_id <> NEW.health_exam_id
       AND p.procedure_code = '0281' AND p.result_status = 'available'
       AND p.performed_at >= ref_date - 120 AND p.performed_at <= ex.performed_at
  ) THEN
    RAISE EXCEPTION 'NR-7 Anexo II, 4.1.1: não há audiometria com resultado disponível deste trabalhador nesta empresa feita até 120 dias antes do desligamento.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_procedure_waivers_normative';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.health_exam_procedures p
     WHERE p.org_id = NEW.org_id AND p.health_exam_id = NEW.health_exam_id
       AND p.procedure_code = NEW.procedure_code
       AND lower(btrim(coalesce(p.other_description, ''))) = lower(btrim(coalesce(NEW.other_description, '')))
       AND p.result_status = 'pending'
  ) THEN
    RAISE EXCEPTION 'O procedimento tem resultado pendente neste exame: resultado pendente não é dispensado.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_procedure_waivers_normative';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_procedure_waivers_normative_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER aso_procedure_waivers_normative_guard BEFORE INSERT ON public.aso_procedure_waivers
  FOR EACH ROW EXECUTE FUNCTION public.aso_procedure_waivers_normative_guard();
--> statement-breakpoint

-- Custom (NOB-110, NR-7 7.5.17): a revogação aponta um aceite do mesmo exame, procedimento e
-- complementar de origem; há no máximo um aceite vigente por procedimento no exame. Fica em
-- gatilho porque a policy de INSERT não pode consultar a própria tabela (recursão de RLS). Trava
-- por exame para serializar inclusões concorrentes.
CREATE OR REPLACE FUNCTION public.aso_procedure_reuses_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended('aso-procedure-reuse:' || NEW.org_id || ':' || NEW.health_exam_id::text, 0));
  IF NEW.action = 'revoked' AND NOT EXISTS (
    SELECT 1 FROM public.aso_procedure_reuses r
     WHERE r.id = NEW.revokes_id AND r.org_id = NEW.org_id AND r.health_exam_id = NEW.health_exam_id
       AND r.action = 'accepted' AND r.source_procedure_id = NEW.source_procedure_id
       AND r.procedure_code = NEW.procedure_code
       AND r.other_description IS NOT DISTINCT FROM NEW.other_description
  ) THEN
    RAISE EXCEPTION 'A revogação precisa apontar um aceite de aproveitamento do mesmo procedimento no mesmo exame.'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.action = 'accepted' AND EXISTS (
    SELECT 1 FROM public.aso_procedure_reuses r
     WHERE r.org_id = NEW.org_id AND r.health_exam_id = NEW.health_exam_id AND r.action = 'accepted'
       AND r.procedure_code = NEW.procedure_code
       AND r.other_description IS NOT DISTINCT FROM NEW.other_description
       AND NOT EXISTS (SELECT 1 FROM public.aso_procedure_reuses v
                        WHERE v.org_id = r.org_id AND v.revokes_id = r.id)
  ) THEN
    RAISE EXCEPTION 'Já há aproveitamento vigente deste procedimento neste exame.'
      USING ERRCODE = '23505', CONSTRAINT = 'aso_procedure_reuses_active_unique';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_procedure_reuses_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER aso_procedure_reuses_guard BEFORE INSERT ON public.aso_procedure_reuses
  FOR EACH ROW EXECUTE FUNCTION public.aso_procedure_reuses_guard();
--> statement-breakpoint
-- Custom (NOB-110): aceites de aproveitamento são só inclusão (sem UPDATE/DELETE para o app_runtime).
GRANT SELECT, INSERT ON public.aso_procedure_reuses TO app_runtime;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.aso_procedure_reuses FROM app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, revisão 0101): complementar registrado não é excluído (a) quando o exame já tem
-- ASO assinado (qualquer versão: o histórico do ASO é preservado; a correção é pela situação do
-- resultado ou pela substituição do ASO) nem (b) quando é fonte de aproveitamento com aceite
-- vigente em outro exame. Fecha o desvio "excluir o alterado/sem interpretação depois do ASO
-- externo". Vale para o app_runtime (o papel da aplicação); o owner (migrations e manutenção) não
-- passa por aqui. 23503 com a constraint health_exam_procedures_in_use: o app mapeia para IN_USE.
CREATE OR REPLACE FUNCTION public.health_exam_procedures_delete_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user <> 'app_runtime' THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT 1 FROM public.aso_signed_documents s
              WHERE s.org_id = OLD.org_id AND s.health_exam_id = OLD.health_exam_id) THEN
    RAISE EXCEPTION 'O exame já tem ASO assinado: o complementar registrado não é excluído (o histórico do ASO é preservado). Corrija pela situação do resultado ou pela substituição do ASO.'
      USING ERRCODE = '23503', CONSTRAINT = 'health_exam_procedures_in_use';
  END IF;
  IF EXISTS (SELECT 1 FROM public.aso_procedure_reuses r
              WHERE r.org_id = OLD.org_id AND r.source_procedure_id = OLD.id AND r.action = 'accepted'
                AND NOT EXISTS (SELECT 1 FROM public.aso_procedure_reuses v
                                 WHERE v.org_id = r.org_id AND v.revokes_id = r.id)) THEN
    RAISE EXCEPTION 'Este complementar está aproveitado (aceite vigente) em outro exame: não é excluído enquanto o aceite valer. Peça ao médico responsável pelo PCMSO a revogação do aproveitamento.'
      USING ERRCODE = '23503', CONSTRAINT = 'health_exam_procedures_in_use';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exam_procedures_delete_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER health_exam_procedures_delete_guard BEFORE DELETE ON public.health_exam_procedures
  FOR EACH ROW EXECUTE FUNCTION public.health_exam_procedures_delete_guard();
--> statement-breakpoint
-- Custom (NOB-163, P4 revisado na 0101): a conferência de 6 campos do ASO externo numa função só,
-- usada pelo gatilho de registro (aso_signed_external_conference_guard) e pelo de liberação
-- (aso_external_releases_conference_guard): campos do documento presentes, exame clínico
-- presencial, CPF, CNPJ, tipo, data, CRM/UF do examinador e conclusão = aptidão registrada. Devolve
-- o problema (texto) ou NULL. SECURITY INVOKER: lê com a RLS de quem grava (mesmo tenant).
CREATE OR REPLACE FUNCTION public.aso_external_conference_problem(
  p_org text, p_exam uuid, p_company uuid, p_worker_name text, p_worker_cpf text,
  p_company_cnpj text, p_exam_type text, p_exam_date date, p_signer_registration text,
  p_signer_uf text, p_conclusion text
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  ex record;
  ex_crm text;
  ex_uf text;
BEGIN
  IF p_worker_name IS NULL OR p_worker_cpf IS NULL OR p_company_cnpj IS NULL
     OR p_exam_type IS NULL OR p_exam_date IS NULL THEN
    RETURN 'ASO de clínica externa exige a conferência de 6 campos (trabalhador, CPF, CNPJ, tipo, data, conclusão e examinador).';
  END IF;
  SELECT h.exam_type::text AS exam_type, h.performed_at, h.aptitude::text AS aptitude, h.doctor_id,
         h.clinical_exam_modality AS modality,
         regexp_replace(e.cpf, '[^0-9]', '', 'g') AS cpf,
         regexp_replace(coalesce(c.cnpj, ''), '[^0-9]', '', 'g') AS cnpj
    INTO ex
    FROM public.health_exams h
    JOIN public.employees e ON e.id = h.employee_id AND e.org_id = h.org_id
    JOIN public.companies c ON c.id = p_company AND c.org_id = p_org
   WHERE h.id = p_exam AND h.org_id = p_org;
  -- Exame clínico só por telemedicina (ou sem modalidade informada) não sustenta ASO externo.
  IF FOUND AND ex.modality IS DISTINCT FROM 'in_person' THEN
    RETURN 'ASO de clínica externa exige exame clínico presencial registrado no exame (CFM Res. 2.323/2022 art. 6º I).';
  END IF;
  IF NOT FOUND OR ex.doctor_id IS NULL OR ex.cpf <> p_worker_cpf OR ex.cnpj <> p_company_cnpj
     OR ex.exam_type <> p_exam_type OR ex.performed_at <> p_exam_date THEN
    RETURN 'O ASO da clínica externa não confere com o exame (CPF, CNPJ, tipo, data ou examinador).';
  END IF;
  SELECT regexp_replace(m.crm, '[-./[:space:]]', '', 'g'), upper(btrim(m.registration_uf))
    INTO ex_crm, ex_uf
    FROM public.medicos m
   WHERE m.id = ex.doctor_id AND m.org_id = p_org;
  IF ex_crm IS NULL OR ex_uf IS NULL
     OR ex_crm <> regexp_replace(p_signer_registration, '[-./[:space:]]', '', 'g')
     OR ex_uf <> upper(btrim(p_signer_uf)) THEN
    RETURN 'O CRM/UF do signatário do ASO externo não é o do médico examinador do exame.';
  END IF;
  IF ex.aptitude IS DISTINCT FROM p_conclusion THEN
    RETURN 'A conclusão do ASO externo difere da aptidão registrada no exame: corrija o exame para refletir o documento, ou o documento está errado.';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_external_conference_problem(text, uuid, uuid, text, text, text, text, date, text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_external_conference_problem(text, uuid, uuid, text, text, text, text, date, text, text, text) TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-163, P4 revisado): substitui o gatilho da 0098. A conclusão do documento é um dos
-- 6 campos (aso_external_conference_problem): diferente da aptidão registrada (inclusive "apto com
-- restrição") recusa o registro, não é mais pendência liberável. Complementar com resultado
-- pendente (no exame ou aproveitado) também recusa (aso_exam_has_pending_result). A única
-- pendência clínica é complementar a revisar (aso_exam_needs_clinical_review: alterado ou sem
-- interpretação, no exame ou aproveitado): exige a marcação de liberação. Mesmo quando o
-- signatário é o coordenador do PCMSO em vigor, o registro fica pendente: a avaliação do próprio
-- examinador é um ato da conta dele (aso_external_releases.kind = 'examiner_attestation'), nunca
-- automático. O complementar previsto não registrado (plano aprovado, aproveitamento aceito, em dia
-- e dispensa) é recusado no app. O legado (anterior a esta migration) não é lido nem alterado.
CREATE OR REPLACE FUNCTION public.aso_signed_external_conference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  problem text;
BEGIN
  IF NEW.origin <> 'external_clinic' THEN
    RETURN NEW;
  END IF;
  problem := public.aso_external_conference_problem(
    NEW.org_id, NEW.health_exam_id, NEW.company_id, NEW.doc_worker_name, NEW.doc_worker_cpf,
    NEW.doc_company_cnpj, NEW.doc_exam_type, NEW.doc_exam_date, NEW.signer_registration,
    NEW.signer_uf, NEW.conclusion);
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION '%', problem
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  IF public.aso_exam_has_pending_result(NEW.org_id, NEW.health_exam_id) THEN
    RAISE EXCEPTION 'Há complementar com resultado pendente neste exame (ou no aproveitado): o ASO externo não é registrado até o resultado estar disponível.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  IF public.aso_exam_needs_clinical_review(NEW.org_id, NEW.health_exam_id)
     AND NOT NEW.clinical_release_required THEN
    RAISE EXCEPTION 'Há complementar com resultado alterado ou sem interpretação: pendência clínica obrigatória (revisão pelo coordenador do PCMSO em vigor).'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Custom (NOB-163, revisão 0101): a liberação (e a avaliação do próprio examinador) confere de novo,
-- no banco, os 6 campos do documento contra o exame ATUAL (aso_external_conference_problem) e
-- recusa com resultado pendente: SQL direto do coordenador não libera documento que não confere
-- mais com o exame (por exemplo, aptidão editada depois do registro). A revogação não é conferida.
-- 23514 com a constraint aso_external_releases_conference: o app mapeia para VALIDATION.
CREATE OR REPLACE FUNCTION public.aso_external_releases_conference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  doc record;
  problem text;
BEGIN
  IF NEW.action <> 'released' THEN
    RETURN NEW;
  END IF;
  SELECT s.* INTO doc FROM public.aso_signed_documents s
   WHERE s.id = NEW.signed_aso_id AND s.org_id = NEW.org_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  problem := public.aso_external_conference_problem(
    doc.org_id, doc.health_exam_id, doc.company_id, doc.doc_worker_name, doc.doc_worker_cpf,
    doc.doc_company_cnpj, doc.doc_exam_type, doc.doc_exam_date, doc.signer_registration,
    doc.signer_uf, doc.conclusion);
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION 'o documento não confere com o exame atual. %', problem
      USING ERRCODE = '23514', CONSTRAINT = 'aso_external_releases_conference';
  END IF;
  IF public.aso_exam_has_pending_result(doc.org_id, doc.health_exam_id) THEN
    RAISE EXCEPTION 'há complementar com resultado pendente neste exame (ou no aproveitado).'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_external_releases_conference';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_external_releases_conference_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER aso_external_releases_conference_guard BEFORE INSERT ON public.aso_external_releases
  FOR EACH ROW EXECUTE FUNCTION public.aso_external_releases_conference_guard();
