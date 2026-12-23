ALTER TABLE "risks" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "risks" ADD COLUMN "deleted_by" text;--> statement-breakpoint
CREATE POLICY "risks_live" ON "risks" AS RESTRICTIVE FOR SELECT TO "app_runtime" USING ("risks"."deleted_at" is null);--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.soft_delete_risk(p_org_id text, p_risk_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  changed integer;
BEGIN
  IF p_org_id IS DISTINCT FROM current_setting('app.current_org', true) THEN
    RETURN false;
  END IF;
  UPDATE public.risks
     SET deleted_at = now(), deleted_by = nullif(current_setting('app.current_actor', true), ''), updated_at = now()
   WHERE id = p_risk_id AND org_id = p_org_id AND deleted_at IS NULL;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed > 0;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.soft_delete_risk(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.soft_delete_risk(text, uuid) TO app_runtime;