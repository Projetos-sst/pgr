-- NOB-110 (0136): backstop no banco da trava de empresa do GES. Um GES com vínculo em pgr_ges não
-- troca de empresa; senão o PGR da empresa de origem passaria a exibir GES de outra empresa (o
-- estado que a 0135 recusa no vínculo). SECURITY DEFINER é indispensável: sob a RLS do ator, o
-- vínculo de um PGR fora do escopo dele (unidade sem acesso ou serviço PGR desligado) ficaria
-- invisível e a troca passaria. A função não recebe argumento, só lê pgr_ges pela chave do próprio
-- GES e não devolve dado; EXECUTE revogado de PUBLIC. Vale para todos os papéis.
CREATE OR REPLACE FUNCTION public.ges_company_change_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF NEW.company_id IS DISTINCT FROM OLD.company_id
     AND EXISTS (
       SELECT 1 FROM public.pgr_ges pg
        WHERE pg.ges_id = OLD.id AND pg.org_id = OLD.org_id
     ) THEN
    RAISE EXCEPTION 'O GES já está em PGR e não pode mudar de empresa.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ges_company_change_guard() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS ges_company_change_guard ON public.ges;--> statement-breakpoint
CREATE TRIGGER ges_company_change_guard BEFORE UPDATE OF company_id ON public.ges
  FOR EACH ROW EXECUTE FUNCTION public.ges_company_change_guard();--> statement-breakpoint
-- NOB-110 (0136): soft_delete_ges passa a exigir o serviço PGR ligado na empresa do GES, como a
-- 0135 já fez em soft_delete_risk, sempre que o GES tem conteúdo de PGR (risco vivo ou vínculo em
-- pgr_ges): com o serviço desligado, o PGR emitido fica invisível ao app e a trava de PGR emitido
-- não o enxergaria. GES sem conteúdo de PGR (cadastro usado só pela Medicina) segue excluível.
-- Mesma assinatura e mesmos GRANTs.
CREATE OR REPLACE FUNCTION public.soft_delete_ges(p_org_id text, p_ges_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  changed integer;
  v_org text := nullif(current_setting('app.current_org', true), '');
  v_actor text := nullif(current_setting('app.current_actor', true), '');
BEGIN
  IF v_org IS NULL OR p_org_id IS DISTINCT FROM v_org THEN
    RETURN false;
  END IF;
  UPDATE public.ges g
     SET deleted_at = now(), deleted_by = v_actor, updated_at = now()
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
     AND (
       v_actor IS NULL
       OR exists (
         select 1 from public.org_memberships m
          where m.org_id = v_org and m.user_id = v_actor and m.role in ('owner', 'org:admin')
       )
       OR not exists (
         select 1 from public.member_access_scopes s
          where s.org_id = v_org and s.user_id = v_actor
       )
       OR exists (
         select 1 from public.member_access_scopes s
          where s.org_id = v_org
            and s.user_id = v_actor
            and s.company_id = g.company_id
            and (s.work_unit_id IS NULL OR g.work_unit_id IS NULL OR s.work_unit_id = g.work_unit_id)
       )
     );
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed = 0 THEN
    RETURN false;
  END IF;
  UPDATE public.risks
     SET deleted_at = now(), deleted_by = v_actor, updated_at = now()
   WHERE ges_id = p_ges_id AND org_id = p_org_id AND deleted_at IS NULL;
  UPDATE public.occupational_immunization_requirements
     SET status = 'retired', updated_by = coalesce(v_actor, 'system')
   WHERE ges_id = p_ges_id AND org_id = p_org_id AND status = 'active';
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.soft_delete_ges(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.soft_delete_ges(text, uuid) TO app_runtime;
