-- Custom (NOB-110, F2b, frente 3; NR-7 7.6.1 e CEM art. 87): data do PRIMEIRO registro clínico do
-- atendimento feito pelo médico examinador ATUAL do exame (nota origin = 'clinician' com
-- authored_by_medico_id = health_exams.doctor_id), ou NULL. Nota da coordenação e observação legada
-- (legacy_exam_notes) não contam. Só a existência e a data: o conteúdo nunca é lido nem devolvido.
-- SECURITY DEFINER porque a equipe do escritório não lê o prontuário pela RLS (0067) e precisa ver a
-- pendência; só responde pelo tenant da sessão (p_org = app.current_org, senão 42501, como a 0107
-- M-01 e a 0109) e só lê linhas desse org_id. As notas são só de inclusão (0067: sem UPDATE/DELETE,
-- FK RESTRICT): a resposta é monotônica (de NULL passa a uma data e não volta).
CREATE OR REPLACE FUNCTION public.health_exam_examiner_note_at(p_org text, p_exam uuid)
RETURNS timestamptz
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
    SELECT min(n.recorded_at)
      FROM public.health_exam_clinical_notes n
      JOIN public.health_exams h ON h.id = n.health_exam_id AND h.org_id = n.org_id
     WHERE n.org_id = p_org AND n.health_exam_id = p_exam
       AND n.origin = 'clinician' AND n.authored_by_medico_id = h.doctor_id
  );
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exam_examiner_note_at(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.health_exam_examiner_note_at(text, uuid) TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, F2b, D3.1/D3.2): backstop no banco. A confirmação de apto/inapto pelo examinador
-- e o ASO assinado pelo examinador (origin = 'examiner', fluxo A, inclusive a substituição, D3.4) só
-- entram com o registro clínico do examinador do exame. Gatilho próprio (não edita a função do C-09)
-- e coerente com ele: vale para o app_runtime (o owner, de migrations e manutenção, não passa aqui);
-- autorização primeiro, pela mesma conferência do C-09 (linha que a policy de INSERT recusaria
-- segue para a RLS, que responde 42501); dispara depois do gatilho de pré-requisitos do C-09 (ordem
-- alfabética dos nomes), então a pendência clínica dele aparece antes. Gatilho e não policy: a
-- policy consultaria health_exam_clinical_notes, que já tem policies sobre health_exams (risco de
-- recursão 42P17), e o examinador sem nota receberia 42501 em vez da mensagem. A prévia não é
-- conferida aqui (só aviso, D3.1). Legado: nada é gravado; só inserções novas são conferidas.
CREATE OR REPLACE FUNCTION public.aso_examiner_record_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user <> 'app_runtime' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'aso_signed_documents' THEN
    IF NEW.origin <> 'examiner' THEN
      RETURN NEW;
    END IF;
    IF NEW.registered_by IS DISTINCT FROM current_setting('app.current_actor', true)
      OR NOT EXISTS (SELECT 1 FROM public.health_exams h WHERE h.id = NEW.health_exam_id
        AND h.org_id = NEW.org_id AND h.company_id = NEW.company_id
        AND h.doctor_id IN (SELECT public.actor_clinical_medico_ids(h.org_id))) THEN
      RETURN NEW;
    END IF;
    IF public.health_exam_examiner_note_at(NEW.org_id, NEW.health_exam_id) IS NULL THEN
      RAISE EXCEPTION 'O médico examinador ainda não registrou o atendimento no prontuário clínico deste exame: o ASO assinado por ele só é registrado depois desse registro (NR-7 7.6.1; CEM art. 87).'
        USING ERRCODE = '23514', CONSTRAINT = 'aso_signed_examiner_record';
    END IF;
  ELSE
    IF NEW.confirmed_by IS DISTINCT FROM current_setting('app.current_actor', true)
      OR NOT EXISTS (SELECT 1 FROM public.health_exams h WHERE h.id = NEW.health_exam_id
        AND h.org_id = NEW.org_id AND h.company_id = NEW.company_id
        AND h.doctor_id = NEW.examiner_medico_id
        AND h.doctor_id IN (SELECT public.actor_clinical_medico_ids(h.org_id))) THEN
      RETURN NEW;
    END IF;
    IF public.health_exam_examiner_note_at(NEW.org_id, NEW.health_exam_id) IS NULL THEN
      RAISE EXCEPTION 'O médico examinador ainda não registrou o atendimento no prontuário clínico deste exame: a confirmação de apto ou inapto só é feita depois desse registro (NR-7 7.6.1; CEM art. 87).'
        USING ERRCODE = '23514', CONSTRAINT = 'aso_conclusion_examiner_record';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_examiner_record_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER aso_signed_examiner_record BEFORE INSERT ON public.aso_signed_documents
  FOR EACH ROW EXECUTE FUNCTION public.aso_examiner_record_guard();
--> statement-breakpoint
CREATE TRIGGER aso_examiner_conclusions_record_guard BEFORE INSERT ON public.aso_examiner_conclusions
  FOR EACH ROW EXECUTE FUNCTION public.aso_examiner_record_guard();
