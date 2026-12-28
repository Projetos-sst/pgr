import { SMALL_CELL, SUPPRESSED_CELL, type ResultCell } from "./analytical-report";
import { K_CELL, RESULT_KEYS } from "./analytical-report-protection";

/**
 * Visualização protegida do relatório analítico arquivado (NOB-110, F4 §4.5). Função pura sobre o
 * conteúdo: o arquivo (JSON e SHA-256) nunca muda; tela, PDF e `/view` saem daqui.
 * - v2 (só "<3", totais brutos) e v3 (a posição do "*" revelava a ordem, C-06) recebem a regra v4
 *   sobre as células arquivadas: linha com menos de 3 realizados → as quatro "<3"; linha com 3 ou
 *   mais e alterados ou normais protegidos ou entre 1 e 2 → os dois "*"; coluna dos totais com
 *   alguma célula protegida → "*" (ou "<3" com menos de 3 realizados no total).
 * - v1 (alínea c "insufficient"), v4 e v5 saem como estão.
 */
export const legacyProtectionNotice = (version: number) =>
  `Versão gerada com regra de proteção anterior (v${version}). Esta visualização aplica a proteção atual. O arquivo original fica preservado, com o hash, para auditoria.`;

type Row = Record<string, unknown> & { performed?: unknown };

const isProtected = (cell: unknown) => typeof cell !== "number";

function protectLegacyRow(row: Row) {
  const performed = typeof row.performed === "number" ? row.performed : null;
  const marks = RESULT_KEYS.map(() => false as boolean);
  const out: Row = { ...row };
  if (performed === 0) return { row: out, marks };
  if (performed === null || performed < K_CELL) {
    // Sem realizados conhecidos não há como provar que a linha é grande: protege tudo.
    RESULT_KEYS.forEach((k, c) => {
      out[k] = SMALL_CELL;
      marks[c] = true;
    });
    return { row: out, marks };
  }
  const risky = (k: "altered" | "normal") => {
    const v = row[k];
    return isProtected(v) || (typeof v === "number" && v >= 1 && v < K_CELL);
  };
  const pair = risky("altered") || risky("normal");
  RESULT_KEYS.forEach((k, c) => {
    const inPair = k === "altered" || k === "normal";
    if ((inPair && pair) || isProtected(row[k])) {
      out[k] = SUPPRESSED_CELL satisfies ResultCell;
      marks[c] = true;
    }
  });
  return { row: out, marks };
}

/** Aplica a proteção atual à alínea c de um conteúdo v2/v3 (cópia; o original fica intacto). */
function protectLegacyItemC(c: Record<string, unknown>) {
  const rows = Array.isArray(c.byProcedure) ? (c.byProcedure as Row[]) : [];
  const protectedRows = rows.map(protectLegacyRow);
  const totalPerformed =
    typeof c.performed === "number"
      ? c.performed
      : rows.reduce((s, r) => s + (typeof r.performed === "number" ? r.performed : 0), 0);
  const total: Record<string, unknown> = {
    ...c,
    byProcedure: protectedRows.map((r) => r.row),
  };
  RESULT_KEYS.forEach((k, col) => {
    if (protectedRows.some((r) => r.marks[col]) || isProtected(c[k]))
      total[k] = totalPerformed < K_CELL ? SMALL_CELL : SUPPRESSED_CELL;
  });
  return total;
}

export function schemaVersionOf(content: unknown): number {
  const v = (content as { schemaVersion?: unknown } | null)?.schemaVersion;
  return typeof v === "number" ? v : 1;
}

export function analyticalReportView(content: unknown): {
  schemaVersion: number;
  content: unknown;
  legacyNotice: string | null;
} {
  const schemaVersion = schemaVersionOf(content);
  if (schemaVersion !== 2 && schemaVersion !== 3)
    return { schemaVersion, content, legacyNotice: null };
  const copy = JSON.parse(JSON.stringify(content)) as {
    items?: { c?: Record<string, unknown> };
  };
  const c = copy.items?.c;
  if (c && c.status === "partial") copy.items!.c = protectLegacyItemC(c);
  return {
    schemaVersion,
    content: copy,
    legacyNotice: legacyProtectionNotice(schemaVersion),
  };
}
