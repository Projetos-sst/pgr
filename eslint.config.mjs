import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

import browserStorage from "./eslint.browser-storage.cjs";

const noDbInClientBundle = {
  patterns: [
    {
      group: ["@/shared/db", "@/shared/db/**"],
      message:
        "Drizzle/Postgres não pode vazar para o bundle do cliente. Importe @/shared/db apenas em route handlers, Server Actions ou módulos server-only.",
    },
  ],
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Mockups de design-comp (fonte visual do redesign) — não são código da app.
    "sst-project/**",
    // Worktrees/artefatos de sessão do Claude Code (espelha o .prettierignore).
    ".claude/**",
  ]),
  {
    files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", noDbInClientBundle],
    },
  },
  {
    files: ["src/app/api/**/*.{ts,tsx}", "src/app/**/route.{ts,tsx}"],
    rules: {
      "no-restricted-imports": "off",
    },
  },
  // CommonJS build scripts (and their unit test) legitimately use require().
  {
    files: ["scripts/**/*.js", "src/__tests__/unit/scripts/**/*.test.ts"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  // F8 · P10: sem localStorage/sessionStorage fora da allowlist justificada.
  browserStorage.browserStorageConfig(),
  // Prefixo `_` marca parâmetro/variável intencionalmente não usado.
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
]);

export default eslintConfig;
