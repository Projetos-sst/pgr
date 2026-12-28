-- Custom (NOB-110, F2a, NR-7 7.6.1.1): piso de guarda dos registros de saúde na política. Toda nova
-- versão (proposta ou aprovada) precisa de health_records com no mínimo 240 meses a partir do
-- desligamento; acima do piso, até o máximo do app (1200 meses). Vale para qualquer papel. As versões
-- já gravadas NÃO são alteradas (D2.11): a leitura as marca como "abaixo do piso" e usa o piso no
-- cálculo e na trava de descarte. Exceções dos Anexos (Anexo V 4.1 e 5.4) ficam no cálculo por
-- trabalhador (health-record-guard), não na política.
CREATE OR REPLACE FUNCTION public.retention_health_records_floor() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  term jsonb;
  months numeric;
BEGIN
  SELECT c INTO term
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.terms -> 'categories') = 'array'
                                   THEN NEW.terms -> 'categories' ELSE '[]'::jsonb END) c
   WHERE c ->> 'category' = 'health_records'
   LIMIT 1;
  months := CASE WHEN jsonb_typeof(term -> 'retentionMonths') = 'number'
                 THEN (term ->> 'retentionMonths')::numeric END;
  IF term IS NULL OR months IS NULL OR months < 240
     OR (term ->> 'startingPoint') IS DISTINCT FROM 'employee_termination' THEN
    RAISE EXCEPTION 'Registros de saúde: guarda mínima de 240 meses a partir do desligamento (NR-7 7.6.1.1).'
      USING ERRCODE = '23514', CONSTRAINT = 'retention_health_records_floor';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.retention_health_records_floor() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER retention_health_records_floor BEFORE INSERT ON public.retention_policy_versions
  FOR EACH ROW EXECUTE FUNCTION public.retention_health_records_floor();
--> statement-breakpoint
-- Custom (NOB-110, F2a): data do registro de saúde mais recente do trabalhador (Lei 13.787/2018
-- art. 6º: 20 anos a partir do último registro). Só a data, nenhum conteúdo. SECURITY DEFINER porque
-- quem consulta a guarda (equipe do escritório) não lê o prontuário pela RLS; só responde pelo
-- tenant da sessão (p_org = app.current_org, senão 42501) e só lê linhas desse org_id. Exame
-- anulado conta (continua no prontuário).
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
    ) x
  );
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_record_last_activity(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.health_record_last_activity(text, uuid) TO app_runtime;
