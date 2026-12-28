CREATE POLICY "pgr_ges_same_company" ON "pgr_ges" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK (exists (select 1 from public.pgr parent join public.ges g on g.id = "pgr_ges"."ges_id" and g.org_id = "pgr_ges"."org_id" and g.company_id = parent.company_id where parent.id = "pgr_ges"."pgr_id" and parent.org_id = "pgr_ges"."org_id"));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.pgr_ges_same_company_guard()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_pgr_company uuid;
  v_ges_company uuid;
BEGIN
  SELECT p.company_id INTO v_pgr_company
    FROM public.pgr p
   WHERE p.id = NEW.pgr_id AND p.org_id = NEW.org_id;
  SELECT g.company_id INTO v_ges_company
    FROM public.ges g
   WHERE g.id = NEW.ges_id AND g.org_id = NEW.org_id;
  IF v_pgr_company IS NULL OR v_ges_company IS NULL OR v_pgr_company IS DISTINCT FROM v_ges_company THEN
    RAISE EXCEPTION 'O GES precisa pertencer à mesma empresa do PGR.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pgr_ges_same_company_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER pgr_ges_same_company_guard BEFORE INSERT OR UPDATE ON public.pgr_ges
  FOR EACH ROW EXECUTE FUNCTION public.pgr_ges_same_company_guard();--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.soft_delete_risk(p_org_id text, p_risk_id uuid)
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
  UPDATE public.risks r
     SET deleted_at = now(), deleted_by = v_actor, updated_at = now()
    FROM public.ges g
   WHERE r.id = p_risk_id
     AND r.org_id = p_org_id
     AND r.deleted_at IS NULL
     AND g.id = r.ges_id
     AND g.org_id = p_org_id
     AND g.deleted_at IS NULL
     AND exists (
       select 1 from public.company_modules cm
        where cm.org_id = p_org_id
          and cm.company_id = g.company_id
          and cm.module = 'pgr'
          and cm.enabled = true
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
  RETURN changed > 0;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.soft_delete_risk(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.soft_delete_risk(text, uuid) TO app_runtime;--> statement-breakpoint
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
