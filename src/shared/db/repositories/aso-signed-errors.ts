import "server-only";

import { ForbiddenError } from "@/shared/auth/errors";
import { EXAMINER_RECORD_CONSTRAINTS } from "@/shared/domains/medicine/aso-clinical-record";
import { ValidationError } from "@/shared/errors/validation-error";

import { signedCurrentConflict } from "./signed-current";

/** Constraint lógica levantada pelo gatilho da conferência de 6 campos (migration 0098). */
export const EXTERNAL_CONFERENCE_CONSTRAINT = "aso_signed_external_conference";

export const EXTERNAL_CONFERENCE_REJECTED_MESSAGE =
  "Registro recusado pelo banco: o ASO da clínica externa não confere com o exame.";

const MAX_CAUSE_DEPTH = 5;

/** Primeiro erro do Postgres na cadeia `cause` (o Drizzle embrulha o erro do driver). */
function pgError(error: unknown): { code?: string; constraint_name?: string } | null {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && current; depth += 1) {
    if (typeof current !== "object") return null;
    const pg = current as { code?: string; constraint_name?: string; cause?: unknown };
    if (typeof pg.code === "string" && /^[0-9A-Z]{5}$/.test(pg.code)) return pg;
    current = pg.cause;
  }
  return null;
}

/**
 * Recusa do banco no registro do ASO assinado → erro de domínio. 23514 só vira a mensagem do ASO
 * externo quando vem do gatilho da conferência de 6 campos; qualquer outro CHECK segue sem
 * mapeamento (erro inesperado, como antes).
 */
export function signedAsoInsertRejected(error: unknown): never {
  const pg = pgError(error);
  if (pg?.code === "42501")
    throw new ForbiddenError(
      "Registro recusado pelo banco: confira se você é o examinador verificado do exame (fluxo A) ou da equipe do escritório (fluxo B).",
    );
  const currentConflict = signedCurrentConflict(error, "aso_signed_current_unique");
  if (currentConflict) throw currentConflict;
  if (pg?.code === "23505")
    throw new ValidationError("Este documento já foi substituído.");
  if (pg?.code === "23514" && pg.constraint_name === EXTERNAL_CONFERENCE_CONSTRAINT)
    throw new ValidationError(EXTERNAL_CONFERENCE_REJECTED_MESSAGE);
  examinerPrerequisitesRejected(error);
  throw error;
}

/** Exame anulado (NOB-110, F2a, 0108): continua no prontuário, mas não recebe ASO nem confirmação. */
export const ASO_EXAM_ANNULLED_MESSAGE =
  "O registro deste exame foi anulado: ele continua no prontuário, mas não recebe ASO assinado nem confirmação de apto ou inapto.";

/** Gatilho do backstop do fluxo A (NOB-110, auditoria C-02/C-09, migration 0107). */
export const EXAMINER_PREREQUISITES_CONSTRAINT = "aso_examiner_prerequisites";

/**
 * Recusa do gatilho do fluxo A (prévia, confirmação do examinador, ASO assinado pelo examinador) →
 * VALIDATION com a mensagem do banco (texto de produto, sem dado clínico). Outros erros: nada.
 */
export function examinerPrerequisitesRejected(error: unknown): void {
  const pg = pgError(error) as {
    code?: string;
    constraint_name?: string;
    message?: string;
  } | null;
  if (pg?.code === "23514" && pg.constraint_name === EXAMINER_PREREQUISITES_CONSTRAINT)
    throw new ValidationError(
      `Registro recusado pelo banco: ${pg.message ?? "o exame tem pendência clínica."}`,
    );
  // NOB-110 (F2a, 0108): gatilho do exame anulado (backstop da conferência do repositório).
  if (pg?.code === "23514" && pg.constraint_name === "health_exam_annulled")
    throw new ValidationError(ASO_EXAM_ANNULLED_MESSAGE);
  // NOB-110 (F2b, migration 0110): ASO do fluxo A ou confirmação sem o registro clínico do
  // examinador.
  const constraint = pg?.constraint_name;
  if (
    pg?.code === "23514" &&
    constraint &&
    Object.hasOwn(EXAMINER_RECORD_CONSTRAINTS, constraint)
  )
    throw new ValidationError(
      EXAMINER_RECORD_CONSTRAINTS[constraint as keyof typeof EXAMINER_RECORD_CONSTRAINTS],
    );
}
