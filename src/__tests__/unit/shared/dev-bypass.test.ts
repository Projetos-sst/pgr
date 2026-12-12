/**
 * Bypass dev da REST API falha fechado. Só liga em ambiente LOCAL explícito
 * (`APP_ENV` local/development/test), fora de build de produção (`NODE_ENV`) e fora de
 * plataforma hospedada (Vercel e similares), com a flag exata. Homologação (`sandbox`,
 * `homolog`) e produção nunca ligam, mesmo com a flag (G-01 da auditoria de 12/12/2026).
 */
import {
  HOSTED_PLATFORM_MARKERS,
  isDevAuthBypassEnabled,
  isDevAuthBypassEnabledFor,
} from "@/shared/api/dev-bypass";

const ON = { DEV_API_AUTH_BYPASS: "true" } as const;

describe("isDevAuthBypassEnabledFor", () => {
  it.each([
    ["APP_ENV ausente", { ...ON }],
    ["APP_ENV vazio", { ...ON, APP_ENV: "" }],
    ["APP_ENV só com espaços", { ...ON, APP_ENV: "   " }],
    ["production", { ...ON, APP_ENV: "production" }],
    ["PRODUCTION", { ...ON, APP_ENV: "PRODUCTION" }],
    [" Production ", { ...ON, APP_ENV: " Production " }],
    ["sandbox (homologação hospedada)", { ...ON, APP_ENV: "sandbox" }],
    ["homolog", { ...ON, APP_ENV: "homolog" }],
    ["staging", { ...ON, APP_ENV: "staging" }],
    ["preview", { ...ON, APP_ENV: "preview" }],
  ])("%s → desligado", (_label, env) => {
    expect(isDevAuthBypassEnabledFor(env)).toBe(false);
  });

  it.each(["local", "development", "test", " LOCAL "])(
    '%s com flag "true" → ligado',
    (appEnv) => {
      expect(isDevAuthBypassEnabledFor({ ...ON, APP_ENV: appEnv })).toBe(true);
    },
  );

  it.each([undefined, "", "false", "TRUE", "1", "yes"])(
    'flag %p diferente de "true" → desligado',
    (flag) => {
      expect(
        isDevAuthBypassEnabledFor({ APP_ENV: "local", DEV_API_AUTH_BYPASS: flag }),
      ).toBe(false);
    },
  );

  it.each(["production", "PRODUCTION", " production "])(
    "build de produção (NODE_ENV=%p) → desligado mesmo com APP_ENV=local",
    (nodeEnv) => {
      expect(
        isDevAuthBypassEnabledFor({ ...ON, APP_ENV: "local", NODE_ENV: nodeEnv }),
      ).toBe(false);
    },
  );

  it.each(["development", "test", undefined])(
    "NODE_ENV=%p não bloqueia o ambiente local",
    (nodeEnv) => {
      expect(
        isDevAuthBypassEnabledFor({ ...ON, APP_ENV: "local", NODE_ENV: nodeEnv }),
      ).toBe(true);
    },
  );

  it.each(HOSTED_PLATFORM_MARKERS.map((k) => [k]))(
    "plataforma hospedada (%s definido) → desligado mesmo com APP_ENV=local",
    (marker) => {
      expect(isDevAuthBypassEnabledFor({ ...ON, APP_ENV: "local", [marker]: "1" })).toBe(
        false,
      );
    },
  );

  it("marcador presente mas vazio não conta como plataforma hospedada", () => {
    expect(isDevAuthBypassEnabledFor({ ...ON, APP_ENV: "local", VERCEL: "  " })).toBe(
      true,
    );
  });

  it("homologação da Vercel (APP_ENV=sandbox, VERCEL=1, NODE_ENV=production) → desligado", () => {
    expect(
      isDevAuthBypassEnabledFor({
        ...ON,
        APP_ENV: "sandbox",
        VERCEL: "1",
        VERCEL_ENV: "production",
        NODE_ENV: "production",
      }),
    ).toBe(false);
  });
});

describe("isDevAuthBypassEnabled (process.env)", () => {
  const ENV = process.env;
  afterEach(() => {
    process.env = ENV;
  });

  function withEnv(extra: Record<string, string | undefined>) {
    const next: Record<string, string | undefined> = { ...ENV, ...extra };
    for (const k of HOSTED_PLATFORM_MARKERS) if (!(k in extra)) delete next[k];
    process.env = next as NodeJS.ProcessEnv;
  }

  it("sem APP_ENV no processo → desligado", () => {
    withEnv({ DEV_API_AUTH_BYPASS: "true" });
    delete process.env.APP_ENV;
    expect(isDevAuthBypassEnabled()).toBe(false);
  });

  it("APP_ENV=local e flag ligada → ligado", () => {
    withEnv({ APP_ENV: "local", DEV_API_AUTH_BYPASS: "true" });
    expect(isDevAuthBypassEnabled()).toBe(true);
  });

  it("APP_ENV=sandbox e flag ligada → desligado", () => {
    withEnv({ APP_ENV: "sandbox", DEV_API_AUTH_BYPASS: "true" });
    expect(isDevAuthBypassEnabled()).toBe(false);
  });

  it("VERCEL=1 no processo → desligado", () => {
    withEnv({ APP_ENV: "local", DEV_API_AUTH_BYPASS: "true", VERCEL: "1" });
    expect(isDevAuthBypassEnabled()).toBe(false);
  });
});
