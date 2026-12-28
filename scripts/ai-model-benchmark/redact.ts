import { inspect } from "node:util";

const MASK = "[REDACTED]";
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi;
const KEY_PATTERN = /sk-or-[A-Za-z0-9_-]+/g;
const AUTH_HEADER_PATTERN = /(["']?authorization["']?\s*[:=]\s*)(["'])?[^"'\n,}]+/gi;

export function redactSecrets(text: string, secrets: readonly string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret.length > 0) result = result.split(secret).join(MASK);
  }
  return result
    .replace(BEARER_PATTERN, `Bearer ${MASK}`)
    .replace(KEY_PATTERN, MASK)
    .replace(AUTH_HEADER_PATTERN, `$1${MASK}`);
}

export function redactValue(value: unknown, secrets: readonly string[]): string {
  const text =
    typeof value === "string" ? value : inspect(value, { depth: 6, breakLength: 120 });
  return redactSecrets(text, secrets);
}

export function redactedMessage(error: unknown, secrets: readonly string[]): string {
  const message = error instanceof Error ? error.message : String(error);
  return redactSecrets(message, secrets);
}
