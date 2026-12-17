/**
 * Revisão F9 (P3): a falha do provedor de IA é logada só com nome e código, nunca com o erro
 * inteiro (que pode trazer o prompt). O cliente continua recebendo AI_UNAVAILABLE.
 */
const generate = jest.fn();
jest.mock("@mastra/core/agent", () => ({
  Agent: jest.fn().mockImplementation(() => ({ generate })),
}));
jest.mock("@/shared/integrations/agents/config", () => ({
  requireOpenRouterApiKey: jest.fn(),
  resolveModelChain: jest.fn(() => []),
}));

import { MastraAiService } from "@/shared/integrations/agents/core/mastra-ai-service";

const PROMPT_TEXT = "Circunstâncias: Contato com peça em movimento (fictício)";

it("loga só o nome e o código do erro; responde AI_UNAVAILABLE", async () => {
  const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  generate.mockRejectedValue(
    Object.assign(new Error(`provider failed for prompt: ${PROMPT_TEXT}`), {
      code: "ETIMEDOUT",
      requestBody: PROMPT_TEXT,
    }),
  );
  const definition = {
    id: "action-plan",
    name: "Plano",
    systemPrompt: "sys",
    outputSchema: {},
    maxOutputTokens: 10,
    timeoutMs: 1000,
    buildPrompt: () => PROMPT_TEXT,
    parseOutput: (raw: unknown) => raw,
  };
  await expect(new MastraAiService().run(definition as never, {})).rejects.toMatchObject({
    code: "AI_UNAVAILABLE",
  });
  const logged = errorSpy.mock.calls.flat().map(String).join(" ");
  expect(logged).toContain("action-plan");
  expect(logged).toContain("Error (ETIMEDOUT)");
  expect(logged).not.toContain("Contato com peça");
  errorSpy.mockRestore();
});
