/**
 * Predicado único do bypass dev da REST API (`/api/v1` sem sessão Clerk), usado pelo
 * `proxy.ts` (rota pública) e pelo `restHandler` (contexto vindo dos headers `x-dev-*`).
 *
 * Falha fechada. O bypass só liga com TODAS as condições abaixo:
 * - `DEV_API_AUTH_BYPASS === "true"` (valor exato);
 * - `APP_ENV` numa lista fechada de ambientes locais: `local`, `development` ou `test`
 *   (sem diferenciar maiúsculas). `sandbox`, `homolog`, `production`, ausente ou vazio
 *   → desligado. Uma homologação hospedada nunca liga o bypass, mesmo com a flag;
 * - `NODE_ENV` diferente de `production`. Todo build do Next (`next build`/`vercel build`,
 *   inclusive o do CD) fixa `production`, então nenhum deploy liga o bypass;
 * - nenhum marcador de plataforma hospedada (Vercel e similares) presente no ambiente.
 *
 * Cada variável é lida por nome explícito (sem iterar `process.env`), porque o Next só
 * expõe ao runtime do proxy as referências literais. Sem `server-only`: o `proxy.ts`
 * também importa.
 */
const LOCAL_APP_ENVS = new Set(["local", "development", "test"]);

/** Variáveis que indicam execução numa plataforma hospedada. */
export const HOSTED_PLATFORM_MARKERS = [
  "VERCEL",
  "VERCEL_ENV",
  "VERCEL_URL",
  "NETLIFY",
  "AWS_LAMBDA_FUNCTION_NAME",
  "K_SERVICE",
  "RENDER",
  "FLY_APP_NAME",
  "RAILWAY_ENVIRONMENT",
] as const;

type HostedMarker = (typeof HOSTED_PLATFORM_MARKERS)[number];

export type DevBypassEnv = {
  APP_ENV?: string;
  DEV_API_AUTH_BYPASS?: string;
  NODE_ENV?: string;
} & Partial<Record<HostedMarker, string>>;

export function isDevAuthBypassEnabledFor(env: DevBypassEnv): boolean {
  if (env.DEV_API_AUTH_BYPASS !== "true") return false;
  const appEnv = env.APP_ENV?.trim().toLowerCase() ?? "";
  if (!LOCAL_APP_ENVS.has(appEnv)) return false;
  if (env.NODE_ENV?.trim().toLowerCase() === "production") return false;
  return !HOSTED_PLATFORM_MARKERS.some((key) => (env[key] ?? "").trim() !== "");
}

/** O mesmo predicado sobre o `process.env` atual. */
export function isDevAuthBypassEnabled(): boolean {
  return isDevAuthBypassEnabledFor({
    APP_ENV: process.env.APP_ENV,
    DEV_API_AUTH_BYPASS: process.env.DEV_API_AUTH_BYPASS,
    NODE_ENV: process.env.NODE_ENV,
    VERCEL: process.env.VERCEL,
    VERCEL_ENV: process.env.VERCEL_ENV,
    VERCEL_URL: process.env.VERCEL_URL,
    NETLIFY: process.env.NETLIFY,
    AWS_LAMBDA_FUNCTION_NAME: process.env.AWS_LAMBDA_FUNCTION_NAME,
    K_SERVICE: process.env.K_SERVICE,
    RENDER: process.env.RENDER,
    FLY_APP_NAME: process.env.FLY_APP_NAME,
    RAILWAY_ENVIRONMENT: process.env.RAILWAY_ENVIRONMENT,
  });
}
