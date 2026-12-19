CREATE TYPE "public"."clinic_status" AS ENUM('active', 'inactive');--> statement-breakpoint
CREATE TABLE "clinics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"cnpj" text,
	"zip_code" text,
	"street" text,
	"number" text,
	"complement" text,
	"district" text,
	"city" text,
	"state" text,
	"phone" text,
	"email" text,
	"contact_name" text,
	"notes" text,
	"status" "clinic_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_clinics_id_org" UNIQUE("id","org_id"),
	CONSTRAINT "ck_clinics_name" CHECK (length(btrim("clinics"."name")) > 0),
	CONSTRAINT "ck_clinics_cnpj" CHECK ("clinics"."cnpj" is null or "clinics"."cnpj" ~ '^[0-9A-Z]{14}$')
);
--> statement-breakpoint
ALTER TABLE "clinics" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "medical_exam_plan_items" ADD COLUMN "exam_types" text[];--> statement-breakpoint
ALTER TABLE "medical_exam_plan_items" ADD COLUMN "periodicity_months" integer;--> statement-breakpoint
ALTER TABLE "medical_exam_plan_items" ADD COLUMN "clinic_id" uuid;--> statement-breakpoint
ALTER TABLE "medical_exam_plan_items" ADD COLUMN "ges_id" uuid;--> statement-breakpoint
ALTER TABLE "clinics" ADD CONSTRAINT "clinics_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_clinics_org_name" ON "clinics" USING btree ("org_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_clinics_org_cnpj" ON "clinics" USING btree ("org_id","cnpj");--> statement-breakpoint
ALTER TABLE "medical_exam_plan_items" ADD CONSTRAINT "fk_exam_plan_items_clinic" FOREIGN KEY ("clinic_id","org_id") REFERENCES "public"."clinics"("id","org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_exam_plan_items_clinic" ON "medical_exam_plan_items" USING btree ("org_id","clinic_id");--> statement-breakpoint
ALTER TABLE "medical_exam_plan_items" ADD CONSTRAINT "ck_exam_plan_items_exam_types" CHECK ("medical_exam_plan_items"."exam_types" is null or "medical_exam_plan_items"."exam_types" <@ array['admissional','periodic','change_of_function','return_to_work','dismissal']::text[]);--> statement-breakpoint
ALTER TABLE "medical_exam_plan_items" ADD CONSTRAINT "ck_exam_plan_items_periodicity_months" CHECK ("medical_exam_plan_items"."periodicity_months" is null or "medical_exam_plan_items"."periodicity_months" between 1 and 60);--> statement-breakpoint
ALTER TABLE "medical_exam_plan_items" ADD CONSTRAINT "ck_exam_plan_items_periodic_months" CHECK ("medical_exam_plan_items"."exam_types" is null or "medical_exam_plan_items"."decision" = 'removed' or not ('periodic' = any("medical_exam_plan_items"."exam_types")) or "medical_exam_plan_items"."periodicity_months" is not null);--> statement-breakpoint
CREATE POLICY "clinics_isolation" ON "clinics" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
-- Custom (NOB-109/NOB-122): cadastro de clínicas é CRUD normal do escritório.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinics TO app_runtime;--> statement-breakpoint
DROP TRIGGER IF EXISTS set_updated_at_clinics ON public.clinics;--> statement-breakpoint
CREATE TRIGGER set_updated_at_clinics BEFORE UPDATE ON public.clinics
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
-- Custom (NOB-109): a coordenadora ajusta tipos, meses e clínica dos itens do rascunho (mesma policy de UPDATE).
GRANT UPDATE (exam_types, periodicity_months, clinic_id) ON public.medical_exam_plan_items TO app_runtime;
