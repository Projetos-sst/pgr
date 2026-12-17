/**
 * Importa os Quadros 1 e 2 do Anexo I da NR-7 (Portaria MTP 567/2022) do PDF oficial para
 * `src/shared/domains/medicine/nr7-annex-i/annex-i.json` (NOB-110, F6c2, lacuna 7; desenho 08
 * §8.4).
 *
 * Nada é digitado à mão. O PDF é baixado à mão do site do Ministério do Trabalho (gov.br) e
 * passado como argumento; o texto sai do `pdftotext` (xpdf 4, modo `-table`; com poppler, que não
 * tem esse modo, usa `-layout`). A extração (`extractAnnexI`) falha fechada: com qualquer
 * problema estrutural (quadro ou cabeçalho não localizado, CAS partido ou com dígito verificador
 * errado), o arquivo sai com `status: "not_imported"`, a lista de problemas e NENHUMA linha. Com
 * extração limpa, toda linha sai `unverified` (não selecionável) até a conferência humana, que é
 * registrada no próprio arquivo (`verifiedBy`, `verifiedOn`) por revisão de código.
 *
 *   npx tsx scripts/medicine/import-nr7-annex-i.ts <nr-07.pdf> "<url>"
 *
 * Não comite o PDF: só o JSON, com fonte, URL e SHA-256. Revise o diff antes de commitar.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { format, resolveConfig } from "prettier";

import {
  annexIFileSchema,
  extractAnnexI,
  type AnnexIFile,
} from "../../src/shared/domains/medicine/nr7-annex-i/annex-i-file";

const SOURCE =
  "NR-7 (Portaria MTP nº 567/2022), Anexo I: Quadro 1 (IBE/EE) e Quadro 2 (IBE/SC)";

const [, , pdfPath, url] = process.argv;
if (!pdfPath || !url) {
  console.error(
    'Uso: npx tsx scripts/medicine/import-nr7-annex-i.ts <nr-07.pdf> "<url>"',
  );
  process.exit(1);
}

const raw = readFileSync(pdfPath);
if (raw.subarray(0, 5).toString("latin1") !== "%PDF-")
  throw new Error("O arquivo informado não é um PDF.");

function pdfText(path: string): string {
  const run = (mode: string) =>
    execFileSync("pdftotext", [mode, "-enc", "UTF-8", path, "-"], {
      maxBuffer: 64 * 1024 * 1024,
    }).toString("utf8");
  try {
    return run("-table");
  } catch {
    return run("-layout");
  }
}

const { entries, problems } = extractAnnexI(pdfText(pdfPath));
const file: AnnexIFile = annexIFileSchema.parse({
  source: SOURCE,
  url,
  sha256: createHash("sha256").update(raw).digest("hex"),
  importedOn: new Date().toISOString().slice(0, 10),
  status: problems.length ? "not_imported" : "imported",
  note: problems.length
    ? "Catálogo não importado: a extração automática do PDF oficial não foi confiável (ver problemas). Nenhuma linha foi gravada nem digitada à mão; o importador falha fechado. Próximo passo: curadoria (D7.1/D7.2) ou outra fonte oficial legível."
    : "Linhas extraídas automaticamente do PDF oficial. Todas não conferidas (não selecionáveis) até a conferência humana registrada neste arquivo. Valores só como texto.",
  problems,
  count: entries.length,
  entries,
});

const out = resolve("src/shared/domains/medicine/nr7-annex-i/annex-i.json");
// Mesmo formato do `prettier --check` do CI: reimportar não gera diff de formatação.
void (async () => {
  const options = { ...(await resolveConfig(out)), parser: "json" };
  writeFileSync(out, await format(JSON.stringify(file), options));
  console.log(
    file.status === "imported"
      ? `${file.count} linhas (não conferidas) gravadas em ${out}`
      : `Catálogo NÃO importado (${problems.length} problema(s)); arquivo vazio gravado em ${out}`,
  );
  for (const problem of problems) console.log(`  - ${problem}`);
})();
