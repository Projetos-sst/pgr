/**
 * Assistente "Analisar agora" (#230): falha transitória ao ler a fila ou o GES não pode virar
 * 404 (F8 §6, erro ≠ vazio). Só o GES inexistente ou de outro escritório é "não encontrado".
 */
import { render, screen } from "@testing-library/react";

import AnalyzeGesRisksPage from "@/app/(protected)/ges/[id]/analyze/page";
import { getGesAction } from "@/shared/server/actions/pgr/ges";
import { getGesAnalysisQueueAction } from "@/shared/server/actions/pgr/risk-analysis-queue";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/ges", () => ({ getGesAction: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/risk-analysis-queue", () => ({
  getGesAnalysisQueueAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({ getRiskAction: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/risk-assessments", () => ({
  getCurrentRiskAssessmentAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/control-measures", () => ({
  listControlMeasuresAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risk-methodology", () => ({
  getRiskMethodologyAction: jest.fn(),
}));
jest.mock("@/app/(protected)/ges/[id]/analyze/_components/analyze-wizard", () => ({
  AnalyzeWizard: () => null,
}));

const GES_ID = "11111111-1111-4111-8111-111111111111";
const page = () =>
  AnalyzeGesRisksPage({
    params: Promise.resolve({ id: GES_ID }),
    searchParams: Promise.resolve({}),
  });

const fail = (code: string) => ({ ok: false, error: { code, message: "falha" } });

describe("Analisar agora: erro de leitura × GES inexistente", () => {
  beforeEach(() => {
    jest.mocked(getGesAction).mockResolvedValue({
      ok: true,
      data: { ges: { name: "GES fictício" } },
    } as never);
  });

  it("falha transitória da fila mostra o erro com 'Tentar novamente', não 404", async () => {
    jest.mocked(getGesAnalysisQueueAction).mockResolvedValue(fail("INTERNAL") as never);
    render(await page());
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("INTERNAL");
    expect(screen.getByRole("link", { name: /Tentar novamente/ })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/analyze`,
    );
  });

  it("GES inexistente ou de outro escritório continua 404", async () => {
    jest.mocked(getGesAnalysisQueueAction).mockResolvedValue(fail("NOT_FOUND") as never);
    await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
