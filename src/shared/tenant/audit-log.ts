export type TenantEventOutcome = "ok" | "blocked" | "rejected";

export type TenantAuditFields = {
  operation: string;
  outcome: TenantEventOutcome;
  requestId?: string;
  orgId?: string | null;
  userId?: string | null;
  /** Mensagem do erro inesperado (sem stack/PII) — sem isso o 500 é indiagnosticável. */
  error?: string;
  /**
   * Condição concreta por trás do `outcome` (ex.: `no_membership` vs
   * `lost_access` num bloqueio). Sem isso, dois estados muito diferentes ficam
   * indistinguíveis no log. Identificador fixo, nunca texto livre com PII.
   */
  reason?: string;
};

export function logTenantEvent(level: "info" | "error", fields: TenantAuditFields): void {
  const line = JSON.stringify({ level, ...fields });
  if (level === "error") {
    console.error(line);
    return;
  }
  console.log(line);
}

/**
 * Mensagem de erro inesperado pronta para log, sem os valores da query: o erro
 * do Drizzle é `Failed query: <sql>\nparams: <valores>`, e os valores podem ser
 * texto livre do usuário (ex.: observações de um exame). Mantém o SQL (com `$1`…)
 * para o 500 continuar diagnosticável.
 */
export function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const paramsAt = message.indexOf("\nparams:");
  return paramsAt === -1 ? message : `${message.slice(0, paramsAt)}\nparams: [omitidos]`;
}

/**
 * Resumo do erro para log quando nem a mensagem é segura (revisão F9, P3): só o nome e o código
 * (do erro ou da primeira causa que tiver um). A mensagem e o corpo podem trazer o prompt da IA
 * ou dados digitados pelo visitante (parâmetros da query).
 */
export function errorSummary(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  let current: unknown = error;
  let code: string | null = null;
  for (let depth = 0; depth < 5 && current && !code; depth += 1) {
    const candidate = (current as { code?: unknown }).code;
    if (typeof candidate === "string" || typeof candidate === "number")
      code = String(candidate);
    current = (current as { cause?: unknown }).cause;
  }
  return code ? `${error.name} (${code})` : error.name;
}
