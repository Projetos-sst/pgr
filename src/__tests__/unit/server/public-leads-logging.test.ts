/**
 * Revisão F9 (P3): banco fora do ar ao gravar um pedido de orçamento é logado só com nome e
 * código, nunca com o erro cru (que traz os dados do lead nos parâmetros da query).
 */
jest.mock("next/headers", () => ({
  headers: async () => new Map([["x-real-ip", "203.0.113.9"]]),
}));
jest.mock("@/shared/db/repositories/platform-leads", () => ({ createLead: jest.fn() }));

import { createLead } from "@/shared/db/repositories/platform-leads";
import { submitPlatformLead } from "@/shared/server/actions/public-leads";

it("banco indisponível: loga só nome e código, sem os dados do lead", async () => {
  const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  const lead = {
    name: "Fulana Fictícia",
    email: "fulana@exemplo.test",
    phone: "11999990000",
    company: "Empresa Fictícia",
    interest: "both" as const,
    message: "Quero um orçamento (fictício).",
  };
  jest.mocked(createLead).mockRejectedValue(
    new Error(`Failed query: insert into platform_leads\\nparams: ${lead.email}`, {
      cause: { code: "ECONNREFUSED" },
    }),
  );
  const result = await submitPlatformLead(lead);
  expect(result).toMatchObject({ ok: false, error: { code: "UNAVAILABLE" } });
  const logged = errorSpy.mock.calls.flat().map(String).join(" ");
  expect(logged).toContain("ECONNREFUSED");
  expect(logged).not.toContain("fulana@exemplo.test");
  errorSpy.mockRestore();
});
