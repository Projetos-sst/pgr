ALTER TABLE "pcmso_analytical_reports" ADD COLUMN "supersedes_report_id" uuid;--> statement-breakpoint
ALTER TABLE "pcmso_analytical_reports" ADD COLUMN "revision_reason" text;--> statement-breakpoint
ALTER TABLE "pcmso_analytical_reports" ADD COLUMN "schema_version" integer GENERATED ALWAYS AS (coalesce(((content ->> 'schemaVersion'))::integer, 1)) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "pcmso_analytical_reports" ADD CONSTRAINT "fk_pcmso_analytical_reports_supersedes" FOREIGN KEY ("supersedes_report_id","org_id","company_id") REFERENCES "public"."pcmso_analytical_reports"("id","org_id","company_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pcmso_analytical_reports_supersedes" ON "pcmso_analytical_reports" USING btree ("supersedes_report_id");--> statement-breakpoint
ALTER TABLE "pcmso_analytical_reports" ADD CONSTRAINT "ck_pcmso_analytical_reports_revision" CHECK (("pcmso_analytical_reports"."supersedes_report_id" is null) = ("pcmso_analytical_reports"."revision_reason" is null)
        and ("pcmso_analytical_reports"."revision_reason" is null or char_length("pcmso_analytical_reports"."revision_reason") between 10 and 2000));--> statement-breakpoint
-- Retificação do relatório analítico (NOB-110, F4; D9): a nova versão substitui a MAIS RECENTE
-- da empresa, no mesmo período e com o mesmo relatório anterior. A consulta à própria tabela fica
-- no trigger (numa policy daria recursão, 42P17). INVOKER: lê sob o RLS de quem grava.
CREATE OR REPLACE FUNCTION public.pcmso_analytical_report_revision_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  target public.pcmso_analytical_reports%ROWTYPE;
BEGIN
  IF NEW.supersedes_report_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO target FROM public.pcmso_analytical_reports r
   WHERE r.id = NEW.supersedes_report_id AND r.org_id = NEW.org_id AND r.company_id = NEW.company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A versão retificada não existe nesta empresa.'
      USING ERRCODE = '23514', CONSTRAINT = 'analytical_report_revision_target';
  END IF;
  IF NEW.period_start <> target.period_start OR NEW.period_end <> target.period_end THEN
    RAISE EXCEPTION 'A retificação mantém o período da versão substituída.'
      USING ERRCODE = '23514', CONSTRAINT = 'analytical_report_revision_period';
  END IF;
  IF NEW.previous_report_id IS DISTINCT FROM target.previous_report_id THEN
    RAISE EXCEPTION 'A retificação mantém o relatório anterior da versão substituída.'
      USING ERRCODE = '23514', CONSTRAINT = 'analytical_report_revision_previous';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.pcmso_analytical_reports r
     WHERE r.org_id = NEW.org_id AND r.company_id = NEW.company_id AND r.version > target.version
  ) THEN
    RAISE EXCEPTION 'Só a versão mais recente do relatório analítico é retificada.'
      USING ERRCODE = '23514', CONSTRAINT = 'analytical_report_revision_latest';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pcmso_analytical_report_revision_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER pcmso_analytical_report_revision_guard BEFORE INSERT ON public.pcmso_analytical_reports
  FOR EACH ROW EXECUTE FUNCTION public.pcmso_analytical_report_revision_guard();
--> statement-breakpoint
GRANT SELECT, INSERT ON public.pcmso_analytical_reports TO app_runtime;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.pcmso_analytical_reports FROM app_runtime;
