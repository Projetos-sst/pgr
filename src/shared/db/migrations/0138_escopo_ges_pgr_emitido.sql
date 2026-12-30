-- NOB-110 (0138, auditoria final 29/12, P2-A reclassificado P1): a trava de "PGR emitido" na
-- exclusão lógica de GES e de risco passa a morar DENTRO das RPCs SECURITY DEFINER, lendo todos os
-- PGRs da organização ligados ao GES, independente da RLS de escopo do ator (o PGR de outra unidade
-- que reaproveita o GES fica invisível a um colaborador restrito, e a conferência da aplicação não o
-- achava). Atômica: os PGRs do GES são travados (linha do PGR em FOR SHARE, o lock consultivo da
-- cadeia de aprovação e os pedidos de assinatura do PGR) antes de conferir, na mesma transação da
-- exclusão; publicação, assinatura e eventos de aprovação/emissão concorrentes esperam ou são vistos.
-- Também: um ator restrito não exclui GES/risco que está em PGR fora do escopo dele (o reaproveitamento
-- entre unidades continua possível; só a operação que excede o escopo é recusada).
--
-- "Emitido" repete `isPgrIssued` (domains/pgr/pgr-issued.ts): publicado, OU último pedido de
-- assinatura do PGR assinado, OU parecer aprovado da designação em vigor (redutor dos eventos por
-- seq), OU emissão final não cancelada. Função interna (EXECUTE revogado de PUBLIC): só as RPCs a
-- chamam, com os privilégios do dono.
CREATE OR REPLACE FUNCTION public.pgr_is_issued(p_org_id text, p_pgr_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  ev record;
  v_assignment uuid;
  v_decision text;
  v_signature text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.pgr p
     WHERE p.id = p_pgr_id AND p.org_id = p_org_id AND p.published_at IS NOT NULL
  ) THEN
    RETURN true;
  END IF;
  SELECT sr.status::text INTO v_signature
    FROM public.signature_requests sr
   WHERE sr.org_id = p_org_id AND sr.target_type = 'pgr' AND sr.target_id = p_pgr_id
   ORDER BY sr.created_at DESC
   LIMIT 1;
  IF v_signature = 'signed' THEN
    RETURN true;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.pgr_document_approvals i
     WHERE i.org_id = p_org_id AND i.pgr_id = p_pgr_id AND i.kind = 'issued'
       AND NOT EXISTS (
         SELECT 1 FROM public.pgr_document_approvals c
          WHERE c.org_id = i.org_id AND c.pgr_id = i.pgr_id
            AND c.kind = 'issue_cancelled' AND c.cancelled_issue_id = i.id
       )
  ) THEN
    RETURN true;
  END IF;
  FOR ev IN
    SELECT a.id, a.kind, a.assignment_id
      FROM public.pgr_document_approvals a
     WHERE a.org_id = p_org_id AND a.pgr_id = p_pgr_id
     ORDER BY a.seq
  LOOP
    IF ev.kind = 'assigned' THEN
      v_assignment := ev.id;
      v_decision := NULL;
    ELSIF ev.kind = 'revoked' AND ev.assignment_id = v_assignment THEN
      v_assignment := NULL;
      v_decision := NULL;
    ELSIF ev.kind IN ('approved', 'rejected') AND ev.assignment_id = v_assignment THEN
      v_decision := ev.kind;
    END IF;
  END LOOP;
  RETURN v_decision IS NOT DISTINCT FROM 'approved';
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pgr_is_issued(text, uuid) FROM PUBLIC;--> statement-breakpoint
-- Escopo do ator sobre (empresa, unidade): a mesma expressão das policies `*_actor_scope` (0084).
-- Sem ator (sistema), owner/admin ou membro sem escopo cadastrado: escopo total.
CREATE OR REPLACE FUNCTION public.actor_scope_covers(p_org_id text, p_company_id uuid, p_work_unit_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT nullif(current_setting('app.current_actor', true), '') IS NULL
      OR EXISTS (
        SELECT 1 FROM public.org_memberships m
         WHERE m.org_id = p_org_id
           AND m.user_id = nullif(current_setting('app.current_actor', true), '')
           AND m.role IN ('owner', 'org:admin')
      )
      OR NOT EXISTS (
        SELECT 1 FROM public.member_access_scopes s
         WHERE s.org_id = p_org_id
           AND s.user_id = nullif(current_setting('app.current_actor', true), '')
      )
      OR EXISTS (
        SELECT 1 FROM public.member_access_scopes s
         WHERE s.org_id = p_org_id
           AND s.user_id = nullif(current_setting('app.current_actor', true), '')
           AND s.company_id = p_company_id
           AND (s.work_unit_id IS NULL OR p_work_unit_id IS NULL OR s.work_unit_id = p_work_unit_id)
      )
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.actor_scope_covers(text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Trava da exclusão do inventário de um GES (o próprio GES ou um risco dele). Interna: roda com os
-- privilégios do dono quando chamada pelas RPCs (vê todos os PGRs, sem a RLS do ator). Ordem dos
-- locks igual à de quem emite (linha do PGR, depois o consultivo da cadeia de aprovação), para não
-- haver deadlock com `appendApprovalEvent`.
CREATE OR REPLACE FUNCTION public.ges_inventory_delete_guard(p_org_id text, p_ges_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_pgr uuid;
BEGIN
  FOR v_pgr IN
    SELECT pg.pgr_id FROM public.pgr_ges pg
     WHERE pg.org_id = p_org_id AND pg.ges_id = p_ges_id
     ORDER BY pg.pgr_id
  LOOP
    PERFORM 1 FROM public.pgr p WHERE p.id = v_pgr AND p.org_id = p_org_id FOR SHARE;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_pgr::text, 179));
    PERFORM 1 FROM public.signature_requests sr
      WHERE sr.org_id = p_org_id AND sr.target_type = 'pgr' AND sr.target_id = v_pgr
      FOR SHARE;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM public.pgr_ges pg
     WHERE pg.org_id = p_org_id AND pg.ges_id = p_ges_id
       AND public.pgr_is_issued(p_org_id, pg.pgr_id)
  ) THEN
    RAISE EXCEPTION 'O GES está em PGR emitido ou vigente: o inventário dele não é excluído.'
      USING ERRCODE = '23514', CONSTRAINT = 'pgr_issued_inventory_guard';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.pgr_ges pg
      JOIN public.pgr p ON p.id = pg.pgr_id AND p.org_id = pg.org_id
     WHERE pg.org_id = p_org_id AND pg.ges_id = p_ges_id
       AND NOT public.actor_scope_covers(p_org_id, p.company_id, p.work_unit_id)
  ) THEN
    RAISE EXCEPTION 'O GES está em PGR fora do escopo de acesso da conta: a exclusão é de quem tem acesso a todos os PGRs dele.'
      USING ERRCODE = '42501', CONSTRAINT = 'pgr_out_of_scope_inventory_guard';
  END IF;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ges_inventory_delete_guard(text, uuid) FROM PUBLIC;--> statement-breakpoint
-- soft_delete_risk: mesmas condições da 0135 (organização, serviço PGR ligado, escopo do ator sobre
-- o GES), agora com a linha travada e a trava do inventário antes da escrita. Mesma assinatura.
CREATE OR REPLACE FUNCTION public.soft_delete_risk(p_org_id text, p_risk_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_org text := nullif(current_setting('app.current_org', true), '');
  v_actor text := nullif(current_setting('app.current_actor', true), '');
  v_ges uuid;
BEGIN
  IF v_org IS NULL OR p_org_id IS DISTINCT FROM v_org THEN
    RETURN false;
  END IF;
  SELECT g.id INTO v_ges
    FROM public.risks r
    JOIN public.ges g ON g.id = r.ges_id AND g.org_id = p_org_id
   WHERE r.id = p_risk_id
     AND r.org_id = p_org_id
     AND r.deleted_at IS NULL
     AND g.deleted_at IS NULL
     AND exists (
       select 1 from public.company_modules cm
        where cm.org_id = p_org_id
          and cm.company_id = g.company_id
          and cm.module = 'pgr'
          and cm.enabled = true
     )
     AND public.actor_scope_covers(p_org_id, g.company_id, g.work_unit_id)
   FOR UPDATE OF r;
  IF v_ges IS NULL THEN
    RETURN false;
  END IF;
  PERFORM public.ges_inventory_delete_guard(p_org_id, v_ges);
  UPDATE public.risks
     SET deleted_at = now(), deleted_by = v_actor, updated_at = now()
   WHERE id = p_risk_id AND org_id = p_org_id AND deleted_at IS NULL;
  RETURN FOUND;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.soft_delete_risk(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.soft_delete_risk(text, uuid) TO app_runtime;--> statement-breakpoint
-- soft_delete_ges: mesmas condições da 0136 (serviço PGR quando há conteúdo de PGR, escopo do ator),
-- com a linha travada e a trava do inventário antes da escrita. Mesma assinatura e GRANTs.
CREATE OR REPLACE FUNCTION public.soft_delete_ges(p_org_id text, p_ges_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_org text := nullif(current_setting('app.current_org', true), '');
  v_actor text := nullif(current_setting('app.current_actor', true), '');
  v_ges uuid;
BEGIN
  IF v_org IS NULL OR p_org_id IS DISTINCT FROM v_org THEN
    RETURN false;
  END IF;
  SELECT g.id INTO v_ges
    FROM public.ges g
   WHERE g.id = p_ges_id
     AND g.org_id = p_org_id
     AND g.deleted_at IS NULL
     AND (
       exists (
         select 1 from public.company_modules cm
          where cm.org_id = p_org_id
            and cm.company_id = g.company_id
            and cm.module = 'pgr'
            and cm.enabled = true
       )
       OR (
         not exists (
           select 1 from public.risks r
            where r.ges_id = g.id and r.org_id = p_org_id and r.deleted_at IS NULL
         )
         AND not exists (
           select 1 from public.pgr_ges pg
            where pg.ges_id = g.id and pg.org_id = p_org_id
         )
       )
     )
     AND public.actor_scope_covers(p_org_id, g.company_id, g.work_unit_id)
   FOR UPDATE;
  IF v_ges IS NULL THEN
    RETURN false;
  END IF;
  PERFORM public.ges_inventory_delete_guard(p_org_id, p_ges_id);
  UPDATE public.ges
     SET deleted_at = now(), deleted_by = v_actor, updated_at = now()
   WHERE id = p_ges_id AND org_id = p_org_id AND deleted_at IS NULL;
  UPDATE public.risks
     SET deleted_at = now(), deleted_by = v_actor, updated_at = now()
   WHERE ges_id = p_ges_id AND org_id = p_org_id AND deleted_at IS NULL;
  UPDATE public.occupational_immunization_requirements
     SET status = 'retired', updated_by = coalesce(v_actor, 'system')
   WHERE ges_id = p_ges_id AND org_id = p_org_id AND status = 'active';
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.soft_delete_ges(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.soft_delete_ges(text, uuid) TO app_runtime;--> statement-breakpoint
-- P2-D: as linhas por GES das tabelas da 0133 (expostos congelados) e da 0134 (avaliação
-- psicossocial) passam a exigir também o escopo do ator sobre o GES, não só a visibilidade do PGR.
-- Um PGR da unidade U2 pode reaproveitar o GES da unidade U1; o colaborador restrito a U2 não lê a
-- justificativa nem o congelamento do GES de U1. A conferência lê o GES pelos privilégios do dono
-- (inclusive GES já substituído por nova versão ou excluído), para não esconder o histórico de PGR
-- emitido por causa da liveness do GES; só o escopo decide. Devolve falso fora da organização da
-- sessão.
CREATE OR REPLACE FUNCTION public.ges_in_actor_scope(p_org_id text, p_ges_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.ges g
     WHERE g.id = p_ges_id
       AND g.org_id = p_org_id
       AND p_org_id = current_setting('app.current_org', true)
       AND public.actor_scope_covers(g.org_id, g.company_id, g.work_unit_id)
  )
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ges_in_actor_scope(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ges_in_actor_scope(text, uuid) TO app_runtime;--> statement-breakpoint
CREATE POLICY "pgr_ges_exposed_snapshots_actor_scope" ON "pgr_ges_exposed_snapshots" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (public.ges_in_actor_scope("pgr_ges_exposed_snapshots"."org_id", "pgr_ges_exposed_snapshots"."ges_id")) WITH CHECK (public.ges_in_actor_scope("pgr_ges_exposed_snapshots"."org_id", "pgr_ges_exposed_snapshots"."ges_id"));--> statement-breakpoint
CREATE POLICY "pgr_ges_psychosocial_eval_actor_scope" ON "pgr_ges_psychosocial_evaluations" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (public.ges_in_actor_scope("pgr_ges_psychosocial_evaluations"."org_id", "pgr_ges_psychosocial_evaluations"."ges_id")) WITH CHECK (public.ges_in_actor_scope("pgr_ges_psychosocial_evaluations"."org_id", "pgr_ges_psychosocial_evaluations"."ges_id"));
