/**
 * F8 · P1 (revisão, nit): o layout protegido (badge) e as páginas que mostram a Trilha
 * leem o progresso pelo MESMO carregador envolto em `React.cache`, então um request faz
 * uma única leitura (uma transação `withOrg`) em vez de uma por componente.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mockCache = jest.fn(<T>(fn: T) => fn);
jest.mock("react", () => ({ ...jest.requireActual("react"), cache: mockCache }));
jest.mock("@/shared/server/actions/platform/onboarding", () => ({
  getOnboardingProgressAction: jest.fn(),
}));

const ROOT = join(__dirname, "..", "..", "app", "(protected)");
const CONSUMERS = ["layout.tsx", "welcome/page.tsx", "getting-started/page.tsx"];

describe("loadOnboardingProgress", () => {
  it("é a action da Trilha envolta em React.cache", async () => {
    const { getOnboardingProgressAction } =
      await import("@/shared/server/actions/platform/onboarding");
    const { loadOnboardingProgress } =
      await import("@/shared/server/platform/onboarding-progress");
    expect(mockCache).toHaveBeenCalledWith(getOnboardingProgressAction);
    expect(loadOnboardingProgress).toBe(getOnboardingProgressAction);
  });

  it.each(CONSUMERS)("%s lê o progresso pelo carregador com cache", (file) => {
    const source = readFileSync(join(ROOT, file), "utf8");
    expect(source).toContain("loadOnboardingProgress()");
    expect(source).not.toContain("getOnboardingProgressAction()");
  });
});
