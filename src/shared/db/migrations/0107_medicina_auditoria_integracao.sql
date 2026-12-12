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
                and w.health_exam_id = e.health_exam_id and w.recorded_at > e.registered_at)))));--> statement-breakpoint
CREATE TABLE "fatigue_aggregate_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"program_id" uuid NOT NULL,
	"month" date NOT NULL,
	"version" integer NOT NULL,
	"rules_version" integer NOT NULL,
	"window_start" date NOT NULL,
	"window_end" date NOT NULL,
	"deadline" timestamp with time zone NOT NULL,
	"min_group_size" integer NOT NULL,
	"cohort_size" integer NOT NULL,
	"cohort_digest" text NOT NULL,
	"cells" jsonb NOT NULL,
	"published_by" text NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_fatigue_aggregate_publications_version" UNIQUE("org_id","program_id","month","version"),
	CONSTRAINT "ck_fatigue_aggregate_publications_version" CHECK ("fatigue_aggregate_publications"."version" > 0),
	CONSTRAINT "ck_fatigue_aggregate_publications_month" CHECK ("fatigue_aggregate_publications"."month" = date_trunc('month', "fatigue_aggregate_publications"."month")::date),
	CONSTRAINT "ck_fatigue_aggregate_publications_window" CHECK ("fatigue_aggregate_publications"."window_start" >= "fatigue_aggregate_publications"."month" and "fatigue_aggregate_publications"."window_end" >= "fatigue_aggregate_publications"."window_start" and "fatigue_aggregate_publications"."window_end" < ("fatigue_aggregate_publications"."month" + interval '1 month')::date),
	CONSTRAINT "ck_fatigue_aggregate_publications_min_group" CHECK ("fatigue_aggregate_publications"."min_group_size" between 3 and 1000)
);
--> statement-breakpoint
ALTER TABLE "fatigue_aggregate_publications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fatigue_aggregate_publications" ADD CONSTRAINT "fatigue_aggregate_publications_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fatigue_aggregate_publications" ADD CONSTRAINT "fk_fatigue_aggregate_publications_program" FOREIGN KEY ("program_id","org_id","company_id") REFERENCES "public"."fatigue_programs"("id","org_id","company_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "fatigue_aggregate_publications_isolation" ON "fatigue_aggregate_publications" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "fatigue_aggregate_publications_module_access" ON "fatigue_aggregate_publications" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "fatigue_aggregate_publications"."org_id" and cm.company_id = "fatigue_aggregate_publications"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "fatigue_aggregate_publications"."org_id" and cm.company_id = "fatigue_aggregate_publications"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "fatigue_aggregate_publications_office_read" ON "fatigue_aggregate_publications" AS RESTRICTIVE FOR SELECT TO "app_runtime" USING (exists (select 1 from public.org_memberships m
        where m.org_id = current_setting('app.current_org', true)
          and m.user_id = current_setting('app.current_actor', true)
          and m.role in ('owner','org:admin','collaborator','org:member')));--> statement-breakpoint
-- Custom (NOB-110, auditoria C-05): agregado publicado da fadiga. O app_runtime só lê (sem a
-- coorte: cohort_size e cohort_digest ficam fora do GRANT); a gravação é da função de publicação
-- (SECURITY DEFINER). Publicado é imutável: nenhum UPDATE, nem do owner (gatilho); nova publicação
-- do mês é nova versão.
REVOKE ALL ON public.fatigue_aggregate_publications FROM app_runtime;--> statement-breakpoint
GRANT SELECT (id, org_id, company_id, program_id, month, version, rules_version, window_start, window_end, deadline, min_group_size, cells, published_by, published_at) ON public.fatigue_aggregate_publications TO app_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.fatigue_aggregate_publications_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Agregado publicado do programa de fadiga é imutável: nova publicação cria nova versão.'
    USING ERRCODE = '23514', CONSTRAINT = 'fatigue_aggregate_publication_immutable';
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.fatigue_aggregate_publications_immutable() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER fatigue_aggregate_publications_immutable BEFORE UPDATE ON public.fatigue_aggregate_publications
  FOR EACH ROW EXECUTE FUNCTION public.fatigue_aggregate_publications_immutable();--> statement-breakpoint
-- Custom (NOB-110, auditoria C-05): coorte de um mês (um check-in por trabalhador: o último do mês
-- não substituído dentro do prazo, registrado até o prazo, com data na janela). Mesma regra da 0105.
-- Interna: sem EXECUTE para o app_runtime (só a função de publicação, como owner, a chama).
CREATE OR REPLACE FUNCTION public.fatigue_aggregate_cohort(p_org text, p_program uuid, p_from date,
  p_to date, p_deadline timestamptz)
RETURNS TABLE (checkin_id uuid, ges_id uuid)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT DISTINCT ON (c.employee_id) c.id, c.ges_id
    FROM public.fatigue_checkins c
   WHERE c.org_id = p_org AND c.program_id = p_program
     AND c.checkin_date BETWEEN p_from AND p_to
     AND c.recorded_at < p_deadline
     AND NOT EXISTS (SELECT 1 FROM public.fatigue_checkins s
                      WHERE s.org_id = c.org_id AND s.supersedes_id = c.id
                        AND s.recorded_at < p_deadline)
   ORDER BY c.employee_id, c.checkin_date DESC, c.recorded_at DESC, c.id DESC
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.fatigue_aggregate_cohort(text, uuid, date, date, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- Custom (NOB-110, auditoria C-05): células de uma coorte com o grupo mínimo dado. Regras de
-- supressão da 0105, versão 1 (as mesmas, só com janela, prazo e grupo mínimo explícitos). Interna.
CREATE OR REPLACE FUNCTION public.fatigue_aggregate_compute(p_org text, p_program uuid, p_from date,
  p_to date, p_deadline timestamptz, p_min_group integer)
RETURNS TABLE (cell_group text, cell_ges_id uuid, cell_question_id uuid, cell_status text,
  cell_workers integer, cell_yes integer, cell_no integer, cell_mean numeric, cell_median numeric,
  cell_buckets integer[])
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  WITH latest AS (
    SELECT co.checkin_id AS id, co.ges_id
      FROM public.fatigue_aggregate_cohort(p_org, p_program, p_from, p_to, p_deadline) co
  ), answer_values AS (
    SELECT l.ges_id, a.question_id, q.kind,
           CASE WHEN q.kind = 'yes_no' THEN (CASE WHEN a.value_bool THEN 1 ELSE 0 END)::numeric
                ELSE a.value_number END AS value
      FROM latest l
      JOIN public.fatigue_checkin_answers a ON a.checkin_id = l.id AND a.org_id = p_org
      JOIN public.fatigue_questions q ON q.id = a.question_id AND q.org_id = a.org_id
     WHERE q.kind <> 'free_text'
  ), bucketed AS (
    SELECT v.ges_id, v.question_id, v.kind, v.value,
           CASE WHEN v.kind = 'scale_0_10' THEN
                  CASE WHEN v.value < 3 THEN 1 WHEN v.value < 5 THEN 2 WHEN v.value < 7 THEN 3
                       WHEN v.value < 9 THEN 4 ELSE 5 END
                WHEN v.kind = 'hours' THEN
                  CASE WHEN v.value < 4 THEN 1 WHEN v.value < 6 THEN 2 WHEN v.value < 8 THEN 3
                       WHEN v.value < 10 THEN 4 WHEN v.value < 12 THEN 5 ELSE 6 END
           END AS bucket
      FROM answer_values v
  ), grouped AS (
    SELECT 'company'::text AS grp, NULL::uuid AS ges, b.question_id AS qid, b.kind, b.value, b.bucket
      FROM bucketed b
    UNION ALL
    SELECT CASE WHEN b.ges_id IS NULL THEN 'no_ges' ELSE 'ges' END, b.ges_id, b.question_id,
           b.kind, b.value, b.bucket
      FROM bucketed b
  ), cells AS (
    SELECT g.grp, g.ges, g.qid, g.kind,
           count(*)::int AS workers,
           count(*) FILTER (WHERE g.value = 1)::int AS n_yes,
           count(*) FILTER (WHERE g.value = 0)::int AS n_no,
           round(avg(g.value), 2) AS mean_value,
           round((percentile_cont(0.5) WITHIN GROUP (ORDER BY g.value::double precision))::numeric, 2)
             AS median_value,
           min(g.value) = max(g.value) AS homogeneous,
           count(DISTINCT g.bucket)::int AS used_buckets,
           CASE WHEN g.kind = 'scale_0_10' THEN
                  ARRAY[count(*) FILTER (WHERE g.bucket = 1), count(*) FILTER (WHERE g.bucket = 2),
                        count(*) FILTER (WHERE g.bucket = 3), count(*) FILTER (WHERE g.bucket = 4),
                        count(*) FILTER (WHERE g.bucket = 5)]::int[]
                ELSE
                  ARRAY[count(*) FILTER (WHERE g.bucket = 1), count(*) FILTER (WHERE g.bucket = 2),
                        count(*) FILTER (WHERE g.bucket = 3), count(*) FILTER (WHERE g.bucket = 4),
                        count(*) FILTER (WHERE g.bucket = 5), count(*) FILTER (WHERE g.bucket = 6)]::int[]
           END AS buckets
      FROM grouped g
     GROUP BY g.grp, g.ges, g.qid, g.kind
  ), flagged AS (
    SELECT c.*, c.workers >= p_min_group AS sufficient FROM cells c
  ), classified AS (
    SELECT f.*,
           CASE WHEN NOT f.sufficient THEN 'insufficient'
                WHEN f.grp <> 'company' AND EXISTS (
                  SELECT 1 FROM flagged o
                   WHERE o.qid = f.qid AND o.grp <> 'company' AND (NOT o.sufficient OR o.homogeneous))
                  THEN 'withheld'
                WHEN f.homogeneous THEN 'homogeneous'
                ELSE 'ok' END AS status,
           CASE WHEN f.grp = 'company' THEN f.used_buckets > 1
                ELSE NOT EXISTS (SELECT 1 FROM flagged o
                                  WHERE o.qid = f.qid AND o.grp <> 'company' AND o.used_buckets <= 1)
           END AS show_buckets
      FROM flagged f
  )
  SELECT c.grp, c.ges, c.qid, c.status,
         CASE WHEN c.status IN ('ok','homogeneous') THEN c.workers END,
         CASE WHEN c.status = 'ok' AND c.kind = 'yes_no' THEN c.n_yes END,
         CASE WHEN c.status = 'ok' AND c.kind = 'yes_no' THEN c.n_no END,
         CASE WHEN c.status = 'ok' AND c.kind <> 'yes_no' THEN c.mean_value END,
         CASE WHEN c.status = 'ok' AND c.kind <> 'yes_no' THEN c.median_value END,
         CASE WHEN c.status = 'ok' AND c.kind <> 'yes_no' AND c.show_buckets THEN c.buckets END
    FROM classified c
   WHERE c.grp = 'company' OR c.status <> 'insufficient'
  UNION ALL
  SELECT 'others', NULL::uuid, c.qid, 'insufficient', NULL::int, NULL::int, NULL::int,
         NULL::numeric, NULL::numeric, NULL::int[]
    FROM classified c
   WHERE c.grp <> 'company' AND c.status = 'insufficient'
   GROUP BY c.qid
  HAVING count(*) >= 2
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.fatigue_aggregate_compute(text, uuid, date, date, timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
-- Custom (NOB-110, auditoria C-05): agregados de mês fechado = o instantâneo publicado. Mesma
-- assinatura e mesmas conferências da 0105 (tenant da sessão, módulo, papel de escritório; mês
-- fechado; mês dentro do período na primeira publicação). Na primeira leitura do mês grava o
-- instantâneo (versão 1) com a janela, o prazo, o grupo mínimo e a coorte de hoje; nas seguintes,
-- devolve o instantâneo, nunca o recálculo. Versão das regras diferente da gravada: nova versão do
-- mês sobre a MESMA janela, o MESMO grupo mínimo e a MESMA coorte (coorte diferente → recusa). A
-- publicação trava o programa (FOR NO KEY UPDATE), serializando com a reconfiguração do período e
-- com check-ins (FOR SHARE). Agora VOLATILE (grava). Sem tenant na sessão: nada.
CREATE OR REPLACE FUNCTION public.fatigue_program_aggregate_cells(p_program_id uuid, p_month date)
RETURNS TABLE (cell_group text, cell_ges_id uuid, cell_question_id uuid, cell_status text,
  cell_workers integer, cell_yes integer, cell_no integer, cell_mean numeric, cell_median numeric,
  cell_buckets integer[])
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  c_rules CONSTANT integer := 1;
  v_org text := current_setting('app.current_org', true);
  v_actor text := current_setting('app.current_actor', true);
  m_start date := date_trunc('month', p_month)::date;
  m_end date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  prog record;
  pub record;
  coh record;
  v_from date;
  v_to date;
  v_deadline timestamptz;
  v_cells jsonb;
BEGIN
  IF coalesce(v_org, '') = '' OR coalesce(v_actor, '') = '' OR p_month IS NULL THEN
    RETURN;
  END IF;
  PERFORM 1 FROM public.fatigue_programs p
   WHERE p.id = p_program_id AND p.org_id = v_org
     AND EXISTS (SELECT 1 FROM public.company_modules cm
                  WHERE cm.org_id = p.org_id AND cm.company_id = p.company_id
                    AND cm.module = 'medicine' AND cm.enabled = true)
     AND EXISTS (SELECT 1 FROM public.org_memberships m
                  WHERE m.org_id = p.org_id AND m.user_id = v_actor
                    AND m.role IN ('owner','org:admin','collaborator','org:member'));
  IF NOT FOUND OR NOT ((now() AT TIME ZONE 'America/Sao_Paulo')::date > m_end + 5) THEN
    RETURN;
  END IF;
  SELECT x.* INTO pub FROM public.fatigue_aggregate_publications x
   WHERE x.org_id = v_org AND x.program_id = p_program_id AND x.month = m_start
   ORDER BY x.version DESC LIMIT 1;
  IF NOT FOUND OR pub.rules_version <> c_rules THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(
      'fatigue-aggregate-publication:' || v_org || ':' || p_program_id::text || ':' || m_start::text, 0));
    SELECT p.company_id, p.period_start, p.period_end, p.min_group_size INTO prog
      FROM public.fatigue_programs p
     WHERE p.id = p_program_id AND p.org_id = v_org
       FOR NO KEY UPDATE;
    SELECT x.* INTO pub FROM public.fatigue_aggregate_publications x
     WHERE x.org_id = v_org AND x.program_id = p_program_id AND x.month = m_start
     ORDER BY x.version DESC LIMIT 1;
    IF NOT FOUND THEN
      IF m_end < prog.period_start OR (prog.period_end IS NOT NULL AND m_start > prog.period_end) THEN
        RETURN;
      END IF;
      v_from := greatest(m_start, prog.period_start);
      v_to := least(m_end, coalesce(prog.period_end, m_end));
      v_deadline := ((m_end + 6)::timestamp AT TIME ZONE 'America/Sao_Paulo');
      SELECT count(*)::int AS n,
             encode(sha256(convert_to(coalesce(string_agg(co.checkin_id::text, ',' ORDER BY co.checkin_id::text), ''), 'UTF8')), 'hex') AS digest
        INTO coh
        FROM public.fatigue_aggregate_cohort(v_org, p_program_id, v_from, v_to, v_deadline) co;
      SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) INTO v_cells
        FROM public.fatigue_aggregate_compute(v_org, p_program_id, v_from, v_to, v_deadline,
                                              prog.min_group_size) c;
      INSERT INTO public.fatigue_aggregate_publications (org_id, company_id, program_id, month,
        version, rules_version, window_start, window_end, deadline, min_group_size, cohort_size,
        cohort_digest, cells, published_by)
      VALUES (v_org, prog.company_id, p_program_id, m_start, 1, c_rules, v_from, v_to, v_deadline,
        prog.min_group_size, coh.n, coh.digest, v_cells, v_actor)
      RETURNING * INTO pub;
    ELSIF pub.rules_version <> c_rules THEN
      SELECT count(*)::int AS n,
             encode(sha256(convert_to(coalesce(string_agg(co.checkin_id::text, ',' ORDER BY co.checkin_id::text), ''), 'UTF8')), 'hex') AS digest
        INTO coh
        FROM public.fatigue_aggregate_cohort(v_org, p_program_id, pub.window_start, pub.window_end,
                                             pub.deadline) co;
      IF coh.digest <> pub.cohort_digest THEN
        RAISE EXCEPTION 'A coorte do agregado publicado mudou: a nova versão não é publicada.'
          USING ERRCODE = '23514', CONSTRAINT = 'fatigue_aggregate_cohort_changed';
      END IF;
      SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) INTO v_cells
        FROM public.fatigue_aggregate_compute(v_org, p_program_id, pub.window_start, pub.window_end,
                                              pub.deadline, pub.min_group_size) c;
      INSERT INTO public.fatigue_aggregate_publications (org_id, company_id, program_id, month,
        version, rules_version, window_start, window_end, deadline, min_group_size, cohort_size,
        cohort_digest, cells, published_by)
      VALUES (v_org, pub.company_id, p_program_id, m_start, pub.version + 1, c_rules, pub.window_start,
        pub.window_end, pub.deadline, pub.min_group_size, coh.n, coh.digest, v_cells, v_actor)
      RETURNING * INTO pub;
    END IF;
  END IF;
  RETURN QUERY
    SELECT x.cell_group, x.cell_ges_id, x.cell_question_id, x.cell_status, x.cell_workers,
           x.cell_yes, x.cell_no, x.cell_mean, x.cell_median, x.cell_buckets
      FROM jsonb_to_recordset(pub.cells) AS x(cell_group text, cell_ges_id uuid,
        cell_question_id uuid, cell_status text, cell_workers integer, cell_yes integer,
        cell_no integer, cell_mean numeric, cell_median numeric, cell_buckets integer[]);
END
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.fatigue_program_aggregate_cells(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.fatigue_program_aggregate_cells(uuid, date) TO app_runtime;--> statement-breakpoint
-- Custom (NOB-110, auditoria C-05): o dia cai num mês com agregado publicado do programa? Usada
-- pelos gatilhos quando quem grava é o app_runtime (a publicação pode não estar visível para ele
-- pela RLS de leitura). SECURITY DEFINER: só responde no tenant da sessão (sem tenant ou outro
-- tenant → recusa, auditoria M-01).
CREATE OR REPLACE FUNCTION public.fatigue_month_published(p_org text, p_program uuid, p_day date)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF coalesce(current_setting('app.current_org', true), '') = ''
     OR p_org IS DISTINCT FROM current_setting('app.current_org', true) THEN
    RAISE EXCEPTION 'Consulta de agregado publicado só no tenant da sessão.' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.fatigue_aggregate_publications pub
                  WHERE pub.org_id = p_org AND pub.program_id = p_program
                    AND pub.month = date_trunc('month', p_day)::date);
END
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.fatigue_month_published(text, uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.fatigue_month_published(text, uuid, date) TO app_runtime;--> statement-breakpoint
-- Custom (NOB-110, auditoria C-05): a mudança de período altera a janela de algum mês publicado?
-- (Janela do mês = mês ∩ período do programa.) Mesmas regras de tenant da anterior.
CREATE OR REPLACE FUNCTION public.fatigue_published_window_changed(p_org text, p_program uuid,
  p_start date, p_end date)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF coalesce(current_setting('app.current_org', true), '') = ''
     OR p_org IS DISTINCT FROM current_setting('app.current_org', true) THEN
    RAISE EXCEPTION 'Consulta de agregado publicado só no tenant da sessão.' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.fatigue_aggregate_publications pub
     WHERE pub.org_id = p_org AND pub.program_id = p_program
       AND (greatest(pub.month, p_start) IS DISTINCT FROM pub.window_start
         OR least((pub.month + interval '1 month' - interval '1 day')::date,
                  coalesce(p_end, (pub.month + interval '1 month' - interval '1 day')::date))
            IS DISTINCT FROM pub.window_end));
END
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.fatigue_published_window_changed(text, uuid, date, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.fatigue_published_window_changed(text, uuid, date, date) TO app_runtime;--> statement-breakpoint
-- Custom (NOB-110, auditoria C-05): depois da publicação, o período do programa não muda a janela
-- de nenhum mês publicado (o owner também passa por aqui; o app_runtime consulta pela função).
CREATE OR REPLACE FUNCTION public.fatigue_programs_published_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  changed boolean;
BEGIN
  IF (NEW.period_start, NEW.period_end) IS NOT DISTINCT FROM (OLD.period_start, OLD.period_end) THEN
    RETURN NEW;
  END IF;
  IF current_user = 'app_runtime' THEN
    changed := public.fatigue_published_window_changed(NEW.org_id, NEW.id, NEW.period_start, NEW.period_end);
  ELSE
    changed := EXISTS (
      SELECT 1 FROM public.fatigue_aggregate_publications pub
       WHERE pub.org_id = NEW.org_id AND pub.program_id = NEW.id
         AND (greatest(pub.month, NEW.period_start) IS DISTINCT FROM pub.window_start
           OR least((pub.month + interval '1 month' - interval '1 day')::date,
                    coalesce(NEW.period_end, (pub.month + interval '1 month' - interval '1 day')::date))
              IS DISTINCT FROM pub.window_end));
  END IF;
  IF changed THEN
    RAISE EXCEPTION 'O período do programa não muda a janela de mês com agregado publicado.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_programs_published_window';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.fatigue_programs_published_guard() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS fatigue_programs_published_guard ON public.fatigue_programs;--> statement-breakpoint
CREATE TRIGGER fatigue_programs_published_guard BEFORE UPDATE ON public.fatigue_programs
  FOR EACH ROW EXECUTE FUNCTION public.fatigue_programs_published_guard();--> statement-breakpoint
-- Custom (NOB-110, auditoria M-01/C-15): a trava do check-in (SECURITY DEFINER, EXECUTE para o
-- app_runtime) recusa sessão sem tenant (app.current_org ausente ou vazio) e org diferente do
-- tenant da sessão, em vez de travar linhas de qualquer org. O gatilho do check-in só a chama
-- quando quem grava é o app_runtime (o owner trava direto, sem a função).
CREATE OR REPLACE FUNCTION public.fatigue_checkin_lock(p_org_id text, p_program_id uuid, p_version_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('app.current_org', true), '') = ''
     OR p_org_id IS DISTINCT FROM current_setting('app.current_org', true) THEN
    RAISE EXCEPTION 'Trava do check-in de fadiga só no tenant da sessão.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.fatigue_questionnaire_versions v
    WHERE v.id = p_version_id AND v.org_id = p_org_id FOR SHARE;
  PERFORM 1 FROM public.fatigue_programs p
    WHERE p.id = p_program_id AND p.org_id = p_org_id FOR SHARE;
END $$;--> statement-breakpoint
-- Custom (NOB-110, auditoria M-01): irmã SECURITY DEFINER com EXECUTE para o app_runtime. Antes
-- respondia falso fora do tenant (e, com org e tenant vazios, poderia responder); agora recusa
-- (42501) sessão sem tenant ou org diferente do tenant da sessão. Só o gatilho de exclusão de
-- exame do app_runtime a chama, sempre com a org da linha (que a RLS já igualou ao tenant).
CREATE OR REPLACE FUNCTION public.health_exam_is_active_reuse_source(p_org text, p_exam uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF coalesce(current_setting('app.current_org', true), '') = ''
     OR p_org IS DISTINCT FROM current_setting('app.current_org', true) THEN
    RAISE EXCEPTION 'Consulta de aproveitamento só no tenant da sessão.' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.aso_procedure_reuses r
                   JOIN public.health_exam_procedures p
                     ON p.id = r.source_procedure_id AND p.org_id = r.org_id
                  WHERE r.org_id = p_org AND p.org_id = p_org AND p.health_exam_id = p_exam
                    AND r.action = 'accepted'
                    AND NOT EXISTS (SELECT 1 FROM public.aso_procedure_reuses v
                                     WHERE v.org_id = r.org_id AND v.revokes_id = r.id));
END
$fn$;--> statement-breakpoint
-- Custom (NOB-110, auditoria C-05): gatilho do check-in da 0105 + recusa de check-in novo (ou
-- correção) com data em mês com agregado publicado, e de correção que substitui check-in de mês
-- publicado. Respostas só nascem com o check-in na mesma transação (policy da 0105); UPDATE e
-- DELETE de check-ins e respostas não têm GRANT para o app_runtime.
CREATE OR REPLACE FUNCTION public.fatigue_checkins_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  prog record;
  ver record;
  emp record;
  prev record;
  prev_date date;
  published boolean;
BEGIN
  IF NEW.channel = 'worker_portal' THEN
    RAISE EXCEPTION 'Portal do trabalhador indisponível (NOB-122/123).'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_worker_portal_unavailable';
  END IF;
  NEW.recorded_at := now();
  -- M-01: o app_runtime trava pela função (tenant da sessão obrigatório); o owner trava direto.
  IF current_user = 'app_runtime' THEN
    PERFORM public.fatigue_checkin_lock(NEW.org_id, NEW.program_id, NEW.version_id);
  ELSE
    PERFORM 1 FROM public.fatigue_questionnaire_versions v
      WHERE v.id = NEW.version_id AND v.org_id = NEW.org_id FOR SHARE;
    PERFORM 1 FROM public.fatigue_programs p
      WHERE p.id = NEW.program_id AND p.org_id = NEW.org_id FOR SHARE;
  END IF;
  SELECT p.enabled, p.scope, p.target_ges_ids, p.period_start, p.period_end INTO prog
    FROM public.fatigue_programs p
   WHERE p.id = NEW.program_id AND p.org_id = NEW.org_id AND p.company_id = NEW.company_id;
  IF NOT FOUND OR NOT prog.enabled THEN
    RAISE EXCEPTION 'Programa de fadiga desligado ou inexistente: check-in não registrado.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_program_enabled';
  END IF;
  SELECT v.status, v.version INTO ver
    FROM public.fatigue_questionnaire_versions v
   WHERE v.id = NEW.version_id AND v.org_id = NEW.org_id AND v.program_id = NEW.program_id;
  IF NOT FOUND OR ver.status <> 'published' OR EXISTS (
       SELECT 1 FROM public.fatigue_questionnaire_versions n
        WHERE n.org_id = NEW.org_id AND n.program_id = NEW.program_id
          AND n.status = 'published' AND n.version > ver.version) THEN
    RAISE EXCEPTION 'O check-in usa a versão publicada vigente do questionário.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_current_version';
  END IF;
  IF NEW.checkin_date < prog.period_start
     OR (prog.period_end IS NOT NULL AND NEW.checkin_date > prog.period_end)
     OR NEW.checkin_date > (now() at time zone 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'Data do check-in fora do período do programa ou no futuro.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_period';
  END IF;
  SELECT e.company_id, e.ges_id INTO emp
    FROM public.employees e
   WHERE e.id = NEW.employee_id AND e.org_id = NEW.org_id;
  IF NOT FOUND OR emp.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'Funcionário não pertence à empresa do programa.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_employee';
  END IF;
  IF prog.scope = 'ges' AND (emp.ges_id IS NULL OR NOT (emp.ges_id = ANY (prog.target_ges_ids))) THEN
    RAISE EXCEPTION 'Funcionário fora do público-alvo do programa.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_scope';
  END IF;
  NEW.ges_id := emp.ges_id;
  IF NEW.supersedes_id IS NOT NULL THEN
    SELECT c.employee_id, c.program_id, c.checkin_date INTO prev
      FROM public.fatigue_checkins c
     WHERE c.id = NEW.supersedes_id AND c.org_id = NEW.org_id;
    IF NOT FOUND OR prev.employee_id <> NEW.employee_id OR prev.program_id <> NEW.program_id THEN
      RAISE EXCEPTION 'A correção substitui um check-in do mesmo trabalhador no mesmo programa.'
        USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_supersedes_scope';
    END IF;
    prev_date := prev.checkin_date;
  END IF;
  IF current_user = 'app_runtime' THEN
    published := public.fatigue_month_published(NEW.org_id, NEW.program_id, NEW.checkin_date)
      OR (prev_date IS NOT NULL
          AND public.fatigue_month_published(NEW.org_id, NEW.program_id, prev_date));
  ELSE
    published := EXISTS (
      SELECT 1 FROM public.fatigue_aggregate_publications pub
       WHERE pub.org_id = NEW.org_id AND pub.program_id = NEW.program_id
         AND (pub.month = date_trunc('month', NEW.checkin_date)::date
           OR pub.month = date_trunc('month', prev_date)::date));
  END IF;
  IF published THEN
    RAISE EXCEPTION 'O mês do check-in já tem agregado publicado: check-in ou correção nesse mês não é registrado.'
      USING ERRCODE = '23514', CONSTRAINT = 'fatigue_checkins_published_month';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Custom (NOB-110, auditoria M-03/C-14): FK por org do funcionário nas tabelas da Medicina. Alvo:
-- unicidade (id, org_id) de employees (id já é PK, então nunca falha).
ALTER TABLE "employees" ADD CONSTRAINT "uq_employees_id_org" UNIQUE("id","org_id");--> statement-breakpoint
-- Diagnóstico antes da constraint (nenhuma linha legada é apagada nem alterada): conta as linhas
-- cujo funcionário é de outra org. Sem violação, a FK composta entra validada e a simples sai. Com
-- violação, a composta entra NOT VALID (vale para linhas novas), a simples fica (o funcionário
-- referenciado continua existindo) e um NOTICE dá a contagem; o VALIDATE nunca é forçado. Consulta
-- de diagnóstico para o operador, sem efeito colateral:
--   select 'employee_chronic_conditions' as tabela, count(*) from employee_chronic_conditions c
--     join employees e on e.id = c.employee_id where e.org_id <> c.org_id
--   union all
--   select 'fatigue_checkins', count(*) from fatigue_checkins f
--     join employees e on e.id = f.employee_id where e.org_id <> f.org_id
--   union all
--   select 'employee_chronic_conditions (empresa)', count(*) from employee_chronic_conditions c
--     join employees e on e.id = c.employee_id and e.org_id = c.org_id
--    where e.company_id <> c.company_id and not exists (select 1 from health_exams h
--      where h.org_id = c.org_id and h.company_id = c.company_id and h.employee_id = c.employee_id);
-- Depois de tratar as linhas apontadas, o VALIDATE CONSTRAINT e a remoção da FK simples são passos
-- manuais e conscientes.
DO $$
DECLARE
  bad_chronic bigint;
  bad_fatigue bigint;
  bad_company bigint;
BEGIN
  SELECT count(*) INTO bad_chronic FROM public.employee_chronic_conditions c
    JOIN public.employees e ON e.id = c.employee_id WHERE e.org_id <> c.org_id;
  SELECT count(*) INTO bad_fatigue FROM public.fatigue_checkins f
    JOIN public.employees e ON e.id = f.employee_id WHERE e.org_id <> f.org_id;
  SELECT count(*) INTO bad_company FROM public.employee_chronic_conditions c
    JOIN public.employees e ON e.id = c.employee_id AND e.org_id = c.org_id
   WHERE e.company_id <> c.company_id
     AND NOT EXISTS (SELECT 1 FROM public.health_exams h
                      WHERE h.org_id = c.org_id AND h.company_id = c.company_id
                        AND h.employee_id = c.employee_id);
  IF bad_chronic = 0 THEN
    ALTER TABLE public.employee_chronic_conditions ADD CONSTRAINT fk_employee_chronic_conditions_employee_org
      FOREIGN KEY (employee_id, org_id) REFERENCES public.employees(id, org_id) ON DELETE RESTRICT;
    ALTER TABLE public.employee_chronic_conditions DROP CONSTRAINT fk_employee_chronic_conditions_employee;
  ELSE
    ALTER TABLE public.employee_chronic_conditions ADD CONSTRAINT fk_employee_chronic_conditions_employee_org
      FOREIGN KEY (employee_id, org_id) REFERENCES public.employees(id, org_id) ON DELETE RESTRICT NOT VALID;
    RAISE NOTICE 'M-03: % condição(ões) crônica(s) com funcionário de outra org; FK composta NOT VALID.', bad_chronic;
  END IF;
  IF bad_fatigue = 0 THEN
    ALTER TABLE public.fatigue_checkins ADD CONSTRAINT fk_fatigue_checkins_employee_org
      FOREIGN KEY (employee_id, org_id) REFERENCES public.employees(id, org_id) ON DELETE RESTRICT;
    ALTER TABLE public.fatigue_checkins DROP CONSTRAINT fk_fatigue_checkins_employee;
  ELSE
    ALTER TABLE public.fatigue_checkins ADD CONSTRAINT fk_fatigue_checkins_employee_org
      FOREIGN KEY (employee_id, org_id) REFERENCES public.employees(id, org_id) ON DELETE RESTRICT NOT VALID;
    RAISE NOTICE 'M-03: % check-in(s) de fadiga com funcionário de outra org; FK composta NOT VALID.', bad_fatigue;
  END IF;
  IF bad_company > 0 THEN
    RAISE NOTICE 'M-03/C-14: % condição(ões) crônica(s) com funcionário de outra empresa (legado, não alterado).', bad_company;
  END IF;
END $$;--> statement-breakpoint
-- Custom (NOB-110, auditoria C-14): coerência funcionário × empresa da condição crônica. O ramo do
-- coordenador da policy confere só a designação na empresa; o banco aceitava trabalhador de outra
-- empresa da mesma org. Vale o funcionário que está hoje na empresa ou que tem exame nela (o ramo
-- do examinador já exige esse exame). A consulta do app_runtime passa por esta função (tenant da
-- sessão obrigatório; o funcionário pode estar fora do escopo de leitura do médico).
CREATE OR REPLACE FUNCTION public.chronic_condition_employee_in_company(p_org text, p_company uuid, p_employee uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF coalesce(current_setting('app.current_org', true), '') = ''
     OR p_org IS DISTINCT FROM current_setting('app.current_org', true) THEN
    RAISE EXCEPTION 'Consulta de funcionário só no tenant da sessão.' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.employees e
                  WHERE e.id = p_employee AND e.org_id = p_org AND e.company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.health_exams h
                  WHERE h.org_id = p_org AND h.company_id = p_company AND h.employee_id = p_employee);
END
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.chronic_condition_employee_in_company(text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.chronic_condition_employee_in_company(text, uuid, uuid) TO app_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.employee_chronic_conditions_employee_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  ok boolean;
BEGIN
  IF current_user = 'app_runtime' THEN
    -- Outro tenant: a RLS recusa depois; aqui não se consulta nada fora do tenant da sessão.
    IF NEW.org_id IS DISTINCT FROM current_setting('app.current_org', true) THEN
      RETURN NEW;
    END IF;
    ok := public.chronic_condition_employee_in_company(NEW.org_id, NEW.company_id, NEW.employee_id);
  ELSE
    ok := EXISTS (SELECT 1 FROM public.employees e
                   WHERE e.id = NEW.employee_id AND e.org_id = NEW.org_id AND e.company_id = NEW.company_id)
       OR EXISTS (SELECT 1 FROM public.health_exams h
                   WHERE h.org_id = NEW.org_id AND h.company_id = NEW.company_id
                     AND h.employee_id = NEW.employee_id);
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'O trabalhador não é da empresa da condição crônica (nem tem exame nela).'
      USING ERRCODE = '23514', CONSTRAINT = 'employee_chronic_conditions_employee_company';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.employee_chronic_conditions_employee_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER employee_chronic_conditions_employee_guard
  BEFORE INSERT OR UPDATE OF employee_id, company_id, org_id ON public.employee_chronic_conditions
  FOR EACH ROW EXECUTE FUNCTION public.employee_chronic_conditions_employee_guard();
--> statement-breakpoint
-- Custom (NOB-110, auditoria C-17/M-07): mesma regra da 0097, agora com search_path fixo (era a
-- única função nova sem ele). Segue SECURITY INVOKER: só lê a própria tabela, que a policy de
-- INSERT não pode consultar (recursão de RLS).
CREATE OR REPLACE FUNCTION public.aso_procedure_waivers_revoke_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.action = 'revoked' AND NOT EXISTS (
    SELECT 1 FROM public.aso_procedure_waivers w
    WHERE w.id = NEW.revokes_id AND w.org_id = NEW.org_id AND w.health_exam_id = NEW.health_exam_id
      AND w.action = 'waived' AND w.procedure_code = NEW.procedure_code
      AND w.other_description IS NOT DISTINCT FROM NEW.other_description
  ) THEN
    RAISE EXCEPTION 'A revogação precisa apontar uma dispensa do mesmo procedimento no mesmo exame.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;