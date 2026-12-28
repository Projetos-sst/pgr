CREATE TYPE "public"."risk_immediate_action" AS ENUM('activity_stopped', 'provisional_measure');--> statement-breakpoint
ALTER TABLE "control_measures" ADD COLUMN "deadline_justification" text;--> statement-breakpoint
ALTER TABLE "control_measures" ADD COLUMN "deadline_changed_by" text;--> statement-breakpoint
ALTER TABLE "control_measures" ADD COLUMN "deadline_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD COLUMN "activity_in_progress" boolean;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD COLUMN "immediate_action" "risk_immediate_action";--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD COLUMN "immediate_action_description" text;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.medical_risk_basis_digest(p_org text, p_company uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  select encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_object(
      'id', ms.id,
      'version', ms.version,
      'entries', (select coalesce(jsonb_agg(jsonb_build_array(e.id, e.status) order by e.id), '[]'::jsonb)
                  from public.medical_risk_entries e
                  where e.org_id = ms.org_id and e.company_id = ms.company_id and e.source_id = ms.id),
      'pgr', case when ms.origin_pgr_id is null then null else (
        select jsonb_build_object(
          'updatedAt', p.updated_at,
          'revision', (select max(rv.revision_number) from public.pgr_revisions rv where rv.pgr_id = p.id and rv.org_id = p.org_id),
          'risks', (select coalesce(jsonb_agg(jsonb_build_array(
                      to_jsonb(r) - 'org_id' - 'deleted_at' - 'deleted_by',
                      (select to_jsonb(a) - 'org_id' - 'pending_validation' - 'validated_at' - 'validated_by' - 'activity_in_progress' - 'immediate_action' - 'immediate_action_description' || jsonb_strip_nulls(jsonb_build_object('activity_in_progress', a.activity_in_progress, 'immediate_action', a.immediate_action, 'immediate_action_description', a.immediate_action_description)) from public.risk_assessments a
                        where a.risk_id = r.id and a.org_id = r.org_id and not a.pending_validation
                        order by a.assessed_at desc, a.id desc limit 1)
                    ) order by g.id, r.id), '[]'::jsonb)
                    from public.pgr_ges pg
                    join public.ges g on g.id = pg.ges_id and g.org_id = p.org_id and g.company_id = p.company_id
                    join public.risks r on r.ges_id = g.id and r.org_id = p.org_id
                    where pg.pgr_id = p.id and pg.org_id = p.org_id))
        from public.pgr p
        where p.id = ms.origin_pgr_id and p.org_id = ms.org_id and p.company_id = ms.company_id) end
    ) order by ms.id), '[]'::jsonb)::text, 'UTF8')), 'hex')
  from public.medical_risk_sources ms
  where ms.org_id = p_org and ms.company_id = p_company
    and not exists (select 1 from public.medical_risk_sources nx
                    where nx.org_id = ms.org_id and nx.company_id = ms.company_id and nx.supersedes_source_id = ms.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.medical_risk_basis_digest(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.medical_risk_basis_digest(text, uuid) TO app_runtime;
