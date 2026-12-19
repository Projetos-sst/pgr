import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isRecord } from "./util";

export type Ledger = {
  count(day: string): number;
  increment(day: string): number;
};

const LEDGER_FILE = "ledger.json";

function readCounts(path: string): Record<string, number> {
  if (!existsSync(path)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isRecord(parsed)) return {};
    const counts: Record<string, number> = {};
    for (const [day, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        counts[day] = value;
      }
    }
    return counts;
  } catch {
    return {};
  }
}

export function createLedger(dir: string): Ledger {
  const path = join(dir, LEDGER_FILE);

  return {
    count(day) {
      return readCounts(path)[day] ?? 0;
    },
    increment(day) {
      mkdirSync(dir, { recursive: true });
      const counts = readCounts(path);
      const next = (counts[day] ?? 0) + 1;
      counts[day] = next;
      const temporary = `${path}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify(counts, null, 2));
      renameSync(temporary, path);
      return next;
    },
  };
}
