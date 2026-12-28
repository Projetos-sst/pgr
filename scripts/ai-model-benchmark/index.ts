import { setTimeout as delay } from "node:timers/promises";

import * as dotenv from "dotenv";

import { buildBlindSet } from "./blind";
import { parseCli, USAGE } from "./cli";
import { createLedger } from "./ledger";
import { OpenRouterAuthError } from "./openrouter";
import { redactedMessage } from "./redact";
import { renderReport } from "./report";
import { runBenchmark } from "./runner";
import { DEFAULT_DATA_DIR, readRows, writeBlindFiles } from "./store";

dotenv.config({ path: ".env.local" });
dotenv.config();

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseCli(argv);
  if (!parsed.ok) {
    console.error(`${parsed.error}\n\n${USAGE}`);
    return 1;
  }
  const command = parsed.command;

  if (command.name === "report") {
    console.log(renderReport(readRows(DEFAULT_DATA_DIR)));
    return 0;
  }

  if (command.name === "blind") {
    const rows = readRows(DEFAULT_DATA_DIR);
    const blind = buildBlindSet(rows, command.seed ?? Date.now());
    if (blind.amostras.length === 0) {
      console.log("Nenhuma amostra bem-sucedida em .ai-benchmark/ para avaliar.");
      return 0;
    }
    const files = writeBlindFiles(DEFAULT_DATA_DIR, blind);
    console.log(`Amostras: ${files.samplesPath}\nGabarito: ${files.keyPath}`);
    return 0;
  }

  const apiKey = process.env.OPENROUTER_API_KEY?.trim() ?? "";
  if (apiKey === "") {
    console.error("OPENROUTER_API_KEY ausente. Defina a chave no .env.local.");
    return 1;
  }

  const { MastraAiService } =
    await import("@/shared/integrations/agents/core/mastra-ai-service");
  const summary = await runBenchmark(command, {
    apiKey,
    env: process.env,
    baseFetch: globalThis.fetch,
    createService: () => new MastraAiService(),
    dataDir: DEFAULT_DATA_DIR,
    ledger: createLedger(DEFAULT_DATA_DIR),
    now: () => Date.now(),
    sleep: (ms) => delay(ms),
    log: (line) => console.log(line),
  });
  console.log(`Rodada ${summary.round}: ${summary.executed} chamada(s) registrada(s).`);
  return summary.stoppedBy === "conta" ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const secrets = [process.env.OPENROUTER_API_KEY ?? ""];
    const hint = error instanceof OpenRouterAuthError ? "" : "Falha no benchmark: ";
    console.error(`${hint}${redactedMessage(error, secrets)}`);
    process.exitCode = 1;
  },
);
