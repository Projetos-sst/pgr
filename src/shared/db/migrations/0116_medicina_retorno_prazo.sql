ALTER TABLE "health_exam_work_restrictions" DROP CONSTRAINT "ck_health_exam_work_restrictions_kind";--> statement-breakpoint
ALTER TABLE "employee_absences" ADD COLUMN "return_exam_link_basis" text;--> statement-breakpoint
ALTER TABLE "employee_absences" ADD COLUMN "return_exam_late_reason" text;--> statement-breakpoint
ALTER TABLE "health_exam_work_restrictions" ADD CONSTRAINT "ck_health_exam_work_restrictions_kind" CHECK (("health_exam_work_restrictions"."kind" in ('restriction','gradual_return') and "health_exam_work_restrictions"."restriction" is not null and btrim("health_exam_work_restrictions"."restriction") <> '') or ("health_exam_work_restrictions"."kind" = 'withdrawal' and "health_exam_work_restrictions"."restriction" is null));--> statement-breakpoint
ALTER TABLE "employee_absences" ADD CONSTRAINT "ck_employee_absences_return_link_basis" CHECK (("employee_absences"."return_exam_link_basis" is null or "employee_absences"."return_exam_link_basis" in ('window','late'))
        and (("employee_absences"."return_exam_link_basis" is not distinct from 'late') = ("employee_absences"."return_exam_late_reason" is not null))
        and ("employee_absences"."return_exam_late_reason" is null or char_length(btrim("employee_absences"."return_exam_late_reason")) between 10 and 1000));--> statement-breakpoint
-- Custom (NOB-110, F6a, lacuna 6, D6.3): a guarda do afastamento passa a aceitar o vínculo do exame
-- de retorno feito DEPOIS do retorno ("late", cumprido com atraso, com motivo: CHECK da tabela). O
-- vínculo na janela ("window" ou legado nulo) segue igual ao da 0103. Mudar a base ou o motivo de um
-- vínculo existente passa pela mesma conferência. Sem exame vinculado, base e motivo ficam vazios
-- (inclusive quando a exclusão do exame desfaz o vínculo). Mesmo nome e mesmo gatilho da 0103.
CREATE OR REPLACE FUNCTION public.employee_absences_closed_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  exam record;
BEGIN
  IF OLD.returned_on IS NOT NULL THEN
    IF (NEW.starts_on, NEW.return_recorded_by, NEW.return_recorded_at,
        NEW.cancelled_at, NEW.cancelled_by, NEW.cancel_reason)
       IS DISTINCT FROM
       (OLD.starts_on, OLD.return_recorded_by, OLD.return_recorded_at,
        OLD.cancelled_at, OLD.cancelled_by, OLD.cancel_reason) THEN
      RAISE EXCEPTION 'Afastamento com retorno confirmado: só o vínculo do exame e a correção do retorno mudam.'
        USING ERRCODE = '42501';
    END IF;
    IF (NEW.returned_on, NEW.ends_on) IS DISTINCT FROM (OLD.returned_on, OLD.ends_on)
       AND (NEW.returned_on IS NULL OR OLD.return_exam_id IS NOT NULL
         OR NEW.return_exam_id IS NOT NULL) THEN
      RAISE EXCEPTION 'A data do retorno só é corrigida sem exame de retorno vinculado.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.return_exam_id IS NULL THEN
    NEW.return_exam_link_basis := NULL;
    NEW.return_exam_late_reason := NULL;
  ELSIF NEW.return_exam_id IS DISTINCT FROM OLD.return_exam_id
     OR NEW.return_exam_link_basis IS DISTINCT FROM OLD.return_exam_link_basis
     OR NEW.return_exam_late_reason IS DISTINCT FROM OLD.return_exam_late_reason THEN
    SELECT h.employee_id, h.exam_type, h.performed_at INTO exam
      FROM public.health_exams h
      WHERE h.id = NEW.return_exam_id AND h.org_id = NEW.org_id;
    IF NOT FOUND OR exam.employee_id <> NEW.employee_id OR exam.exam_type <> 'return_to_work'
       OR NEW.returned_on IS NULL THEN
      RAISE EXCEPTION 'Exame de retorno fora da regra do vínculo (funcionário, tipo ou data).'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.return_exam_link_basis = 'late' THEN
      IF exam.performed_at <= NEW.returned_on THEN
        RAISE EXCEPTION 'O vínculo com atraso é só para exame feito depois da data do retorno.'
          USING ERRCODE = '23514';
      END IF;
      -- Revisão F6a (P2): o exame com atraso é anterior ao início do afastamento seguinte.
      IF EXISTS (
        SELECT 1 FROM public.employee_absences nxt
        WHERE nxt.org_id = NEW.org_id AND nxt.employee_id = NEW.employee_id
          AND nxt.id <> NEW.id AND nxt.cancelled_at IS NULL
          AND nxt.starts_on > NEW.starts_on AND nxt.starts_on <= exam.performed_at
      ) THEN
        RAISE EXCEPTION 'O exame com atraso precisa ser anterior ao início do afastamento seguinte.'
          USING ERRCODE = '23514';
      END IF;
    ELSIF exam.performed_at > NEW.returned_on
       OR exam.performed_at < greatest(NEW.starts_on, NEW.returned_on - 15) THEN
      RAISE EXCEPTION 'Exame de retorno fora da regra do vínculo (funcionário, tipo ou data).'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- Custom: o app_runtime grava a base e o motivo do vínculo (mesmo padrão de coluna da 0070/0103).
GRANT UPDATE (return_exam_link_basis, return_exam_late_reason) ON public.employee_absences TO app_runtime;
