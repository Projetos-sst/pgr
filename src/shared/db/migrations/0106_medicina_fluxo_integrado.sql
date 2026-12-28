ALTER TABLE "aso_external_releases" ADD COLUMN "reviewed_fingerprint" text;--> statement-breakpoint
ALTER TABLE "aso_signed_documents" ADD COLUMN "exam_fingerprint" text;--> statement-breakpoint
ALTER TABLE "esocial_events" ADD COLUMN "input_stamp" text;--> statement-breakpoint
-- Custom (NOB-110, revisão integrada A1; criada antes da policy de entrega que a usa): impressão
-- digital determinística do conjunto de complementares que a liberação clínica do ASO externo
-- revisa. Entram os complementares do próprio exame (id, situação e interpretação do resultado) e os
-- aproveitados com aceite vigente (id do aceite, id do complementar de origem, situação e
-- interpretação; origem inexistente entra como 'missing'). Ordem fixa (collation "C"), SHA-256 em
-- hexadecimal. Mudou qualquer item (resultado que vira alterado ou sem interpretação, complementar
-- novo ou excluído, aproveitamento aceito ou revogado), a impressão muda e a liberação antiga deixa
-- de cobrir o exame. SECURITY INVOKER: lê com a RLS de quem consulta (mesmo tenant). Mesma regra de
-- `externalReleaseInForce` em src/shared/domains/medicine/aso-external-conference.ts (o app lê esta
-- função; não há segunda implementação).
CREATE OR REPLACE FUNCTION public.aso_exam_review_fingerprint(p_org text, p_exam uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT encode(sha256(convert_to(
           coalesce(string_agg(item, '|' ORDER BY item COLLATE "C"), ''), 'UTF8')), 'hex')
    FROM (
      SELECT 'p:' || p.id::text || ':' || p.result_status::text || ':'
             || coalesce(p.result_interpretation, '-') AS item
        FROM public.health_exam_procedures p
       WHERE p.org_id = p_org AND p.health_exam_id = p_exam
      UNION ALL
      SELECT 'r:' || r.id::text || ':' || r.source_procedure_id::text || ':'
             || coalesce(src.result_status::text, 'missing') || ':'
             || coalesce(src.result_interpretation, '-')
        FROM public.aso_procedure_reuses r
        LEFT JOIN public.health_exam_procedures src
          ON src.id = r.source_procedure_id AND src.org_id = r.org_id
       WHERE r.org_id = p_org AND r.health_exam_id = p_exam AND r.action = 'accepted'
         AND NOT EXISTS (SELECT 1 FROM public.aso_procedure_reuses v
                          WHERE v.org_id = r.org_id AND v.revokes_id = r.id)
    ) items
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_exam_review_fingerprint(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_exam_review_fingerprint(text, uuid) TO app_runtime;
--> statement-breakpoint
-- Custom (NOB-110, revisão integrada A3; criada antes da policy de entrega que a usa): impressão
-- digital dos fatos INTRÍNSECOS do exame — os que o ASO do fluxo A atesta: tipo, data, modalidade do
-- exame clínico, examinador e aptidão registrada; conclusões confirmadas pelo examinador; aptidões
-- específicas (e trocas de examinador, que as anulam); e os complementares com situação e
-- interpretação do resultado, mais os aproveitamentos (aso_exam_review_fingerprint). Riscos do PGR,
-- GES/função atuais do trabalhador, dados da empresa e itens do plano NÃO entram: mudança neles
-- depois da assinatura é aviso (MED-11) e não impede entregar um ASO histórico. Ordem fixa
-- (collation "C"), SHA-256 em hexadecimal. SECURITY INVOKER: lê com a RLS de quem consulta.
CREATE OR REPLACE FUNCTION public.aso_exam_intrinsic_fingerprint(p_org text, p_exam uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT encode(sha256(convert_to(
           coalesce(string_agg(item, '|' ORDER BY item COLLATE "C"), ''), 'UTF8')), 'hex')
    FROM (
      SELECT 'e:' || h.exam_type::text || ':' || h.performed_at::text || ':'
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
    ) items
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_exam_intrinsic_fingerprint(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aso_exam_intrinsic_fingerprint(text, uuid) TO app_runtime;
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
            and ("aso_deliveries"."kind" <> 'made_available' or e.origin <> 'examiner' or e.exam_fingerprint is null
              or e.exam_fingerprint = public.aso_exam_intrinsic_fingerprint(e.org_id, e.health_exam_id)))));--> statement-breakpoint
-- Custom (NOB-110, revisão integrada A3, decisão de produto): a policy de entrega acima recusa
-- DISPONIBILIZAR ao trabalhador o ASO desatualizado só por fatos intrínsecos do exame. Fluxo A: a
-- impressão digital gravada no registro (exam_fingerprint) precisa ser igual à de hoje
-- (aso_exam_intrinsic_fingerprint). Fluxo B: a conferência de 6 campos do documento
-- (aso_external_conference_problem) e, acima, a liberação clínica com a impressão do conjunto
-- revisado (A1). O pedido de via física (physical_copy_requested) nunca é recusado por
-- desatualização: o trabalhador pede a cópia do próprio ASO (a exigência de ASO efetivo, da 0101,
-- continua). Fora do banco (só no app, com o exame travado): no fluxo B, o nome normalizado, as
-- aptidões específicas e o exame clínico presencial.
-- Custom (NOB-110, revisão integrada A1): a policy de entrega acima (gerada do schema) só aceita a
-- liberação cuja impressão digital gravada é igual à de hoje. Liberações anteriores a esta migration
-- ficam com reviewed_fingerprint NULL e nunca conferem (NULL = valor nenhum): lado seguro, decisão
-- registrada em docs/api/api-design.md (MED-11). O ASO externo liberado antes da 0106 volta a pedir a
-- liberação do coordenador do PCMSO em vigor, que revisa o estado atual do exame.
--
-- Redefinição de aso_external_releases_conference_guard (corpo da 0101, sem mudança nas
-- conferências): a liberação traz a impressão digital do conjunto que o coordenador revisou (a tela
-- a lê ao abrir) e o gatilho exige que seja igual à de hoje — senão recusa (23514, constraint
-- aso_external_releases_fingerprint): o estado clínico mudou desde que a tela foi aberta. Nunca
-- sobrescreve o valor do cliente. A revogação grava NULL. O gatilho de registro
-- (aso_signed_external_conference_guard) não lê liberações e fica como na 0101.
CREATE OR REPLACE FUNCTION public.aso_external_releases_conference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  doc record;
  problem text;
BEGIN
  IF NEW.action <> 'released' THEN
    NEW.reviewed_fingerprint := NULL;
    RETURN NEW;
  END IF;
  SELECT s.* INTO doc FROM public.aso_signed_documents s
   WHERE s.id = NEW.signed_aso_id AND s.org_id = NEW.org_id;
  IF NOT FOUND THEN
    NEW.reviewed_fingerprint := NULL;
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
  IF NEW.reviewed_fingerprint IS DISTINCT FROM
     public.aso_exam_review_fingerprint(doc.org_id, doc.health_exam_id) THEN
    RAISE EXCEPTION 'O estado clínico mudou desde que você abriu a tela; revise novamente.'
      USING ERRCODE = '23514', CONSTRAINT = 'aso_external_releases_fingerprint';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Custom (NOB-110, revisão integrada A3): o registro do ASO do fluxo A grava, pelo banco, a
-- impressão digital dos fatos intrínsecos do exame naquele momento (o registro já confere, com o
-- exame travado, a prévia assinada contra a composição atual). O cliente não escolhe: o valor
-- enviado é sobrescrito; fluxo B fica NULL. O app_runtime não tem UPDATE na tabela.
CREATE OR REPLACE FUNCTION public.aso_signed_exam_fingerprint() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.origin = 'examiner' THEN
    NEW.exam_fingerprint := public.aso_exam_intrinsic_fingerprint(NEW.org_id, NEW.health_exam_id);
  ELSE
    NEW.exam_fingerprint := NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aso_signed_exam_fingerprint() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER aso_signed_exam_fingerprint BEFORE INSERT ON public.aso_signed_documents
  FOR EACH ROW EXECUTE FUNCTION public.aso_signed_exam_fingerprint();
--> statement-breakpoint
-- Custom (NOB-110, revisão integrada A3, decisão registrada em docs/api/api-design.md): ASO do fluxo
-- A registrado antes desta migration recebe a impressão digital de HOJE como referência. Antes da
-- 0106 nada impedia a entrega; daqui em diante, mudança intrínseca no exame bloqueia disponibilizar.
-- O aviso de desatualização (MED-11) continua mostrando o que já tinha mudado antes.
UPDATE public.aso_signed_documents
   SET exam_fingerprint = public.aso_exam_intrinsic_fingerprint(org_id, health_exam_id)
 WHERE origin = 'examiner' AND exam_fingerprint IS NULL;
--> statement-breakpoint
-- Custom (NOB-110, revisão integrada A5): a exclusão do exame de ORIGEM de um aproveitamento
-- vigente. A FK health_exam_procedures -> health_exams é CASCADE e a ação referencial roda como
-- dono da tabela, então o gatilho health_exam_procedures_delete_guard (0101), que só vale para o
-- app_runtime, não barra os complementares apagados pela cascata: o aceite do outro exame ficava
-- apontando para um procedimento inexistente. Este gatilho barra no próprio exame, para o
-- app_runtime (o owner, em migrations e manutenção, não passa por aqui). O ASO assinado já é barrado
-- pela FK fk_aso_signed_exam (NO ACTION). 23503 com a constraint health_exams_in_use: o app mapeia
-- para IN_USE (deleteHealthExam).
-- A conferência fica numa função SECURITY DEFINER (só o EXISTS): a RLS de acesso ao módulo não
-- esconde do gatilho os aceites que apontam para o exame. Ela só responde pelo tenant da sessão
-- (p_org = app.current_org) e só lê linhas desse org_id. Resíduo: o gatilho do complementar
-- (health_exam_procedures_delete_guard, 0101) continua SECURITY INVOKER.
CREATE OR REPLACE FUNCTION public.health_exam_is_active_reuse_source(p_org text, p_exam uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  SELECT p_org = current_setting('app.current_org', true)
     AND EXISTS (SELECT 1 FROM public.aso_procedure_reuses r
                   JOIN public.health_exam_procedures p
                     ON p.id = r.source_procedure_id AND p.org_id = r.org_id
                  WHERE r.org_id = p_org AND p.org_id = p_org AND p.health_exam_id = p_exam
                    AND r.action = 'accepted'
                    AND NOT EXISTS (SELECT 1 FROM public.aso_procedure_reuses v
                                     WHERE v.org_id = r.org_id AND v.revokes_id = r.id))
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exam_is_active_reuse_source(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.health_exam_is_active_reuse_source(text, uuid) TO app_runtime;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.health_exams_delete_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user <> 'app_runtime' THEN
    RETURN OLD;
  END IF;
  IF public.health_exam_is_active_reuse_source(OLD.org_id, OLD.id) THEN
    RAISE EXCEPTION 'Um complementar deste exame está aproveitado (aceite vigente) em outro exame: o exame não é excluído enquanto o aceite valer. Peça ao médico responsável pelo PCMSO a revogação do aproveitamento.'
      USING ERRCODE = '23503', CONSTRAINT = 'health_exams_in_use';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.health_exams_delete_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER health_exams_delete_guard BEFORE DELETE ON public.health_exams
  FOR EACH ROW EXECUTE FUNCTION public.health_exams_delete_guard();
