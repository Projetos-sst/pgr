/**
 * Importa os Quadros 1 e 2 do Anexo I da NR-7 (Portaria MTP 567/2022) do PDF oficial para
 * `src/shared/domains/medicine/nr7-annex-i/annex-i.json` (NOB-110, F6c2, lacuna 7; desenho 08
 * §8.4; curadoria no doc 11 da execução 2026-12-12).
 *
 * Nada é digitado à mão. O PDF é baixado do site do Ministério do Trabalho (gov.br) para um
 * diretório próprio e passado como argumento. As células saem de
 * `scripts/medicine/nr7-annex-i-extract.py` (PyMuPDF, `python -I`, dois métodos independentes e a
 * comparação dos dois); a montagem (`buildAnnexIFile`) falha fechada: SHA-256 diferente do oficial,
 * problema de extração ou divergência entre os métodos sem resolução registrada abaixo gravam o
 * arquivo com `status: "not_imported"`, a lista de problemas e NENHUMA linha. Com extração limpa,
 * toda linha sai `unverified` (indisponível) até a validação clínica registrada no próprio arquivo
 * (`verifiedBy`, `verifiedOn`) por revisão de código.
 *
 *   npx tsx scripts/medicine/import-nr7-annex-i.ts <nr-07.pdf> "<url>"            grava o JSON
 *   npx tsx scripts/medicine/import-nr7-annex-i.ts <nr-07.pdf> "<url>" --dry-run  só compara
 *   npx tsx scripts/medicine/import-nr7-annex-i.ts --check                        valida o JSON
 *
 * `--dry-run` não grava: monta o arquivo e diz se difere do commitado (ignorando `importedOn`).
 * `--check` não lê o PDF: valida o JSON commitado contra o schema. Nenhum modo usa banco.
 * Não comite o PDF: só o JSON, com fonte, URL e SHA-256. Revise o diff antes de commitar.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { format, resolveConfig } from "prettier";

import {
  annexIExtractionSchema,
  annexIFileSchema,
  buildAnnexIFile,
  type AnnexIDivergenceResolution,
  type AnnexIFile,
  type AnnexITextRemark,
} from "../../src/shared/domains/medicine/nr7-annex-i/annex-i-file";

const SOURCE =
  "NR-7 (Portaria MTP nº 567/2022), Anexo I: Quadro 1 (IBE/EE) e Quadro 2 (IBE/SC)";
const OUT = resolve("src/shared/domains/medicine/nr7-annex-i/annex-i.json");
const EXTRACTOR = resolve("scripts/medicine/nr7-annex-i-extract.py");

/**
 * Divergências A × B que não são só de espaços, examinadas na imagem da página do PDF oficial
 * (doc 11). Uma divergência nova, ou com outro texto, impede a importação.
 */
const RESOLUTIONS: AnnexIDivergenceResolution[] = [
  {
    quadro: 1,
    page: 8,
    field: "agent",
    a: "2-metoxietanol e 2-metoxietilacetato",
    b: "2-metoxietanol e",
    resolution:
      "Na página 8 a célula do indicador cobre duas células de substância (2-metoxietanol e 2-metoxietilacetato). O método A lê as duas; o B só a primeira linha da célula mesclada. Mantido o A.",
  },
  {
    quadro: 1,
    page: 8,
    field: "cas",
    a: "109-86-4 109-49-6",
    b: "109-86-4",
    resolution:
      "Mesma célula mesclada: dois números CAS impressos, um por substância. O B só lê o primeiro. Mantido o A (o segundo é recusado na validação estrutural).",
  },
];

/**
 * Texto impresso mantido como está, com a observação para o curador (palavra partida pela
 * diagramação do PDF ou grafia a confirmar). Nada aqui altera o registro.
 */
const REMARKS: AnnexITextRemark[] = [
  ...[
    "hexametilenodia mina",
    "Metahemoglobin a",
    "hemoglobin a",
    "Metilisobutilceto na",
    "Dimetilacetami da",
    "Dimetilformamid a",
    "ativid ade",
    "ciclohexanodiol( H)",
    "(2,5H D)",
  ].map((text) => ({
    text,
    remark: `Palavra partida pela quebra de linha do PDF ("${text}"); mantida como impressa.`,
  })),
  ...[
    "Tetracloretile",
    "Tetracloroetieno",
    "(nacetilcisteína)",
    "4clorocatecol",
    "Nmetilacetamida",
    "Nmetilformamida",
    "metilcarbemoil",
  ].map((text) => ({
    text,
    remark: `Grafia a confirmar na fonte ("${text}"); mantida como impressa.`,
  })),
  {
    text: "Observação: para a siderurgia",
    remark:
      'A célula do valor traz também a observação "para a siderurgia será mantida a regra atualmente vigente"; mantida no texto do valor.',
  },
];

async function writeJson(file: AnnexIFile) {
  const options = { ...(await resolveConfig(OUT)), parser: "json" };
  // Mesmo formato do `prettier --check` do CI: reimportar não gera diff de formatação.
  writeFileSync(OUT, await format(JSON.stringify(file), options));
}

function summary(file: AnnexIFile) {
  const by = (q: number) => file.entries.filter((e) => e.quadro === q);
  for (const q of [1, 2]) {
    const rows = by(q);
    const issues = rows.filter((e) => e.structuralIssues.length);
    console.log(
      `Quadro ${q}: ${rows.length} linhas; ${rows.length - issues.length} aprovadas na validação estrutural; ${issues.length} com problema estrutural; ${rows.filter((e) => e.transcription === "controlled").length} com transcrição controlada; validadas clinicamente: ${rows.filter((e) => e.verification === "verified").length}.`,
    );
    for (const e of issues)
      console.log(
        `  - ${e.id} (p. ${e.sourcePages.join("+")}) ${e.agent}: ${e.structuralIssues.join(" ")}`,
      );
  }
  console.log(`Divergências A × B: ${file.extraction.divergences.length}.`);
  for (const p of file.problems) console.log(`  PROBLEMA: ${p}`);
}

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const [pdfPath, url] = args.filter((a) => !a.startsWith("--"));

void (async () => {
  if (flags.has("--check")) {
    const file = annexIFileSchema.parse(JSON.parse(readFileSync(OUT, "utf8")));
    console.log(`OK: ${OUT} válido (${file.status}, ${file.count} linhas).`);
    summary(file);
    return;
  }
  if (!pdfPath || !url) {
    console.error(
      'Uso: npx tsx scripts/medicine/import-nr7-annex-i.ts <nr-07.pdf> "<url>" [--dry-run] | --check',
    );
    process.exit(1);
  }
  const head = readFileSync(pdfPath).subarray(0, 5).toString("latin1");
  if (head !== "%PDF-") throw new Error("O arquivo informado não é um PDF.");

  // `-I`: o Python não lê o diretório do PDF nem variáveis de ambiente; o caminho vai como argumento.
  const raw = execFileSync(
    process.env.PYTHON ?? "python",
    ["-I", EXTRACTOR, resolve(pdfPath)],
    {
      maxBuffer: 64 * 1024 * 1024,
    },
  ).toString("utf8");
  const extraction = annexIExtractionSchema.parse(JSON.parse(raw));
  const file = buildAnnexIFile({
    extraction,
    source: SOURCE,
    url,
    importedOn: new Date().toISOString().slice(0, 10),
    resolutions: RESOLUTIONS,
    remarks: REMARKS,
  });
  summary(file);

  if (flags.has("--dry-run")) {
    const current = annexIFileSchema.safeParse(JSON.parse(readFileSync(OUT, "utf8")));
    const same =
      current.success &&
      JSON.stringify({ ...current.data, importedOn: "" }) ===
        JSON.stringify({ ...file, importedOn: "" });
    console.log(
      same
        ? "Dry-run: idêntico ao arquivo commitado (exceto importedOn). Nada gravado."
        : current.success
          ? "Dry-run: DIFERENTE do arquivo commitado. Nada gravado."
          : "Dry-run: o arquivo commitado não passa no schema atual. Nada gravado.",
    );
    process.exit(same ? 0 : 2);
  }
  await writeJson(file);
  console.log(
    file.status === "imported"
      ? `${file.count} linhas (nenhuma validada clinicamente) gravadas em ${OUT}`
      : `Catálogo NÃO importado (${file.problems.length} problema(s)); arquivo vazio gravado em ${OUT}`,
  );
})();
