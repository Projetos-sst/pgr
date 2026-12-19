import { FAILURE_KINDS, type FailureKind, type ResultRow } from "./types";

export const MAX_FAILURE_RATE = 0.1;
export const MAX_MEDIAN_MS = 20_000;

export type ModelStats = {
  modelo: string;
  provedores: string[];
  chamadas: number;
  sucessos: number;
  taxaSucesso: number;
  taxaFalha: number;
  falhas: Record<FailureKind, number>;
  medianaMs: number;
  piorMs: number;
  itensValidos: number;
  itensBrutos: number;
  rodadas: number;
  aprovado: boolean;
};

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

function emptyFailures(): Record<FailureKind, number> {
  return { limite: 0, timeout: 0, tokens: 0, formato: 0, vazio: 0, provedor: 0 };
}

export function computeStats(rows: readonly ResultRow[]): ModelStats[] {
  const byModel = new Map<string, ResultRow[]>();
  for (const row of rows) {
    const list = byModel.get(row.modelo) ?? [];
    list.push(row);
    byModel.set(row.modelo, list);
  }

  const stats: ModelStats[] = [];
  for (const [modelo, list] of byModel) {
    const falhas = emptyFailures();
    for (const row of list) {
      if (row.tipoFalha !== null) falhas[row.tipoFalha] += 1;
    }
    const sucessos = list.filter((row) => row.sucesso).length;
    const durations = list.map((row) => row.duracaoMs);
    const taxaSucesso = sucessos / list.length;
    const taxaFalha = 1 - taxaSucesso;
    const medianaMs = median(durations);
    stats.push({
      modelo,
      provedores: [...new Set(list.map((row) => row.provedor))].sort(),
      chamadas: list.length,
      sucessos,
      taxaSucesso,
      taxaFalha,
      falhas,
      medianaMs,
      piorMs: Math.max(...durations),
      itensValidos: list.reduce((sum, row) => sum + (row.itensValidos ?? 0), 0),
      itensBrutos: list.reduce((sum, row) => sum + (row.itensBrutos ?? 0), 0),
      rodadas: new Set(list.map((row) => row.rodada)).size,
      aprovado: taxaFalha <= MAX_FAILURE_RATE && medianaMs <= MAX_MEDIAN_MS,
    });
  }
  return stats.sort((a, b) => a.modelo.localeCompare(b.modelo));
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

function percent(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function renderReport(rows: readonly ResultRow[]): string {
  if (rows.length === 0) {
    return "Nenhuma rodada registrada em .ai-benchmark/. Rode `npm run ai:benchmark -- run` primeiro.";
  }
  const header = [
    "Modelo",
    "Provedor",
    "Chamadas",
    "Sucesso",
    ...FAILURE_KINDS.map((kind) => `Falhas: ${kind}`),
    "Mediana",
    "Pior tempo",
    "Itens válidos/brutos",
    "Rodadas distintas",
    "Corte (falha ≤ 10% e mediana ≤ 20 s)",
  ];
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
  ];
  for (const stat of computeStats(rows)) {
    const cells = [
      stat.modelo,
      stat.provedores.join(", "),
      String(stat.chamadas),
      percent(stat.taxaSucesso),
      ...FAILURE_KINDS.map((kind) => String(stat.falhas[kind])),
      seconds(stat.medianaMs),
      seconds(stat.piorMs),
      `${stat.itensValidos}/${stat.itensBrutos}`,
      String(stat.rodadas),
      stat.aprovado ? "aprovado" : "reprovado",
    ];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  return lines.join("\n");
}
