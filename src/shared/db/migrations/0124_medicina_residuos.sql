ALTER TABLE "aso_signed_documents" DROP CONSTRAINT "ck_aso_signed_external_doc";--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD CONSTRAINT "ck_aso_signed_external_doc" CHECK (("aso_signed_documents"."origin" = 'external_clinic' or "aso_signed_documents"."doc_worker_name" is null)
        and ("aso_signed_documents"."doc_worker_name" is null) = ("aso_signed_documents"."doc_worker_cpf" is null)
        and ("aso_signed_documents"."doc_worker_name" is null) = ("aso_signed_documents"."doc_company_cnpj" is null)
        and ("aso_signed_documents"."doc_worker_name" is null) = ("aso_signed_documents"."doc_exam_type" is null)
        and ("aso_signed_documents"."doc_worker_name" is null) = ("aso_signed_documents"."doc_exam_date" is null)
        and ("aso_signed_documents"."doc_worker_name" is null or char_length(btrim("aso_signed_documents"."doc_worker_name")) > 0)
        and ("aso_signed_documents"."doc_worker_cpf" is null or "aso_signed_documents"."doc_worker_cpf" ~ '^[0-9]{11}$')
        and ("aso_signed_documents"."doc_company_cnpj" is null or "aso_signed_documents"."doc_company_cnpj" ~ '^[A-Z0-9]{12}[0-9]{2}$')
        and ("aso_signed_documents"."doc_exam_type" is null or "aso_signed_documents"."doc_exam_type" in ('admissional','periodic','change_of_function','return_to_work','dismissal')));--> statement-breakpoint
-- Custom (NOB-110, §13, resíduo 14): CNPJ alfanumérico (IN RFB 2.229/2024) no ASO de clínica
-- externa (fluxo B). A inscrição da empresa com CNPJ passa a ser comparada sem máscara e em
-- maiúsculas, SEM apagar as letras (antes só os dígitos ficavam, e o documento com letras nunca
-- conferia). CNPJ numérico e CAEPF continuam idênticos. Mesma assinatura e mesmo SECURITY INVOKER
-- da 0120: policies e gatilhos que a chamam não mudam.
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
              ELSE upper(regexp_replace(coalesce(c.cnpj, ''), '[^0-9A-Za-z]', '', 'g')) END AS inscricao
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
-- Custom (NOB-110, §13, resíduo 4): o último registro de saúde do trabalhador (0109/0112) passa a
-- contar os registros de imunização ocupacional (0122), pela data do registro (dose, não aplicação
-- ou anulação: todo registro é ato no prontuário e fica sob a mesma guarda). Só a data sai daqui.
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
      UNION ALL
      SELECT greatest(i.administered_on, (i.recorded_at AT TIME ZONE 'America/Sao_Paulo')::date)
        FROM public.occupational_immunization_records i
       WHERE i.org_id = p_org AND i.employee_id = p_employee
    ) x
  );
END
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_record_last_activity(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.health_record_last_activity(text, uuid) TO app_runtime;
