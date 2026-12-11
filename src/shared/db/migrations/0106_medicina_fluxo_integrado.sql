ALTER TABLE "aso_external_releases" ADD COLUMN "reviewed_fingerprint" text;--> statement-breakpoint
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
            and (e.origin <> 'external_clinic' or e.doc_worker_name is null
              or public.aso_external_conference_problem(e.org_id, e.health_exam_id, e.company_id,
                e.doc_worker_name, e.doc_worker_cpf, e.doc_company_cnpj, e.doc_exam_type,
                e.doc_exam_date, e.signer_registration, e.signer_uf, e.conclusion) is null))));--> statement-breakpoint

-- Custom (NOB-110, revisão integrada A3, decisão de produto pelo lado seguro): a policy de entrega
-- acima também recusa disponibilizar ou registrar pedido de via física de ASO externo conferido cujo
-- documento não confere mais com o exame (aso_external_conference_problem, a mesma conferência de 6
-- campos dos gatilhos de registro e de liberação: CPF, CNPJ, tipo, data, CRM/UF do examinador,
-- conclusão e exame clínico presencial). O resto da desatualização (MED-11) é só do app, conferido
-- com o exame travado: no fluxo A depende da composição do ASO (riscos, plano e hash do conteúdo,
-- montados em TypeScript), e no fluxo B o nome normalizado e as aptidões específicas — mesmo
-- precedente do complementar previsto não registrado, que depende do plano aprovado e é só do app
-- (0101, aso_exam_has_pending_result).
-- Custom (NOB-110, revisão integrada A1): a policy de entrega acima (gerada do schema) só aceita a
-- liberação cuja impressão digital gravada é igual à de hoje. Liberações anteriores a esta migration
-- ficam com reviewed_fingerprint NULL e nunca conferem (NULL = valor nenhum): lado seguro, decisão
-- registrada em docs/api/api-design.md (MED-11). O ASO externo liberado antes da 0106 volta a pedir a
-- liberação do coordenador do PCMSO em vigor, que revisa o estado atual do exame.
--
-- Redefinição de aso_external_releases_conference_guard (corpo da 0101, sem mudança nas
-- conferências): a liberação grava, pelo banco, a impressão digital do conjunto revisado (o cliente
-- não escolhe); a revogação grava NULL. Nada mais muda: o gatilho de registro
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
  NEW.reviewed_fingerprint := public.aso_exam_review_fingerprint(doc.org_id, doc.health_exam_id);
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Custom (NOB-110, revisão integrada A5): a exclusão do exame de ORIGEM de um aproveitamento
-- vigente. A FK health_exam_procedures -> health_exams é CASCADE e a ação referencial roda como
-- dono da tabela, então o gatilho health_exam_procedures_delete_guard (0101), que só vale para o
-- app_runtime, não barra os complementares apagados pela cascata: o aceite do outro exame ficava
-- apontando para um procedimento inexistente. Este gatilho barra no próprio exame, para o
-- app_runtime (o owner, em migrations e manutenção, não passa por aqui). O ASO assinado já é barrado
-- pela FK fk_aso_signed_exam (NO ACTION). 23503 com a constraint health_exams_in_use: o app mapeia
-- para IN_USE (deleteHealthExam).
CREATE OR REPLACE FUNCTION public.health_exams_delete_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user <> 'app_runtime' THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT 1 FROM public.aso_procedure_reuses r
               JOIN public.health_exam_procedures p ON p.id = r.source_procedure_id AND p.org_id = r.org_id
              WHERE p.org_id = OLD.org_id AND p.health_exam_id = OLD.id AND r.action = 'accepted'
                AND NOT EXISTS (SELECT 1 FROM public.aso_procedure_reuses v
                                 WHERE v.org_id = r.org_id AND v.revokes_id = r.id)) THEN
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
