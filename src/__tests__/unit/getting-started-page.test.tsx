/**
 * F8 · P1 (U-09): a Trilha de Sucesso não esconde falha de leitura atrás de "0 de 0"
 * nem de "Tudo pronto"; o botão diz o que faz ("Abrir formulário") e os opcionais
 * continuam a numeração dos essenciais. Dados fictícios.
 *
 * Códigos de erro: só os que a action devolve de fato (`VALIDATION`, ou `FORBIDDEN` vindo
 * de GRANT/RLS para quem já passou pelo guard de staff). Uma falha não mapeada é relançada
 * pelo `officeAction` e cai no `error.tsx`, então não chega a esta página.
 */
import { render, screen, within } from "@testing-library/react";

import GettingStartedPage from "@/app/(protected)/getting-started/page";
import { getOnboardingProgressAction } from "@/shared/server/actions/platform/onboarding";

import { trailProgress } from "./_helpers/onboarding-progress";

jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(),
}));
jest.mock("@/shared/tenant/switcher", () => ({
  getTenantSwitcher: jest.fn().mockResolvedValue({
    options: [{ id: "org_a", name: "Escritório Fictício", isActive: true }],
  }),
}));
jest.mock("@/shared/server/actions/platform/onboarding", () => ({
  getOnboardingProgressAction: jest.fn(),
}));

const mockedProgress = getOnboardingProgressAction as jest.MockedFunction<
  typeof getOnboardingProgressAction
>;

async function renderPage() {
  render(await GettingStartedPage());
}

describe("/getting-started", () => {
  beforeEach(() => mockedProgress.mockReset());

  it.each(["VALIDATION", "FORBIDDEN"])(
    "falha de leitura (%s) → alerta com Tentar novamente, nunca '0 de 0' nem 'Tudo pronto'",
    async (code) => {
      mockedProgress.mockResolvedValue({
        ok: false,
        error: { code, message: "falha" },
      });
      await renderPage();

      const alert = screen.getByRole("alert");
      expect(
        within(alert).getByText(/Não foi possível carregar a Trilha/),
      ).toBeInTheDocument();
      expect(
        within(alert).getByRole("link", { name: "Tentar novamente" }),
      ).toHaveAttribute("href", "/getting-started");
      expect(screen.queryByText(/passos concluídos/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Tudo pronto/)).not.toBeInTheDocument();
      expect(screen.queryByText("Essenciais")).not.toBeInTheDocument();
      expect(
        within(screen.getByRole("alert")).getByText(new RegExp(code)),
      ).toBeInTheDocument();
    },
  );

  it("organização vazia → progresso real, sem alerta, botão 'Abrir formulário'", async () => {
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress(),
    });
    await renderPage();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("0 de 7 passos concluídos")).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Abrir formulário: Cadastrar a primeira empresa",
      }),
    ).toHaveAttribute("href", "/companies/new?onboarding=1");
    expect(screen.queryByText(/Iniciar Guia/)).not.toBeInTheDocument();
  });

  it("opcionais continuam a numeração dos essenciais (8 e 9, não 1 e 2)", async () => {
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress(),
    });
    await renderPage();

    const badges = screen.getAllByTestId("trail-step-number").map((el) => el.textContent);
    expect(badges).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
  });

  it("os rótulos das seções usam o token de texto com contraste (text-text-muted)", async () => {
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress(),
    });
    await renderPage();

    expect(screen.getByText("Essenciais")).toHaveClass("text-text-muted");
    expect(screen.getByText(/Opcionais — 0 de 2 concluídos/)).toHaveClass(
      "text-text-muted",
    );
  });

  describe("F8 · P2 — estado de cada passo e CTA por papel", () => {
    const card = (key: string) => screen.getByTestId(`trail-step-${key}`);

    it("administrador com empresa: 'Gerenciar serviços' leva às Empresas", async () => {
      mockedProgress.mockResolvedValue({
        ok: true,
        data: trailProgress({ companies: 1 }),
      });
      await renderPage();

      expect(
        within(card("service_enabled")).getByRole("link", {
          name: "Gerenciar serviços: Habilitar um serviço para a empresa",
        }),
      ).toHaveAttribute("href", "/companies?onboarding=1");
    });

    it("colaborador: 'Aguardando o administrador do escritório', sem nenhum link no passo", async () => {
      mockedProgress.mockResolvedValue({
        ok: true,
        data: trailProgress({ companies: 1 }, { role: "collaborator" }),
      });
      await renderPage();

      const service = card("service_enabled");
      expect(
        within(service).getByText("Aguardando o administrador do escritório"),
      ).toBeInTheDocument();
      expect(within(service).queryByRole("link")).toBeNull();
    });

    it("bloqueado: mostra o pré-requisito, sem link", async () => {
      mockedProgress.mockResolvedValue({
        ok: true,
        data: trailProgress({ companies: 1 }),
      });
      await renderPage();

      const ges = card("ges");
      expect(
        within(ges).getByText("Depende de: Cadastrar uma unidade de obra"),
      ).toBeInTheDocument();
      expect(within(ges).queryByRole("link")).toBeNull();
    });

    it("nenhum link de passo leva a uma ação que o papel não pode fazer", async () => {
      for (const role of ["owner", "collaborator"] as const) {
        mockedProgress.mockResolvedValue({
          ok: true,
          data: trailProgress({ companies: 1 }, { role }),
        });
        const { unmount } = render(await GettingStartedPage());
        const links = screen
          .getAllByRole("link")
          .map((l) => l.getAttribute("href"))
          .filter((href) => href !== "/getting-started");
        if (role === "collaborator")
          expect(links).not.toContain("/companies?onboarding=1");
        else expect(links).toContain("/companies?onboarding=1");
        unmount();
      }
    });

    it("falha de um grupo: só os passos dele mostram o erro; os outros continuam", async () => {
      mockedProgress.mockResolvedValue({
        ok: true,
        data: trailProgress({ companies: 1 }, { failed: ["services"] }),
      });
      await renderPage();

      const alert = within(card("service_enabled")).getByRole("alert");
      expect(
        within(alert).getByText(/Não foi possível verificar esta etapa/),
      ).toBeInTheDocument();
      expect(
        within(alert).getByRole("link", { name: "Tentar novamente" }),
      ).toHaveAttribute("href", "/getting-started");
      expect(card("companies")).toHaveAttribute("data-status", "done");
      expect(
        within(card("workUnits")).getByRole("link", { name: /Abrir formulário/ }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Tudo pronto/)).toBeNull();
    });

    it("fora do acesso: o passo não aparece e a Trilha avisa", async () => {
      mockedProgress.mockResolvedValue({
        ok: true,
        data: trailProgress(
          { companies: 1, enabledServices: 1, workUnits: 1, ges: 1 },
          { role: "collaborator", areas: ["health"] },
        ),
      });
      await renderPage();

      expect(screen.queryByTestId("trail-step-risks")).toBeNull();
      expect(screen.queryByTestId("trail-step-pgrs")).toBeNull();
      expect(
        screen.getByText(/4 passos da Trilha estão fora do seu acesso/),
      ).toBeInTheDocument();
      expect(screen.getByText("4 de 5 passos concluídos")).toBeInTheDocument();
    });
  });
});
