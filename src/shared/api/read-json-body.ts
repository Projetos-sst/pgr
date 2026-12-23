import "server-only";
import { ValidationError } from "@/shared/errors/validation-error";

export async function readJsonBody(request: Pick<Request, "json">): Promise<unknown> {
  try {
    return await request.json();
  } catch (error) {
    // Request.json may reject with a SyntaxError from another runtime realm.
    if (
      error instanceof SyntaxError ||
      (typeof error === "object" &&
        error !== null &&
        "name" in error &&
        error.name === "SyntaxError")
    ) {
      throw new ValidationError("Corpo JSON inválido.");
    }
    throw error;
  }
}

/**
 * Corpo JSON **opcional**: só para rotas cujo `POST` sempre aceitou ir sem corpo (assinatura do
 * PGR e da OS, cujo body tem só campos opcionais). Corpo ausente ou só com espaços → `{}`;
 * qualquer outro texto precisa ser JSON válido, senão `ValidationError` (`422`) — antes o
 * `.catch(() => ({}))` também engolia JSON malformado.
 */
export async function readOptionalJsonBody(
  request: Pick<Request, "text">,
): Promise<unknown> {
  const raw = await request.text();
  if (raw.trim() === "") return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ValidationError("Corpo JSON inválido.");
  }
}
