-- Custom (NOB-110, auditoria 12/12, C-02; criada antes dos gatilhos e da policy que a usam): problema
-- clínico que impede o ato do fluxo A (prévia, confirmação de apto/inapto pelo examinador e
-- registro do ASO assinado pelo examinador), ou NULL. Decisão de produto (resposta do médico do
-- PCMSO: o ASO fica pendente até o exame ser realizado): QUALQUER complementar com resultado
-- pendente registrado no exame (previsto ou não, com ou sem plano aprovado) ou aproveitado com
-- aceite vigente deixa o ASO pendente. Mesma regra de registeredPendingComplementary em
-- src/shared/domains/medicine/aso.ts. SECURITY INVOKER: lê com a RLS de quem grava.
CREATE OR REPLACE FUNCTION public.aso_exam_examiner_prerequisite_problem(p_org text, p_exam uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT CASE
    WHEN public.aso_exam_has_pending_result(p_org, p_exam)
      THEN 'O ASO está pendente: há complementar registrado neste exame (ou aproveitado de exame anterior) com resultado pendente. Atualize a situação do resultado para disponível; se o registro foi feito por engano, exclua-o antes da assinatura do ASO.'
    ELSE NULL
  END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_exam_examiner_prerequisite_problem(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_exam_examiner_prerequisite_problem(text, uuid) TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, auditoria C-02 e C-09): backstop do fluxo A no banco. A prévia, a confirmação de
-- apto/inapto pelo examinador e o ASO assinado pelo examinador (origin = 'examiner') só entram sem
-- problema clínico (aso_exam_examiner_prerequisite_problem). Vale para o app_runtime (o papel da
-- aplicação), como os demais gatilhos de guarda; o owner (migrations e manutenção) não passa aqui.
-- 23514 com a constraint aso_examiner_prerequisites: o app mapeia para VALIDATION com a mensagem.
CREATE OR REPLACE FUNCTION public.aso_examiner_prerequisites_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  problem text;
BEGIN
  IF current_user <> 'app_runtime' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'aso_signed_documents' THEN
    IF NEW.origin <> 'examiner' THEN
      RETURN NEW;
    END IF;
  END IF;
  problem := public.aso_exam_examiner_prerequisite_problem(NEW.org_id, NEW.health_exam_id);
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION '%', problem
      USING ERRCODE = '23514', CONSTRAINT = 'aso_examiner_prerequisites';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_examiner_prerequisites_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER aso_documents_examiner_prerequisites BEFORE INSERT ON public.aso_documents
  FOR EACH ROW EXECUTE FUNCTION public.aso_examiner_prerequisites_guard();
--> statement-breakpoint
CREATE TRIGGER aso_examiner_conclusions_prerequisites BEFORE INSERT ON public.aso_examiner_conclusions
  FOR EACH ROW EXECUTE FUNCTION public.aso_examiner_prerequisites_guard();
--> statement-breakpoint
CREATE TRIGGER aso_signed_examiner_prerequisites BEFORE INSERT ON public.aso_signed_documents
  FOR EACH ROW EXECUTE FUNCTION public.aso_examiner_prerequisites_guard();
--> statement-breakpoint
-- Custom (NOB-110, auditoria C-03/C-11): nome da pessoa normalizado como no app
-- (normalizePersonName: NFD, sem marcas combinantes, espaços colapsados, minúsculas). Exige banco
-- em UTF8 (normalize). Residual documentado: letras sem decomposição fora do ASCII seguem a
-- collation do banco no lower(); as duas pontas passam pela mesma função.
CREATE OR REPLACE FUNCTION public.aso_normalize_person_name(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public, pg_temp
AS $fn$
  SELECT lower(regexp_replace(btrim(regexp_replace(normalize(coalesce(p_value, ''), NFD), '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]', '', 'g')), '\s+', ' ', 'g'))
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_normalize_person_name(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_normalize_person_name(text) TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, auditoria C-03/C-11): o ASO externo ainda corresponde ao exame nos fatos que,
-- até a 0106, só o app conferia na disponibilização (externalAsoOutdated): nome do trabalhador
-- (normalizado) e aptidões para atividades específicas registradas pelo examinador ATUAL (depois
-- da última troca de examinador) × as impressas no documento. Só fatos do próprio exame: o plano e
-- o GES de hoje nunca entram (são conferidos no registro e na liberação). SECURITY INVOKER: lê com
-- a RLS de quem grava, como o app. NULL no documento (legado) = nada a comparar.
CREATE OR REPLACE FUNCTION public.aso_external_doc_diverges(
  p_org text, p_exam uuid, p_doc_worker_name text, p_doc_specific_aptitudes jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT
    (p_doc_worker_name IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.health_exams h
        JOIN public.employees w ON w.id = h.employee_id AND w.org_id = h.org_id
      WHERE h.org_id = p_org AND h.id = p_exam
        AND public.aso_normalize_person_name(w.full_name)
          <> public.aso_normalize_person_name(p_doc_worker_name)))
    OR (p_doc_specific_aptitudes IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.health_exams h
        JOIN public.health_exam_specific_aptitudes a
          ON a.org_id = h.org_id AND a.health_exam_id = h.id
        CROSS JOIN LATERAL jsonb_array_elements(p_doc_specific_aptitudes) d(item)
      WHERE h.org_id = p_org AND h.id = p_exam
        AND h.doctor_id IS NOT NULL
        AND a.recorded_by_medico_id = h.doctor_id
        AND a.recorded_at >= coalesce((SELECT max(e.occurred_at)
          FROM public.health_exam_specific_aptitude_events e
          WHERE e.org_id = a.org_id AND e.health_exam_id = a.health_exam_id
            AND e.kind = 'examiner_changed'), '-infinity'::timestamptz)
        AND d.item ->> 'activityCode' = a.activity_code
        AND d.item ->> 'result' <> a.result))
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_external_doc_diverges(text, uuid, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_external_doc_diverges(text, uuid, text, jsonb) TO app_runtime;
--> statement-breakpoint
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
                  where rv.org_id = rl.org_id and rv.revokes_id = rl.id)
                and rl.reviewed_fingerprint = public.aso_exam_review_fingerprint(e.org_id, e.health_exam_id))
              or (not e.clinical_release_required
                and (e.origin <> 'external_clinic' or e.doc_worker_name is null
                  or not public.aso_exam_needs_clinical_review(e.org_id, e.health_exam_id))))
            and (e.origin <> 'external_clinic' or e.doc_worker_name is null
              or not public.aso_exam_has_pending_result(e.org_id, e.health_exam_id))
            and ("aso_deliveries"."kind" <> 'made_available' or e.origin <> 'external_clinic' or e.doc_worker_name is null
              or public.aso_external_conference_problem(e.org_id, e.health_exam_id, e.company_id,
                e.doc_worker_name, e.doc_worker_cpf, e.doc_company_cnpj, e.doc_exam_type,
                e.doc_exam_date, e.signer_registration, e.signer_uf, e.conclusion) is null)
            and ("aso_deliveries"."kind" <> 'made_available' or e.origin <> 'external_clinic' or e.doc_worker_name is null
              or not public.aso_external_doc_diverges(e.org_id, e.health_exam_id, e.doc_worker_name,
                e.doc_specific_aptitudes))
            and ("aso_deliveries"."kind" <> 'made_available' or e.origin <> 'external_clinic' or e.doc_worker_name is not null
              or not exists (select 1 from public.health_exams hx where hx.id = e.health_exam_id
                and hx.org_id = e.org_id and hx.aptitude::text in ('fit','unfit') and hx.aptitude::text <> e.conclusion))
            and ("aso_deliveries"."kind" <> 'made_available' or e.origin <> 'examiner'
              or not public.aso_exam_has_pending_result(e.org_id, e.health_exam_id))
            and ("aso_deliveries"."kind" <> 'made_available' or e.origin <> 'examiner' or e.exam_fingerprint is null
              or e.exam_fingerprint = public.aso_exam_intrinsic_fingerprint(e.org_id, e.health_exam_id)))));