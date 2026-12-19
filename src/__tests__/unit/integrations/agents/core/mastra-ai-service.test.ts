/**
 * @jest-environment node
 */
import { z } from "zod";

import { MastraAiService } from "@/shared/integrations/agents/core/mastra-ai-service";
import { SstAgent } from "@/shared/integrations/agents/core/sst-agent";

const generate = jest.fn();

jest.mock("@mastra/core/agent", () => ({
  Agent: class {
    generate(...args: unknown[]) {
      return generate(...args);
    }
  },
}));

class AgenteFake extends SstAgent<string, { ok: string }, string> {
  readonly id: string = "fake";
  readonly name: string = "Fake";
  readonly instructions: string = "Agente de teste.";
  readonly outputSchema = z.object({ ok: z.string() });
  readonly maxOutputTokens = 768;
  buildPrompt(input: string) {
    return input;
  }
  parseOutput(raw: { ok: string }) {
    return raw.ok;
  }
}

describe("MastraAiService", () => {
  const savedKey = process.env.OPENROUTER_API_KEY;

  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = "sk-teste";
    generate.mockReset();
    generate.mockResolvedValue({ object: { ok: "sim" } });
  });

  afterAll(() => {
    if (savedKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = savedKey;
  });

  it("desliga o raciocínio para a resposta não ser cortada no limite de saída do agente", async () => {
    await expect(new MastraAiService().run(new AgenteFake(), "entrada")).resolves.toBe(
      "sim",
    );

    expect(generate).toHaveBeenCalledWith(
      "entrada",
      expect.objectContaining({
        modelSettings: { maxOutputTokens: 768 },
        providerOptions: { openrouter: { reasoning: { enabled: false } } },
      }),
    );
  });
});
