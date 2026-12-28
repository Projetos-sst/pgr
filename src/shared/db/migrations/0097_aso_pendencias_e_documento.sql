CREATE TABLE "aso_procedure_waivers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"company_id" uuid NOT NULL,
	"health_exam_id" uuid NOT NULL,
	"action" text NOT NULL,
	"procedure_code" text NOT NULL,
	"other_description" text,
	"reason_category" text,
	"justification" text NOT NULL,
	"revokes_id" uuid,
	"author_medico_id" uuid NOT NULL,
	"author_basis" text NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_aso_procedure_waivers_action" CHECK ("aso_procedure_waivers"."action" in ('waived','revoked')),
	CONSTRAINT "ck_aso_procedure_waivers_code" CHECK ("aso_procedure_waivers"."procedure_code" ~ '^[0-9]{4}$'),
	CONSTRAINT "ck_aso_procedure_waivers_other" CHECK (("aso_procedure_waivers"."procedure_code" = '9999') = ("aso_procedure_waivers"."other_description" is not null)),
	CONSTRAINT "ck_aso_procedure_waivers_reason" CHECK (("aso_procedure_waivers"."action" = 'waived') = ("aso_procedure_waivers"."revokes_id" is null)
        and ("aso_procedure_waivers"."action" = 'waived') = ("aso_procedure_waivers"."reason_category" is not null)
        and ("aso_procedure_waivers"."reason_category" is null or "aso_procedure_waivers"."reason_category" in ('not_required_on_occasion','normative_exception'))
        and ("aso_procedure_waivers"."revokes_id" is null or "aso_procedure_waivers"."revokes_id" <> "aso_procedure_waivers"."id")),
	CONSTRAINT "ck_aso_procedure_waivers_justification" CHECK (char_length(btrim("aso_procedure_waivers"."justification")) >= 15),
	CONSTRAINT "ck_aso_procedure_waivers_basis" CHECK ("aso_procedure_waivers"."author_basis" in ('examiner','coordinator'))
);
--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "health_exam_procedures" ADD COLUMN "result_status" text DEFAULT 'available' NOT NULL;--> statement-breakpoint
ALTER TABLE "health_exams" ADD COLUMN "clinical_exam_modality" text;--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" ADD CONSTRAINT "aso_procedure_waivers_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" ADD CONSTRAINT "fk_aso_procedure_waivers_company" FOREIGN KEY ("company_id","org_id") REFERENCES "public"."companies"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" ADD CONSTRAINT "fk_aso_procedure_waivers_exam" FOREIGN KEY ("health_exam_id","org_id","company_id") REFERENCES "public"."health_exams"("id","org_id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aso_procedure_waivers_id_scope" ON "aso_procedure_waivers" USING btree ("id","org_id","health_exam_id");--> statement-breakpoint
ALTER TABLE "aso_procedure_waivers" ADD CONSTRAINT "fk_aso_procedure_waivers_revokes" FOREIGN KEY ("revokes_id","org_id","health_exam_id") REFERENCES "public"."aso_procedure_waivers"("id","org_id","health_exam_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_aso_procedure_waivers_revokes" ON "aso_procedure_waivers" USING btree ("revokes_id");--> statement-breakpoint
CREATE INDEX "idx_aso_procedure_waivers_exam" ON "aso_procedure_waivers" USING btree ("org_id","health_exam_id","recorded_at");--> statement-breakpoint
ALTER TABLE "health_exam_procedures" ADD CONSTRAINT "ck_health_exam_procedures_result_status" CHECK ("health_exam_procedures"."result_status" in ('available','pending'));--> statement-breakpoint
ALTER TABLE "health_exams" ADD CONSTRAINT "ck_health_exams_clinical_modality" CHECK ("health_exams"."clinical_exam_modality" is null or "health_exams"."clinical_exam_modality" in ('in_person','remote'));--> statement-breakpoint
CREATE POLICY "aso_procedure_waivers_isolation" ON "aso_procedure_waivers" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
CREATE POLICY "aso_procedure_waivers_module_access" ON "aso_procedure_waivers" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.company_modules cm where cm.org_id = "aso_procedure_waivers"."org_id" and cm.company_id = "aso_procedure_waivers"."company_id" and cm.module = 'medicine' and cm.enabled = true)) WITH CHECK (exists (select 1 from public.company_modules cm where cm.org_id = "aso_procedure_waivers"."org_id" and cm.company_id = "aso_procedure_waivers"."company_id" and cm.module = 'medicine' and cm.enabled = true));--> statement-breakpoint
CREATE POLICY "aso_procedure_waivers_insert" ON "aso_procedure_waivers" AS RESTRICTIVE FOR INSERT TO "app_runtime" WITH CHECK ("aso_procedure_waivers"."recorded_by" = current_setting('app.current_actor', true)
        and exists (select 1 from public.medicos m where m.id = "aso_procedure_waivers"."author_medico_id" and m.org_id = "aso_procedure_waivers"."org_id" and m.profession = 'physician')
        and "aso_procedure_waivers"."author_medico_id" in (select public.actor_clinical_medico_ids("aso_procedure_waivers"."org_id"))
        and exists (select 1 from public.health_exams h where h.id = "aso_procedure_waivers"."health_exam_id" and h.org_id = "aso_procedure_waivers"."org_id" and h.company_id = "aso_procedure_waivers"."company_id"
          and (("aso_procedure_waivers"."author_basis" = 'examiner' and h.doctor_id = "aso_procedure_waivers"."author_medico_id")
            or ("aso_procedure_waivers"."author_basis" = 'coordinator' and exists (select 1 from public.pcmso_coordinator_assignments a
              where a.org_id = h.org_id and a.company_id = h.company_id and a.medico_id = "aso_procedure_waivers"."author_medico_id"
                and a.starts_on <= (now() at time zone 'America/Sao_Paulo')::date and (a.ends_on is null or a.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from public.pcmso_coordinator_assignments concurrent
        where concurrent.org_id = a.org_id and concurrent.company_id = a.company_id
          and concurrent.id <> a.id and concurrent.starts_on <= (now() at time zone 'America/Sao_Paulo')::date
          and (concurrent.ends_on is null or concurrent.ends_on >= (now() at time zone 'America/Sao_Paulo')::date)))))));--> statement-breakpoint
-- Custom (NOB-110): o índice único uq_aso_procedure_waivers_id_scope foi movido para antes da FK
-- composta da revogação, que depende dele.
-- Custom (NOB-110): a revogação aponta uma dispensa do mesmo procedimento no mesmo exame. Fica em
-- gatilho porque a policy de INSERT não pode consultar a própria tabela (recursão de RLS).
CREATE OR REPLACE FUNCTION public.aso_procedure_waivers_revoke_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
$$;--> statement-breakpoint
CREATE TRIGGER aso_procedure_waivers_revoke_guard BEFORE INSERT ON public.aso_procedure_waivers FOR EACH ROW EXECUTE FUNCTION public.aso_procedure_waivers_revoke_guard();--> statement-breakpoint
-- Custom (NOB-110): dispensas são só inclusão (sem UPDATE/DELETE para o app_runtime).
GRANT SELECT, INSERT ON public.aso_procedure_waivers TO app_runtime;--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.aso_procedure_waivers FROM app_runtime;--> statement-breakpoint
-- Custom (NOB-110): do complementar registrado, só a situação do resultado é editável.
GRANT UPDATE (result_status) ON public.health_exam_procedures TO app_runtime;
