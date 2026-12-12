-- Custom (NOB-110, auditoria M-02): a impressão digital intrínseca v1 (0106) convertia a data do
-- exame com ::text, que segue o DateStyle da sessão. Fixar o DateStyle da função ('ISO, MDY', o
-- padrão do servidor com que a 0106 calculou e gravou as impressões existentes) torna a v1
-- determinística sem recalcular nada: os ASOs registrados com a v1 continuam comparados pela regra
-- deles. Nenhuma impressão histórica é reescrita.
ALTER FUNCTION public.aso_exam_intrinsic_fingerprint(text, uuid) SET datestyle = 'ISO, MDY';
--> statement-breakpoint
ALTER FUNCTION public.aso_exam_intrinsic_fingerprint(text, uuid) SET timezone = 'UTC';
--> statement-breakpoint
-- Custom (NOB-110, auditoria M-02): impressão digital intrínseca v2, independente da sessão: data
-- com to_char('YYYY-MM-DD'), DateStyle e fuso fixos na função (ISO, UTC). Mesmos fatos da v1 (tipo,
-- data, modalidade, examinador, aptidão, conclusões do examinador, aptidões específicas e trocas de
-- examinador, complementares e aproveitamentos). ASO do fluxo A registrado a partir da 0107 grava a
-- v2 com exam_fingerprint_version = 2. Pela auditoria C-10, a v2 inclui também as dispensas e
-- revogações e, havendo dispensa, a data de desligamento: dispensa revogada (ou que perde efeito)
-- depois da assinatura desatualiza o ASO. SECURITY INVOKER: lê com a RLS de quem consulta.
CREATE OR REPLACE FUNCTION public.aso_exam_intrinsic_fingerprint_v2(p_org text, p_exam uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
SET datestyle = 'ISO, MDY'
SET timezone = 'UTC'
AS $fn$
  SELECT encode(sha256(convert_to(
           'v2|' || coalesce(string_agg(item, '|' ORDER BY item COLLATE "C"), ''), 'UTF8')), 'hex')
    FROM (
      SELECT 'e:' || h.exam_type::text || ':' || to_char(h.performed_at, 'YYYY-MM-DD') || ':'
             || coalesce(h.clinical_exam_modality, '-') || ':' || coalesce(h.doctor_id::text, '-')
             || ':' || h.aptitude::text AS item
        FROM public.health_exams h
       WHERE h.org_id = p_org AND h.id = p_exam
      UNION ALL
      SELECT 'c:' || c.id::text || ':' || c.conclusion || ':' || c.recorded_aptitude || ':'
             || c.examiner_medico_id::text
        FROM public.aso_examiner_conclusions c
       WHERE c.org_id = p_org AND c.health_exam_id = p_exam
      UNION ALL
      SELECT 'a:' || a.id::text || ':' || a.activity_code || ':' || a.result || ':'
             || a.recorded_by_medico_id::text
        FROM public.health_exam_specific_aptitudes a
       WHERE a.org_id = p_org AND a.health_exam_id = p_exam
      UNION ALL
      SELECT 'x:' || ev.id::text
        FROM public.health_exam_specific_aptitude_events ev
       WHERE ev.org_id = p_org AND ev.health_exam_id = p_exam AND ev.kind = 'examiner_changed'
      UNION ALL
      SELECT 'f:' || public.aso_exam_review_fingerprint(p_org, p_exam)
      -- C-10: dispensas e revogações (todas as linhas, só inclusão) e, havendo dispensa, a data de
      -- desligamento do trabalhador (referência da janela do Anexo II 4.1.1).
      UNION ALL
      SELECT 'w:' || w.id::text || ':' || w.action || ':' || w.procedure_code || ':'
             || coalesce(w.other_description, '-') || ':' || coalesce(w.reason_category, '-') || ':'
             || coalesce(w.normative_ref, '-') || ':' || coalesce(w.revokes_id::text, '-')
        FROM public.aso_procedure_waivers w
       WHERE w.org_id = p_org AND w.health_exam_id = p_exam
      UNION ALL
      SELECT 'd:' || coalesce(to_char(emp.dismissal_date, 'YYYY-MM-DD'), '-')
        FROM public.health_exams h
        JOIN public.employees emp ON emp.id = h.employee_id AND emp.org_id = h.org_id
       WHERE h.org_id = p_org AND h.id = p_exam
         AND EXISTS (SELECT 1 FROM public.aso_procedure_waivers w2
                      WHERE w2.org_id = p_org AND w2.health_exam_id = p_exam)
    ) items
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_exam_intrinsic_fingerprint_v2(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_exam_intrinsic_fingerprint_v2(text, uuid) TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, auditoria M-02): impressão de hoje pela regra da versão gravada no ASO. NULL na
-- versão = v1 (ASO registrado até a 0106, inclusive os que receberam na 0106 a impressão do dia).
-- Versão desconhecida devolve NULL: não verificável, a comparação falha (lado seguro).
CREATE OR REPLACE FUNCTION public.aso_exam_intrinsic_fingerprint_at(
  p_org text, p_exam uuid, p_version smallint)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT CASE coalesce(p_version, 1)
    WHEN 1 THEN public.aso_exam_intrinsic_fingerprint(p_org, p_exam)
    WHEN 2 THEN public.aso_exam_intrinsic_fingerprint_v2(p_org, p_exam)
    ELSE NULL
  END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_exam_intrinsic_fingerprint_at(text, uuid, smallint) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_exam_intrinsic_fingerprint_at(text, uuid, smallint) TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, auditoria M-02): o registro do fluxo A grava a v2 e a versão. O cliente não
-- escolhe (valores enviados são sobrescritos); fluxo B fica NULL nas duas colunas.
CREATE OR REPLACE FUNCTION public.aso_signed_exam_fingerprint() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.origin = 'examiner' THEN
    NEW.exam_fingerprint := public.aso_exam_intrinsic_fingerprint_v2(NEW.org_id, NEW.health_exam_id);
    NEW.exam_fingerprint_version := 2;
  ELSE
    NEW.exam_fingerprint := NULL;
    NEW.exam_fingerprint_version := NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Custom (NOB-110, auditoria 12/12, C-02 e C-09; criada antes dos gatilhos que a usam): problema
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
    WHEN h.id IS NULL THEN NULL
    -- C-09: o fluxo A exige médico examinador (profissão médico) no exame.
    WHEN h.doctor_id IS NULL OR m.id IS NULL OR m.profession <> 'physician'
      THEN 'O exame precisa de médico examinador com profissão médico (CRM) para a prévia, a confirmação e o ASO assinado pelo examinador.'
    -- C-09: exame clínico presencial (CFM Res. 2.323/2022 art. 6º I); legado sem modalidade não passa.
    WHEN h.clinical_exam_modality IS DISTINCT FROM 'in_person'
      THEN 'O exame clínico precisa ser presencial (modalidade informada no exame) para a prévia, a confirmação e o ASO assinado pelo examinador.'
    -- C-02: resultado pendente registrado (previsto ou não) ou aproveitado.
    WHEN public.aso_exam_has_pending_result(p_org, p_exam)
      THEN 'O ASO está pendente: há complementar registrado neste exame (ou aproveitado de exame anterior) com resultado pendente. Atualize a situação do resultado para disponível; se o registro foi feito por engano, exclua-o antes da assinatura do ASO.'
    ELSE NULL
  END
  FROM (SELECT p_exam AS exam_id) x
  LEFT JOIN public.health_exams h ON h.id = x.exam_id AND h.org_id = p_org
  LEFT JOIN public.medicos m ON m.id = h.doctor_id AND m.org_id = h.org_id
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_exam_examiner_prerequisite_problem(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_exam_examiner_prerequisite_problem(text, uuid) TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, auditoria C-09): integridade da prévia e conclusão do profissional competente no
-- ASO assinado pelo examinador. A prévia referida é a ÚLTIMA versão do exame e traz a mesma
-- conclusão; a conclusão é a aptidão registrada (apto/inapto) ou, no "apto com restrição", a
-- confirmação mais recente do examinador ATUAL do exame (MED-01). NULL = sem problema.
CREATE OR REPLACE FUNCTION public.aso_signed_examiner_document_problem(
  p_org text, p_exam uuid, p_preview uuid, p_conclusion text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT CASE
    WHEN d.id IS NULL
      THEN 'A prévia do ASO não pertence a este exame.'
    WHEN EXISTS (SELECT 1 FROM public.aso_documents n
      WHERE n.org_id = d.org_id AND n.health_exam_id = d.health_exam_id AND n.version > d.version)
      THEN 'A prévia referida não é a última gerada para o exame: assine a prévia mais recente.'
    WHEN d.content -> 'conclusion' ->> 'result' IS DISTINCT FROM p_conclusion
      THEN 'A conclusão informada não é a da prévia assinada.'
    WHEN h.aptitude::text IN ('fit', 'unfit') AND h.aptitude::text <> p_conclusion
      THEN 'A conclusão informada não é a aptidão registrada no exame.'
    WHEN h.aptitude::text = 'fit_with_restrictions' AND (
      SELECT c.conclusion FROM public.aso_examiner_conclusions c
        WHERE c.org_id = h.org_id AND c.health_exam_id = h.id AND c.examiner_medico_id = h.doctor_id
          AND c.recorded_aptitude = 'fit_with_restrictions'
        ORDER BY c.confirmed_at DESC, c.id DESC LIMIT 1) IS DISTINCT FROM p_conclusion
      THEN 'Apto com restrição: a conclusão precisa ser a confirmada pelo médico examinador do exame, pela conta dele.'
    ELSE NULL
  END
  FROM public.health_exams h
  LEFT JOIN public.aso_documents d ON d.id = p_preview AND d.org_id = h.org_id AND d.health_exam_id = h.id
  WHERE h.org_id = p_org AND h.id = p_exam
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_signed_examiner_document_problem(text, uuid, uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_signed_examiner_document_problem(text, uuid, uuid, text) TO app_runtime;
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
  -- Autorização primeiro: linha que a policy de INSERT recusaria (autor, exame/empresa, examinador
  -- vinculado e verificado) segue para a RLS, que responde 42501 — a pendência clínica só é
  -- apurada para quem pode gravar (o gatilho BEFORE roda antes do WITH CHECK).
  IF TG_TABLE_NAME = 'aso_documents' THEN
    IF NEW.generated_by IS DISTINCT FROM current_setting('app.current_actor', true)
      OR NOT EXISTS (SELECT 1 FROM public.health_exams h WHERE h.id = NEW.health_exam_id
        AND h.org_id = NEW.org_id AND h.company_id = NEW.company_id AND h.doctor_id IS NOT NULL) THEN
      RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME = 'aso_examiner_conclusions' THEN
    IF NEW.confirmed_by IS DISTINCT FROM current_setting('app.current_actor', true)
      OR NOT EXISTS (SELECT 1 FROM public.health_exams h WHERE h.id = NEW.health_exam_id
        AND h.org_id = NEW.org_id AND h.company_id = NEW.company_id
        AND h.doctor_id = NEW.examiner_medico_id
        AND h.doctor_id IN (SELECT public.actor_clinical_medico_ids(h.org_id))) THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.registered_by IS DISTINCT FROM current_setting('app.current_actor', true)
      OR NOT EXISTS (SELECT 1 FROM public.health_exams h WHERE h.id = NEW.health_exam_id
        AND h.org_id = NEW.org_id AND h.company_id = NEW.company_id
        AND h.doctor_id IN (SELECT public.actor_clinical_medico_ids(h.org_id))) THEN
      RETURN NEW;
    END IF;
  END IF;
  problem := public.aso_exam_examiner_prerequisite_problem(NEW.org_id, NEW.health_exam_id);
  IF problem IS NULL AND TG_TABLE_NAME = 'aso_signed_documents' THEN
    problem := public.aso_signed_examiner_document_problem(NEW.org_id, NEW.health_exam_id,
      NEW.preview_document_id, NEW.conclusion);
  END IF;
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
ALTER TABLE "aso_signed_documents" ADD COLUMN "exam_fingerprint_version" smallint;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD CONSTRAINT "ck_aso_signed_fingerprint_version" CHECK ("aso_signed_documents"."exam_fingerprint_version" is null or ("aso_signed_documents"."exam_fingerprint_version" = 2 and "aso_signed_documents"."exam_fingerprint" is not null));--> statement-breakpoint
ALTER POLICY "aso_deliveries_insert" ON "aso_deliveries" TO app_runtime WITH CHECK ("aso_deliveries"."recorded_by" = current_setting('app.current_actor', true)
        and exists (select 1 from public.org_memberships om where om.org_id = "aso_deliveries"."org_id"
          and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member'))
        and exists (select 1 from public.health_exams h where h.id = "aso_deliveries"."health_exam_id" and h.org_id = "aso_deliveries"."org_id"
          and h.company_id = "aso_deliveries"."company_id" and h.employee_id = "aso_deliveries"."employee_id")
        and exists (select 1 from public.aso_signed_documents s where s.id = "aso_deliveries"."signed_document_id" and s.org_id = "aso_deliveries"."org_id"
          and s.health_exam_id = "aso_deliveries"."health_exam_id" and s.file_sha256 = "aso_deliveries"."document_sha256")
        and ("aso_deliveries"."kind" = 'voided' or not exists (select 1 from public.aso_signed_documents r
          where r.org_id = "aso_deliveries"."org_id" and r.replaces_id = "aso_deliveries"."signed_document_id"))
        and ("aso_deliveries"."kind" <> 'made_available' or exists (select 1 from public.aso_signed_documents e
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
              or e.exam_fingerprint = public.aso_exam_intrinsic_fingerprint_at(e.org_id, e.health_exam_id,
                e.exam_fingerprint_version))
            and ("aso_deliveries"."kind" <> 'made_available' or e.origin <> 'examiner' or e.exam_fingerprint_version is not null
              or not exists (select 1 from public.aso_procedure_waivers w where w.org_id = e.org_id
                and w.health_exam_id = e.health_exam_id and w.recorded_at > e.registered_at)))));