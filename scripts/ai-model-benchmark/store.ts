import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import type { BlindSet } from "./blind";
import { renderBlindSamples } from "./blind";
import { resultRowSchema, type ResultRow } from "./types";

export const DEFAULT_DATA_DIR = ".ai-benchmark";

const ROUND_FILE = /^rodada-(\d+)\.jsonl$/;

export function roundFileName(round: number): string {
  return `rodada-${String(round).padStart(3, "0")}.jsonl`;
}

function roundFiles(dir: string): { name: string; round: number }[] {
  if (!existsSync(dir)) return [];
  const files: { name: string; round: number }[] = [];
  for (const name of readdirSync(dir)) {
    const match = ROUND_FILE.exec(name);
    if (match) files.push({ name, round: Number(match[1]) });
  }
  return files.sort((a, b) => a.round - b.round);
}

export function nextRound(dir: string): number {
  const files = roundFiles(dir);
  return files.length === 0 ? 1 : files[files.length - 1].round + 1;
}

export function appendRow(dir: string, row: ResultRow): void {
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, roundFileName(row.rodada)), `${JSON.stringify(row)}\n`);
}

export function readRows(dir: string): ResultRow[] {
  const rows: ResultRow[] = [];
  for (const file of roundFiles(dir)) {
    const content = readFileSync(join(dir, file.name), "utf8");
    for (const line of content.split("\n")) {
      if (line.trim() === "") continue;
      try {
        const parsed = resultRowSchema.safeParse(JSON.parse(line));
        if (parsed.success) rows.push(parsed.data);
      } catch {
        continue;
      }
    }
  }
  return rows;
}

export function writeBlindFiles(
  dir: string,
  blind: BlindSet,
): { samplesPath: string; keyPath: string } {
  mkdirSync(dir, { recursive: true });
  const samplesPath = join(dir, "cego-amostras.md");
  const keyPath = join(dir, "cego-gabarito.json");
  writeFileSync(samplesPath, renderBlindSamples(blind.amostras));
  writeFileSync(keyPath, JSON.stringify(blind.gabarito, null, 2));
  return { samplesPath, keyPath };
}
