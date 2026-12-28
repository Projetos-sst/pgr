/**
 * @jest-environment node
 *
 * F8 · P10 (§6, "Rascunhos" e "Dado clínico"): a regra do ESLint proíbe
 * `localStorage`/`sessionStorage` no código da aplicação, fora da allowlist
 * justificada. Usa a mesma configuração que o `eslint.config.mjs` importa.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { Linter } from "eslint";

type AllowlistEntry = { file: string; reason: string };
type StorageModule = {
  BROWSER_STORAGE_ALLOWLIST: AllowlistEntry[];
  browserStorageConfig: () => Linter.Config;
};

const ROOT = process.cwd();
const storage = jest.requireActual<StorageModule>(
  path.join(ROOT, "eslint.browser-storage.cjs"),
);

function lint(code: string, relativeFile: string) {
  const linter = new Linter({ configType: "flat", cwd: ROOT });
  return (
    linter
      // O primeiro bloco só garante que todo .ts/.tsx tem configuração (como no projeto),
      // para um arquivo fora da regra dar "sem erros" e não "sem configuração".
      .verify(code, [{ files: ["**/*.{ts,tsx}"] }, storage.browserStorageConfig()], {
        filename: path.join(ROOT, relativeFile),
      })
      .map((message) => message.ruleId)
  );
}

const APP_FILE = "src/app/(protected)/employees/_components/employee-form.tsx";

describe("regra de storage do navegador", () => {
  it.each([
    ['localStorage.setItem("rascunho", "{}");', "no-restricted-globals"],
    ['sessionStorage.getItem("exame");', "no-restricted-globals"],
    ['window.localStorage.setItem("x", "1");', "no-restricted-properties"],
    ["const s = window.sessionStorage;", "no-restricted-properties"],
    ["globalThis.localStorage.clear();", "no-restricted-properties"],
  ])("falha fora da allowlist: %s", (code, rule) => {
    expect(lint(code, APP_FILE)).toContain(rule);
  });

  it("código sem storage passa", () => {
    expect(lint('const draft = { name: "x" };', APP_FILE)).toEqual([]);
  });

  it("arquivos da allowlist passam, e cada exceção tem motivo e existe", () => {
    for (const entry of storage.BROWSER_STORAGE_ALLOWLIST) {
      expect(entry.reason.length).toBeGreaterThan(20);
      expect(() => readFileSync(path.join(ROOT, entry.file))).not.toThrow();
      expect(lint('localStorage.getItem("k");', entry.file)).toEqual([]);
    }
  });

  it("testes podem simular o storage", () => {
    expect(
      lint(
        'localStorage.setItem("k", "1");',
        "src/__tests__/unit/notifications-bell.test.tsx",
      ),
    ).toEqual([]);
  });

  it("o eslint.config.mjs usa esta configuração", () => {
    const config = readFileSync(path.join(ROOT, "eslint.config.mjs"), "utf8");
    expect(config).toContain('from "./eslint.browser-storage.cjs"');
    expect(config).toContain("browserStorage.browserStorageConfig()");
  });
});
