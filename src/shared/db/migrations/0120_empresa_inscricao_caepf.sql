ALTER TABLE "aso_signed_documents" ADD COLUMN "doc_company_registration_type" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "registration_type" text DEFAULT 'cnpj' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "caepf" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "employer_cpf" text;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_companies_org_caepf" ON "companies" USING btree ("org_id","caepf") WHERE "companies"."caepf" is not null;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD CONSTRAINT "ck_aso_signed_doc_registration_type" CHECK ("aso_signed_documents"."doc_company_registration_type" is null or ("aso_signed_documents"."doc_company_registration_type" in ('cnpj', 'caepf') and "aso_signed_documents"."doc_worker_name" is not null));--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "ck_companies_registration" CHECK ("companies"."registration_type" in ('cnpj', 'caepf')
        and ("companies"."registration_type" <> 'caepf' or "companies"."caepf" is not null)
        and ("companies"."caepf" is null or "companies"."caepf" ~ '^[0-9]{14}$')
        and ("companies"."employer_cpf" is null or ("companies"."registration_type" = 'caepf' and "companies"."employer_cpf" ~ '^[0-9]{11}$')));--> statement-breakpoint
-- Custom (NOB-110, F6c1, lacuna 2; NR-7 7.5.19.1 a): a conferência de 6 campos do ASO externo
-- compara o número do documento com a inscrição da empresa PELO TIPO escolhido no cadastro (CNPJ ou
-- CAEPF). Mesma assinatura da 0101 (as policies e gatilhos que a chamam não mudam); empresa com CNPJ
-- segue exatamente a regra anterior. SECURITY INVOKER: lê com a RLS de quem grava (mesmo tenant).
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
    RETURN 'ASO de clínica externa exige a conferência de 6 campos (trabalhador, CPF, inscrição da empresa (CNPJ ou CAEPF), tipo, data, conclusão e examinador).';
  END IF;
  SELECT h.exam_type::text AS exam_type, h.performed_at, h.aptitude::text AS aptitude, h.doctor_id,
         h.clinical_exam_modality AS modality,
         regexp_replace(e.cpf, '[^0-9]', '', 'g') AS cpf,
         CASE WHEN c.registration_type = 'caepf'
              THEN regexp_replace(coalesce(c.caepf, ''), '[^0-9]', '', 'g')
              ELSE regexp_replace(coalesce(c.cnpj, ''), '[^0-9]', '', 'g') END AS inscricao
    INTO ex
    FROM public.health_exams h
    JOIN public.employees e ON e.id = h.employee_id AND e.org_id = h.org_id
    JOIN public.companies c ON c.id = p_company AND c.org_id = p_org
   WHERE h.id = p_exam AND h.org_id = p_org;
  -- Exame clínico só por telemedicina (ou sem modalidade informada) não sustenta ASO externo.
  IF FOUND AND ex.modality IS DISTINCT FROM 'in_person' THEN
    RETURN 'ASO de clínica externa exige exame clínico presencial registrado no exame (CFM Res. 2.323/2022 art. 6º I).';
  END IF;
  IF NOT FOUND OR ex.doctor_id IS NULL OR ex.cpf <> p_worker_cpf OR ex.inscricao = ''
     OR ex.inscricao <> p_company_cnpj
     OR ex.exam_type <> p_exam_type OR ex.performed_at <> p_exam_date THEN
    RETURN 'O ASO da clínica externa não confere com o exame (CPF, inscrição da empresa (CNPJ ou CAEPF), tipo, data ou examinador).';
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
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_external_conference_problem(text, uuid, uuid, text, text, text, text, date, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_external_conference_problem(text, uuid, uuid, text, text, text, text, date, text, text, text) TO app_runtime;--> statement-breakpoint
-- Custom (NOB-110, F6c1): o tipo da inscrição conferida no ASO externo é o da empresa do registro no
-- ato (nunca do cliente). Só com os campos do documento (fluxo B novo); fluxo A e legado ficam nulos.
CREATE OR REPLACE FUNCTION public.aso_signed_doc_registration_type_fill() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.doc_worker_name IS NULL THEN
    NEW.doc_company_registration_type := NULL;
    RETURN NEW;
  END IF;
  SELECT c.registration_type INTO NEW.doc_company_registration_type
    FROM public.companies c
   WHERE c.id = NEW.company_id AND c.org_id = NEW.org_id;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_signed_doc_registration_type_fill() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS aso_signed_doc_registration_type_fill ON public.aso_signed_documents;--> statement-breakpoint
CREATE TRIGGER aso_signed_doc_registration_type_fill BEFORE INSERT ON public.aso_signed_documents
  FOR EACH ROW EXECUTE FUNCTION public.aso_signed_doc_registration_type_fill();
