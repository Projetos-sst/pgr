/**
 * Guarda da ordem das migrations (F10R, P1). O migrator do drizzle (`pg-core/dialect.js`) lê
 * uma vez o maior `created_at` já aplicado e só roda as migrations com `when` (folderMillis)
 * maior que ele. Um `when` fora de ordem faz a migration ser pulada sem aviso num banco que já
 * tem a anterior. Este teste exige:
 *
 * - `when` estritamente crescente no `_journal.json`;
 * - `idx` contínuos, de 0 em diante;
 * - `prevId` de cada snapshot = `id` do snapshot anterior que existe.
 *
 * As anomalias históricas abaixo estão congeladas: qualquer anomalia nova falha.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const META = path.join(process.cwd(), "src/shared/db/migrations/meta");

type Entry = { idx: number; when: number; tag: string };
const entries: Entry[] = JSON.parse(
  readFileSync(path.join(META, "_journal.json"), "utf8"),
).entries;

/**
 * `when` não crescente de 0026 → 0027. Histórico já aplicado em produção; não alterar.
 * A 0026 (reconciliação das 0018 órfãs, b1ebee8e) recebeu um `when` escrito à mão
 * (1784600000000), maior que o da 0027 (2642de9f), e as duas entraram na develop no mesmo dia.
 * Como o migrator lê o último `created_at` uma vez por execução, as duas são aplicadas juntas
 * quando chegam na mesma rodada. Da 0028 em diante os `when` voltam a crescer.
 */
const FROZEN_WHEN = new Set(["0026_user_is_master>0027_form_controls"]);

/**
 * `prevId` quebrado no snapshot da 0019: aponta para o snapshot de uma 0018 órfã removida na
 * reconciliação (b1ebee8e). Histórico já aplicado em produção; não alterar.
 */
const FROZEN_PREV_ID = new Set(["0019_inspections_data_model"]);

/** Migrations de SQL custom sem snapshot (role, trigger, coluna avulsa). Histórico congelado. */
const FROZEN_NO_SNAPSHOT = new Set([
  "0001_set_updated_at",
  "0002_app_runtime_role",
  "0026_user_is_master",
]);

describe("journal e snapshots das migrations", () => {
  it("idx contínuos, de 0 em diante", () => {
    expect(entries.map((entry) => entry.idx)).toEqual(entries.map((_, index) => index));
  });

  it("`when` estritamente crescente (fora as exceções congeladas)", () => {
    const anomalies = entries
      .slice(1)
      .map((entry, index) => ({ previous: entries[index], entry }))
      .filter(({ previous, entry }) => entry.when <= previous.when)
      .map(({ previous, entry }) => `${previous.tag}>${entry.tag}`)
      .filter((pair) => !FROZEN_WHEN.has(pair));
    expect(anomalies).toEqual([]);
  });

  it("`prevId` de cada snapshot = id do snapshot anterior (fora as exceções congeladas)", () => {
    const missing: string[] = [];
    const broken: string[] = [];
    let previousId: string | null = null;
    for (const entry of entries) {
      const file = path.join(META, `${String(entry.idx).padStart(4, "0")}_snapshot.json`);
      if (!existsSync(file)) {
        if (!FROZEN_NO_SNAPSHOT.has(entry.tag)) missing.push(entry.tag);
        continue;
      }
      const snapshot = JSON.parse(readFileSync(file, "utf8")) as {
        id: string;
        prevId: string;
      };
      if (previousId && snapshot.prevId !== previousId && !FROZEN_PREV_ID.has(entry.tag))
        broken.push(`${entry.tag}: prevId ${snapshot.prevId}, esperado ${previousId}`);
      previousId = snapshot.id;
    }
    expect({ missing, broken }).toEqual({ missing: [], broken: [] });
  });
});
