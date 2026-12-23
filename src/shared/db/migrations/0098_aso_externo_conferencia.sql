CREATE TABLE "aso_external_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"health_exam_id" uuid NOT NULL,
	"signed_aso_id" uuid NOT NULL,
	"action" text NOT NULL,
	"justification" text NOT NULL,
	"revokes_id" uuid,
	"released_by_medico_id" uuid NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_aso_external_releases_action" CHECK ("aso_external_releases"."action" in ('released','revoked')),
	CONSTRAINT "ck_aso_external_releases_revokes" CHECK (("aso_external_releases"."action" = 'released') = ("aso_external_releases"."revokes_id" is null)
        and ("aso_external_releases"."revokes_id" is null or "aso_external_releases"."revokes_id" <> "aso_external_releases"."id")),
	CONSTRAINT "ck_aso_external_releases_justification" CHECK (char_length(btrim("aso_external_releases"."justification")) >= 15)
);
--> statement-breakpoint
ALTER TABLE "aso_external_releases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD COLUMN "doc_worker_name" text;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD COLUMN "doc_worker_cpf" text;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD COLUMN "doc_company_cnpj" text;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD COLUMN "doc_exam_type" text;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD COLUMN "doc_exam_date" date;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD COLUMN "clinical_release_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD COLUMN "clinical_pendencies" jsonb;--> statement-breakpoint
ALTER TABLE "aso_external_releases" ADD CONSTRAINT "aso_external_releases_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aso_external_releases" ADD CONSTRAINT "fk_aso_external_releases_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aso_external_releases" ADD CONSTRAINT "fk_aso_external_releases_exam" FOREIGN KEY ("health_exam_id","org_id","company_id") REFERENCES "public"."health_exams"("id","org_id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aso_external_releases" ADD CONSTRAINT "fk_aso_external_releases_signed" FOREIGN KEY ("signed_aso_id","org_id","health_exam_id") REFERENCES "public"."aso_signed_documents"("id","org_id","health_exam_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aso_external_releases_id_scope" ON "aso_external_releases" USING btree ("id","org_id","signed_aso_id");--> statement-breakpoint
ALTER TABLE "aso_external_releases" ADD CONSTRAINT "fk_aso_external_releases_revokes" FOREIGN KEY ("revokes_id","org_id","signed_aso_id") REFERENCES "public"."aso_external_releases"("id","org_id","signed_aso_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aso_external_releases_revokes" ON "aso_external_releases" USING btree ("revokes_id");--> statement-breakpoint
CREATE INDEX "idx_aso_external_releases_signed" ON "aso_external_releases" USING btree ("org_id","signed_aso_id","recorded_at");--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD CONSTRAINT "ck_aso_signed_external_doc" CHECK (("aso_signed_documents"."origin" = 'external_clinic' or "aso_signed_documents"."doc_worker_name" is null)
        and ("aso_signed_documents"."doc_worker_name" is null) = ("aso_signed_documents"."doc_worker_cpf" is null)
        and ("aso_signed_documents"."doc_worker_name" is null) = ("aso_signed_documents"."doc_company_cnpj" is null)
        and ("aso_signed_documents"."doc_worker_name" is null) = ("aso_signed_documents"."doc_exam_type" is null)
        and ("aso_signed_documents"."doc_worker_name" is null) = ("aso_signed_documents"."doc_exam_date" is null)
        and ("aso_signed_documents"."doc_worker_name" is null or char_length(btrim("aso_signed_documents"."doc_worker_name")) > 0)
        and ("aso_signed_documents"."doc_worker_cpf" is null or "aso_signed_documents"."doc_worker_cpf" ~ '^[0-9]{11}$')
        and ("aso_signed_documents"."doc_company_cnpj" is null or "aso_signed_documents"."doc_company_cnpj" ~ '^[0-9]{14}$')
        and ("aso_signed_documents"."doc_exam_type" is null or "aso_signed_documents"."doc_exam_type" in ('admissional','periodic','change_of_function','return_to_work','dismissal')));--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD CONSTRAINT "ck_aso_signed_clinical_release" CHECK ("aso_signed_documents"."clinical_release_required" = ("aso_signed_documents"."clinical_pendencies" is not null)
        and (not "aso_signed_documents"."clinical_release_required" or ("aso_signed_documents"."doc_worker_name" is not null
          and jsonb_typeof("aso_signed_documents"."clinical_pendencies") = 'array' and jsonb_array_length("aso_signed_documents"."clinical_pendencies") > 0)));--> statement-breakpoint
CREATE POLICY "aso_external_releases_isolation" ON "aso_external_releases" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "aso_external_releases_module_access" ON "aso_external_releases" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "aso_external_releases"."org_id" and cm.company_id = "aso_external_releases"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "aso_external_releases"."org_id" and cm.company_id = "aso_external_releases"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "aso_external_releases_insert" ON "aso_external_releases" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("aso_external_releases"."recorded_by" = current_setting('app.current_actor', true)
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
            and s.company_id = "aso_external_releases"."company_id" and s.origin = 'external_clinic' and s.clinical_release_required)
        and ("aso_external_releases"."action" = 'revoked' or not exists (select 1 from public.aso_signed_documents r
          where r.org_id = "aso_external_releases"."org_id" and r.replaces_id = "aso_external_releases"."signed_aso_id"))
        and ("aso_external_releases"."action" = 'revoked' or (not exists (select 1 from public.health_exams h
          where h.id = "aso_external_releases"."health_exam_id" and h.org_id = "aso_external_releases"."org_id" and h.doctor_id = "aso_external_releases"."released_by_medico_id")
          and not exists (select 1 from public.aso_signed_documents sd
            join public.medicos cm on cm.id = "aso_external_releases"."released_by_medico_id" and cm.org_id = sd.org_id
            where sd.id = "aso_external_releases"."signed_aso_id" and sd.org_id = "aso_external_releases"."org_id"
              and regexp_replace(cm.crm, '[-./[:space:]]', '', 'g') = regexp_replace(sd.signer_registration, '[-./[:space:]]', '', 'g')
              and upper(btrim(cm.registration_uf)) = upper(btrim(sd.signer_uf))))));--> statement-breakpoint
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
            and (not e.clinical_release_required or exists (select 1 from public.aso_external_releases rl
              where rl.org_id = e.org_id and rl.signed_aso_id = e.id and rl.action = 'released'
                and not exists (select 1 from public.aso_external_releases rv
                  where rv.org_id = rl.org_id and rv.revokes_id = rl.id))))));--> statement-breakpoint
-- Custom (NOB-163): o índice único uq_aso_external_releases_id_scope foi movido para antes da FK
-- composta da revogação, que depende dele.
-- Custom (NOB-163, P4): ASO de clínica externa novo exige a conferência de 6 campos. O app recusa
-- antes (com a lista das divergências); o gatilho é a garantia no banco para inclusão direta:
-- campos do documento presentes, CPF, CNPJ, tipo, data e CRM/UF do examinador iguais aos do exame
-- (o nome é conferido no app, sem diferenciar acentos), exame clínico presencial e a pendência
-- clínica (conclusão diferente da aptidão registrada) marcada. A pendência de complementar previsto
-- (plano aprovado, aproveitamento e dispensa) é apurada só no app; o gatilho aceita a marcação.
-- O legado (anterior a esta migration) não é lido nem alterado.
-- SECURITY INVOKER: a leitura obedece à RLS de quem grava (o contexto é do próprio tenant).
CREATE OR REPLACE FUNCTION public.aso_signed_external_conference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  ex record;
  ex_crm text;
  ex_uf text;
BEGIN
  IF NEW.origin <> 'external_clinic' THEN
    RETURN NEW;
  END IF;
  IF NEW.doc_worker_name IS NULL OR NEW.doc_worker_cpf IS NULL OR NEW.doc_company_cnpj IS NULL
     OR NEW.doc_exam_type IS NULL OR NEW.doc_exam_date IS NULL THEN
    RAISE EXCEPTION 'ASO de clínica externa exige a conferência de 6 campos (trabalhador, CPF, CNPJ, tipo, data e examinador).'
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
  IF ex.aptitude IS DISTINCT FROM NEW.conclusion AND NOT NEW.clinical_release_required THEN
    RAISE EXCEPTION 'A conclusão do ASO externo difere da aptidão registrada no exame: pendência clínica obrigatória.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_external_conference';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_signed_external_conference_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER aso_signed_external_conference_guard BEFORE INSERT ON public.aso_signed_documents
  FOR EACH ROW EXECUTE FUNCTION public.aso_signed_external_conference_guard();
--> statement-breakpoint
-- Custom (NOB-163, P4): a revogação aponta uma liberação (não outra revogação) do mesmo ASO, e há
-- no máximo uma liberação vigente por ASO. Fica em gatilho porque a policy de INSERT não pode
-- consultar a própria tabela (recursão de RLS). Trava por ASO para serializar inclusões concorrentes.
CREATE OR REPLACE FUNCTION public.aso_external_releases_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended('aso-external-release:' || NEW.org_id || ':' || NEW.signed_aso_id::text, 0));
  IF NEW.action = 'revoked' AND NOT EXISTS (
    SELECT 1 FROM public.aso_external_releases r
     WHERE r.id = NEW.revokes_id AND r.org_id = NEW.org_id AND r.signed_aso_id = NEW.signed_aso_id
       AND r.action = 'released'
  ) THEN
    RAISE EXCEPTION 'A revogação precisa apontar uma liberação clínica do mesmo ASO.' USING ERRCODE = '23514';
  END IF;
  IF NEW.action = 'released' AND EXISTS (
    SELECT 1 FROM public.aso_external_releases r
     WHERE r.org_id = NEW.org_id AND r.signed_aso_id = NEW.signed_aso_id AND r.action = 'released'
       AND NOT EXISTS (SELECT 1 FROM public.aso_external_releases v
                        WHERE v.org_id = r.org_id AND v.revokes_id = r.id)
  ) THEN
    RAISE EXCEPTION 'Já há liberação clínica vigente para este ASO.' USING ERRCODE = '23505',
      CONSTRAINT = 'aso_external_releases_active_unique';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_external_releases_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER aso_external_releases_guard BEFORE INSERT ON public.aso_external_releases
  FOR EACH ROW EXECUTE FUNCTION public.aso_external_releases_guard();
--> statement-breakpoint
-- Custom (NOB-163): liberações são só inclusão (sem UPDATE/DELETE para o app_runtime).
GRANT SELECT, INSERT ON public.aso_external_releases TO app_runtime;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.aso_external_releases FROM app_runtime;
