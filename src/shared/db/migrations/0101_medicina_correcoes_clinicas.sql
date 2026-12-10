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
ALTER TABLE "aso_procedure_waivers" ADD COLUMN "normative_ref" text;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD COLUMN "clinical_self_reviewed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "health_exam_procedures" ADD COLUMN "result_interpretation" text;--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" ADD CONSTRAINT "aso_procedure_reuses_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" ADD CONSTRAINT "fk_aso_procedure_reuses_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" ADD CONSTRAINT "fk_aso_procedure_reuses_exam" FOREIGN KEY ("health_exam_id","org_id","company_id") REFERENCES "public"."health_exams"("id","org_id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aso_procedure_reuses_id_scope" ON "aso_procedure_reuses" USING btree ("id","org_id","health_exam_id");--> statement-breakpoint
ALTER TABLE "aso_procedure_reuses" ADD CONSTRAINT "fk_aso_procedure_reuses_revokes" FOREIGN KEY ("revokes_id","org_id","health_exam_id") REFERENCES "public"."aso_procedure_reuses"("id","org_id","health_exam_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aso_procedure_reuses_revokes" ON "aso_procedure_reuses" USING btree ("revokes_id");--> statement-breakpoint
CREATE INDEX "idx_aso_procedure_reuses_exam" ON "aso_procedure_reuses" USING btree ("org_id","health_exam_id","recorded_at");--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" ADD CONSTRAINT "ck_aso_procedure_waivers_normative_ref" CHECK ("aso_procedure_waivers"."normative_ref" is null or ("aso_procedure_waivers"."action" = 'waived' and "aso_procedure_waivers"."reason_category" = 'normative_exception' and "aso_procedure_waivers"."normative_ref" ~ '^nr7_[a-z0-9_]+$'));--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD CONSTRAINT "ck_aso_signed_self_reviewed" CHECK (not "aso_signed_documents"."clinical_self_reviewed" or ("aso_signed_documents"."origin" = 'external_clinic' and "aso_signed_documents"."doc_worker_name" is not null and not "aso_signed_documents"."clinical_release_required"));--> statement-breakpoint
ALTER TABLE "health_exam_procedures" ADD CONSTRAINT "ck_health_exam_procedures_result_interpretation" CHECK ("health_exam_procedures"."result_interpretation" is null or ("health_exam_procedures"."result_interpretation" in ('normal','altered') and "health_exam_procedures"."result_status" = 'available'));--> statement-breakpoint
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
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)))))));--> statement-breakpoint
-- Custom (NOB-110): o índice único uq_aso_procedure_reuses_id_scope foi movido para antes da FK
-- composta da revogação, que depende dele.
-- Custom (NOB-110/NOB-163): a interpretação do resultado (normal/alterado) é editável como a
-- situação do resultado; o restante do complementar registrado continua sem UPDATE.
GRANT UPDATE (result_interpretation) ON public.health_exam_procedures TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, revisão clínica 2026): dispensa NOVA só por exceção da NR-7 da lista fechada
-- (NORMATIVE_EXCEPTIONS em src/shared/domains/medicine/aso.ts), registrada pelo coordenador do
-- PCMSO, compatível com o tipo de exame e o procedimento, e nunca com resultado pendente do mesmo
-- procedimento no exame (resultado pendente sempre bloqueia). A janela de 120 dias do Anexo II
-- 4.1.1 (audiometria anterior) é conferida no app. Dispensas antigas (sem referência) ficam no
-- histórico e não são lidas nem alteradas aqui; o app as trata como sem efeito.
CREATE OR REPLACE FUNCTION public.aso_procedure_waivers_normative_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  ex_type text;
BEGIN
  IF NEW.action <> 'waived' THEN
    RETURN NEW;
  END IF;
  IF NEW.reason_category IS DISTINCT FROM 'normative_exception' OR NEW.normative_ref IS NULL
     OR NEW.author_basis IS DISTINCT FROM 'coordinator' THEN
    RAISE EXCEPTION 'Dispensa só por exceção prevista na NR-7, com a referência da lista fechada, registrada pelo médico responsável pelo PCMSO.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_procedure_waivers_normative';
  END IF;
  SELECT h.exam_type::text INTO ex_type
    FROM public.health_exams h
   WHERE h.id = NEW.health_exam_id AND h.org_id = NEW.org_id;
  IF ex_type IS NULL OR NOT (
       (NEW.normative_ref = 'nr7_7_5_15_quadro1'
         AND ex_type IN ('admissional', 'return_to_work', 'change_of_function', 'dismissal')
         AND NEW.procedure_code NOT IN ('0281', '1057', '1078', '0295'))
    OR (NEW.normative_ref = 'nr7_anexo2_4_1_1_audiometria'
         AND ex_type = 'dismissal' AND NEW.procedure_code = '0281')
  ) THEN
    RAISE EXCEPTION 'A exceção da NR-7 citada não se aplica a este tipo de exame ou procedimento.'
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
-- Custom (NOB-163, P4 revisado): substitui o gatilho da 0098. A conclusão do documento é um dos
-- 6 campos: diferente da aptidão registrada (inclusive "apto com restrição") recusa o registro, não
-- é mais pendência liberável. A única pendência clínica é complementar do exame com resultado
-- ALTERADO: exige a marcação de liberação, salvo quando o signatário é o coordenador do PCMSO em
-- vigor (mesmo médico do exame ou mesmo CRM/UF), caso em que o registro é marcado como avaliado
-- pelo próprio examinador e não pode pedir liberação. O complementar previsto não realizado ou com
-- resultado pendente (plano aprovado, aproveitamento aceito, em dia e dispensa) é recusado no app.
-- O legado (anterior a esta migration) não é lido nem alterado.
-- SECURITY INVOKER: a leitura obedece à RLS de quem grava (o contexto é do próprio tenant).
CREATE OR REPLACE FUNCTION public.aso_signed_external_conference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  ex record;
  ex_crm text;
  ex_uf text;
  has_altered boolean;
  coordinator_is_signer boolean;
BEGIN
  IF NEW.origin <> 'external_clinic' THEN
    RETURN NEW;
  END IF;
  IF NEW.doc_worker_name IS NULL OR NEW.doc_worker_cpf IS NULL OR NEW.doc_company_cnpj IS NULL
     OR NEW.doc_exam_type IS NULL OR NEW.doc_exam_date IS NULL THEN
    RAISE EXCEPTION 'ASO de clínica externa exige a conferência de 6 campos (trabalhador, CPF, CNPJ, tipo, data, conclusão e examinador).'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  SELECT h.exam_type::text AS exam_type, h.performed_at, h.aptitude::text AS aptitude, h.doctor_id,
         h.clinical_exam_modality AS modality,
         regexp_replace(e.cpf, '[^0-9]', '', 'g') AS cpf,
         regexp_replace(coalesce(c.cnpj, ''), '[^0-9]', '', 'g') AS cnpj
    INTO ex
    FROM public.health_exams h
    JOIN public.employees e ON e.id = h.employee_id AND e.org_id = h.org_id
    JOIN public.companies c ON c.id = NEW.company_id AND c.org_id = NEW.org_id
   WHERE h.id = NEW.health_exam_id AND h.org_id = NEW.org_id;
  -- Exame clínico só por telemedicina (ou sem modalidade informada) não sustenta ASO externo.
  IF FOUND AND ex.modality IS DISTINCT FROM 'in_person' THEN
    RAISE EXCEPTION 'ASO de clínica externa exige exame clínico presencial registrado no exame (CFM Res. 2.323/2022 art. 6º I).'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  IF NOT FOUND OR ex.doctor_id IS NULL OR ex.cpf <> NEW.doc_worker_cpf OR ex.cnpj <> NEW.doc_company_cnpj
     OR ex.exam_type <> NEW.doc_exam_type OR ex.performed_at <> NEW.doc_exam_date THEN
    RAISE EXCEPTION 'O ASO da clínica externa não confere com o exame (CPF, CNPJ, tipo, data ou examinador).'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  SELECT regexp_replace(m.crm, '[-./[:space:]]', '', 'g'), upper(btrim(m.registration_uf))
    INTO ex_crm, ex_uf
    FROM public.medicos m
   WHERE m.id = ex.doctor_id AND m.org_id = NEW.org_id;
  IF ex_crm IS NULL OR ex_uf IS NULL
     OR ex_crm <> regexp_replace(NEW.signer_registration, '[-./[:space:]]', '', 'g')
     OR ex_uf <> NEW.signer_uf THEN
    RAISE EXCEPTION 'O CRM/UF do signatário do ASO externo não é o do médico examinador do exame.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  IF ex.aptitude IS DISTINCT FROM NEW.conclusion THEN
    RAISE EXCEPTION 'A conclusão do ASO externo difere da aptidão registrada no exame: corrija o exame para refletir o documento, ou o documento está errado.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.health_exam_procedures p
     WHERE p.org_id = NEW.org_id AND p.health_exam_id = NEW.health_exam_id
       AND p.result_interpretation = 'altered'
  ) INTO has_altered;
  SELECT EXISTS (
    SELECT 1 FROM public.pcmso_coordinator_assignments a
      JOIN public.medicos cm ON cm.id = a.medico_id AND cm.org_id = a.org_id
     WHERE a.org_id = NEW.org_id AND a.company_id = NEW.company_id
       AND a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
        and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
          where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
            and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
            and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date))
       AND (a.medico_id = ex.doctor_id
         OR (regexp_replace(cm.crm, '[-./[:space:]]', '', 'g') = regexp_replace(NEW.signer_registration, '[-./[:space:]]', '', 'g')
           AND upper(btrim(cm.registration_uf)) = upper(btrim(NEW.signer_uf))))
  ) INTO coordinator_is_signer;
  IF NEW.clinical_self_reviewed AND NOT coordinator_is_signer THEN
    RAISE EXCEPTION 'Só o ASO assinado pelo coordenador do PCMSO em vigor é registrado como avaliado pelo próprio examinador.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  IF NEW.clinical_release_required AND coordinator_is_signer THEN
    RAISE EXCEPTION 'O signatário é o coordenador do PCMSO em vigor: o resultado alterado já foi avaliado por ele, sem liberação.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  IF has_altered AND NOT (NEW.clinical_release_required OR NEW.clinical_self_reviewed) THEN
    RAISE EXCEPTION 'Há complementar com resultado alterado: pendência clínica obrigatória (liberação pelo coordenador do PCMSO em vigor).'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  RETURN NEW;
END $$;
