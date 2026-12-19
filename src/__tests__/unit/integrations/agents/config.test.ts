/**
 * @jest-environment node
 */
import {
  DEFAULT_FALLBACK_AI_MODELS,
  resolveModelChain,
} from "@/shared/integrations/agents/config";

const KEYS = [
  "AI_SUGGESTION_MODEL",
  "AI_FALLBACK_MODELS",
  "AI_FALLBACK_MODEL",
  "AI_MAX_RETRIES_PER_MODEL",
] as const;

describe("resolveModelChain lendo o ambiente", () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    process.env.AI_SUGGESTION_MODEL = "p/primary";
  });

  afterEach(() => {
    for (const key of KEYS) {
      const value = saved[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const models = () => resolveModelChain().map((c) => c.model);
  const defaults = DEFAULT_FALLBACK_AI_MODELS.map((m) => `openrouter/${m}`);

  it("plural vazio e singular preenchido: singular antes dos padrões", () => {
    process.env.AI_FALLBACK_MODELS = "";
    process.env.AI_FALLBACK_MODEL = "s/single";
    expect(models()).toEqual([
      "openrouter/p/primary",
      "openrouter/s/single",
      ...defaults,
    ]);
  });

  it("plural preenchido ignora o singular", () => {
    process.env.AI_FALLBACK_MODELS = "x/one,y/two";
    process.env.AI_FALLBACK_MODEL = "s/single";
    expect(models()).toEqual([
      "openrouter/p/primary",
      "openrouter/x/one",
      "openrouter/y/two",
    ]);
  });

  it("ambos vazios usam os padrões", () => {
    expect(models()).toEqual(["openrouter/p/primary", ...defaults]);
  });
});
