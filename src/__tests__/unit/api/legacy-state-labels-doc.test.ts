/**
 * Revisão da P6 (nit): a REST continua devolvendo os rótulos antigos de estado
 * (`signatureLabel`, `statusLabel`) por compatibilidade, enquanto a UI usa o vocabulário de
 * `domains/documents/lifecycle.ts`. O contrato não muda; a divergência tem de estar escrita no
 * `api-design.md`, para ninguém tomar o rótulo da REST pelo da tela.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const DOC = readFileSync(
  join(__dirname, "..", "..", "..", "..", "docs", "api", "api-design.md"),
  "utf8",
);

describe("api-design: rótulos legados de estado", () => {
  const section = DOC.split(/\n(?=#{2,3} )/).find((part) =>
    part.startsWith("### Rótulos de estado na REST"),
  );

  it("tem a seção que explica a divergência", () => {
    expect(section).toBeDefined();
  });

  it.each([
    "`signatureLabel`",
    "`statusLabel`",
    "lifecycle.ts",
    "legado",
    "compatibilidade",
  ])("a seção cita %s", (text) => {
    expect(section ?? "").toContain(text);
  });
});
