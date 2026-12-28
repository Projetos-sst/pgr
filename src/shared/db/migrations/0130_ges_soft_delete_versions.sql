ALTER TABLE "ges" DROP CONSTRAINT "ges_company_id_companies_id_fk";
--> statement-breakpoint
ALTER TABLE "ges" DROP CONSTRAINT "ges_work_unit_id_work_units_id_fk";
--> statement-breakpoint
ALTER TABLE "ges" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ges" ADD COLUMN "deleted_by" text;--> statement-breakpoint
ALTER TABLE "ges" ADD COLUMN "previous_version_id" uuid;--> statement-breakpoint
ALTER TABLE "ges" ADD COLUMN "lineage_id" uuid;--> statement-breakpoint
ALTER TABLE "ges" ADD COLUMN "version_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "ges" ADD CONSTRAINT "fk_ges_previous_version" FOREIGN KEY ("previous_version_id") REFERENCES "public"."ges"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ges" ADD CONSTRAINT "ges_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ges" ADD CONSTRAINT "ges_work_unit_id_work_units_id_fk" FOREIGN KEY ("work_unit_id") REFERENCES "public"."work_units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ges_previous_version_live" ON "ges" USING btree ("previous_version_id") WHERE "ges"."deleted_at" is null and "ges"."previous_version_id" is not null;--> statement-breakpoint
CREATE INDEX "idx_ges_lineage_id" ON "ges" USING btree ("lineage_id");--> statement-breakpoint
CREATE POLICY "ges_job_roles_live_ges" ON "ges_job_roles" AS RESTRICTIVE FOR SELECT TO "app_runtime" USING (exists (select 1 from public.ges g where g.id = "ges_job_roles"."ges_id"));--> statement-breakpoint
CREATE POLICY "ges_live" ON "ges" AS RESTRICTIVE FOR SELECT TO "app_runtime" USING ("ges"."deleted_at" is null);--> statement-breakpoint
CREATE POLICY "psychosocial_risk_factors_live_ges" ON "psychosocial_risk_factors" AS RESTRICTIVE FOR SELECT TO "app_runtime" USING (exists (select 1 from public.ges g where g.id = "psychosocial_risk_factors"."ges_id"));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.soft_delete_ges(p_org_id text, p_ges_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  changed integer;
  actor text := nullif(current_setting('app.current_actor', true), '');
BEGIN
  IF p_org_id IS DISTINCT FROM current_setting('app.current_org', true) THEN
    RETURN false;
  END IF;
  UPDATE public.ges
     SET deleted_at = now(), deleted_by = actor, updated_at = now()
   WHERE id = p_ges_id AND org_id = p_org_id AND deleted_at IS NULL;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed = 0 THEN
    RETURN false;
  END IF;
  UPDATE public.risks
     SET deleted_at = now(), deleted_by = actor, updated_at = now()
   WHERE ges_id = p_ges_id AND org_id = p_org_id AND deleted_at IS NULL;
  UPDATE public.occupational_immunization_requirements
     SET status = 'retired', updated_by = coalesce(actor, 'system')
   WHERE ges_id = p_ges_id AND org_id = p_org_id AND status = 'active';
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.soft_delete_ges(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.soft_delete_ges(text, uuid) TO app_runtime;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ges_lineage_key(p_ges_id uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT coalesce(g.lineage_id, g.id) FROM public.ges g WHERE g.id = p_ges_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ges_lineage_key(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ges_lineage_key(uuid) TO app_runtime;
