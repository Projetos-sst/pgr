import type { ResultRow } from "./types";

export type BlindSample = {
  codigo: string;
  agente: string;
  cenario: string;
  saida: unknown;
};

export type BlindKeyEntry = {
  codigo: string;
  modelo: string;
  provedor: string;
  rodada: number;
};

export type BlindSet = { amostras: BlindSample[]; gabarito: BlindKeyEntry[] };

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], seed: number): T[] {
  const random = mulberry32(seed);
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const current = result[i];
    result[i] = result[j];
    result[j] = current;
  }
  return result;
}

export function buildBlindSet(rows: readonly ResultRow[], seed: number): BlindSet {
  const eligible = rows.filter(
    (row) => row.sucesso && row.saida !== null && row.saida !== undefined,
  );
  const shuffled = shuffle(eligible, seed);
  const amostras: BlindSample[] = [];
  const gabarito: BlindKeyEntry[] = [];
  shuffled.forEach((row, index) => {
    const codigo = `A${String(index + 1).padStart(3, "0")}`;
    amostras.push({ codigo, agente: row.agente, cenario: row.cenario, saida: row.saida });
    gabarito.push({
      codigo,
      modelo: row.modelo,
      provedor: row.provedor,
      rodada: row.rodada,
    });
  });
  return { amostras, gabarito };
}

export function renderBlindSamples(amostras: readonly BlindSample[]): string {
  if (amostras.length === 0) return "Nenhuma amostra bem-sucedida para avaliar.\n";
  const blocks = amostras.map((amostra) =>
    [
      `## ${amostra.codigo}`,
      "",
      `- Agente: ${amostra.agente}`,
      `- Cenário: ${amostra.cenario}`,
      "",
      "```json",
      JSON.stringify(amostra.saida, null, 2),
      "```",
    ].join("\n"),
  );
  return `# Amostras para avaliação cega\n\n${blocks.join("\n\n")}\n`;
}
