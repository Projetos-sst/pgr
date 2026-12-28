import type { z } from "zod";

/**
 * Campos que o schema zod do formulário exige (§6, "Obrigatório × opcional"; G-20, G-39).
 * Derivado do próprio schema — os campos que um envio vazio rejeita —, para que o "*"
 * da tela nunca divirja da validação do servidor. Mesma técnica do teste de coerência
 * das dicas da Trilha (P1). Só o primeiro nível do caminho conta (o `name` do campo).
 */
export function requiredFieldsOf(schema: z.ZodType): ReadonlySet<string> {
  const result = schema.safeParse({});
  if (result.success) return new Set();
  return new Set(
    result.error.issues
      .filter((issue) => issue.path.length > 0)
      .map((issue) => String(issue.path[0])),
  );
}
