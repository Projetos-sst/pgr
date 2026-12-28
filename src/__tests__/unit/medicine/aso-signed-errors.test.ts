/**
 * Mapeamento das recusas do banco no registro do ASO assinado (NOB-163): o 23514 só vira a
 * mensagem do ASO externo quando vem do gatilho da conferência de 6 campos; outro CHECK segue o
 * caminho genérico (o erro original sobe sem mapeamento).
 */
import { ForbiddenError } from "@/shared/auth/errors";
import { ValidationError } from "@/shared/errors/validation-error";
import {
  EXTERNAL_CONFERENCE_CONSTRAINT,
  EXTERNAL_CONFERENCE_REJECTED_MESSAGE,
  signedAsoInsertRejected,
} from "@/shared/db/repositories/aso-signed-errors";

/** O Drizzle embrulha o erro do driver em `cause`. */
const wrapped = (pg: Record<string, unknown>) =>
  Object.assign(new Error("Failed query"), { cause: Object.assign(new Error("pg"), pg) });

const thrown = (error: unknown) => {
  try {
    signedAsoInsertRejected(error);
  } catch (caught) {
    return caught;
  }
  throw new Error("deveria lançar");
};

describe("signedAsoInsertRejected", () => {
  it("23514 do gatilho da conferência externa → VALIDATION com a mensagem do ASO externo", () => {
    for (const error of [
      wrapped({ code: "23514", constraint_name: EXTERNAL_CONFERENCE_CONSTRAINT }),
      { code: "23514", constraint_name: "aso_signed_external_conference" },
    ]) {
      const result = thrown(error);
      expect(result).toBeInstanceOf(ValidationError);
      expect((result as Error).message).toBe(EXTERNAL_CONFERENCE_REJECTED_MESSAGE);
    }
  });

  it("outro CHECK (23514 de outra constraint ou sem constraint) não vira a mensagem do ASO externo", () => {
    for (const error of [
      wrapped({ code: "23514", constraint_name: "ck_aso_signed_uf" }),
      wrapped({ code: "23514", constraint_name: "ck_aso_signed_clinical_release" }),
      wrapped({ code: "23514" }),
    ]) {
      expect(thrown(error)).toBe(error);
    }
  });

  it("42501 → FORBIDDEN; 23505 sem a vigência única → VALIDATION de substituição; outro erro sobe", () => {
    expect(thrown(wrapped({ code: "42501" }))).toBeInstanceOf(ForbiddenError);
    const duplicate = thrown(wrapped({ code: "23505", constraint_name: "uq_x" }));
    expect(duplicate).toBeInstanceOf(ValidationError);
    expect((duplicate as Error).message).toMatch(/já foi substituído/);
    const other = new Error("conexão perdida");
    expect(thrown(other)).toBe(other);
  });
});
