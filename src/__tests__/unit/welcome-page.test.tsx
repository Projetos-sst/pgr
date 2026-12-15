/**
 * F8 · P1 (U-08, G-05, G-06): no primeiro acesso a `/welcome` diz "Bem-vindo" (não "de
 * volta") e mostra o cartão da Trilha com o próximo passo real; os indicadores vazios
 * ("—") saem; o link "Ver todas" sob "Inovações" deixa de apontar para a Trilha. O cartão
 * é decidido pelo PAPEL da sessão: o `client` não o vê (e a leitura nem é feita); para a
 * staff, qualquer `ok:false` — inclusive um `FORBIDDEN` vindo de GRANT/RLS (42501) — vira
 * alerta, nunca some calado. Os códigos usados são os que a action devolve de fato
 * (`VALIDATION`, `FORBIDDEN`); uma falha não mapeada é relançada pelo `officeAction` e cai
 * no `error.tsx`, então não chega a esta página. Fictício.
 */
import { render, screen, within } from "@testing-library/react";
import { currentUser } from "@clerk/nextjs/server";

import WelcomePage from "@/app/(protected)/welcome/page";
import { requireTenantContext } from "@/shared/auth/require-tenant-context";
import {
  FIRST_SESSION_WINDOW_MS,
  isFirstSession,
} from "@/shared/domains/platform/first-access";
import { getOnboardingProgressAction } from "@/shared/server/actions/platform/onboarding";

import { ALL_ESSENTIALS, trailProgress } from "./_helpers/onboarding-progress";

jest.mock("@clerk/nextjs/server", () => ({
  currentUser: jest.fn(),
}));
jest.mock("@/shared/server/actions/platform/onboarding", () => ({
  getOnboardingProgressAction: jest.fn(),
}));
jest.mock("@/shared/auth/require-tenant-context", () => ({
  requireTenantContext: jest.fn(),
}));

const mockedUser = currentUser as unknown as jest.Mock;
const mockedProgress = getOnboardingProgressAction as jest.MockedFunction<
  typeof getOnboardingProgressAction
>;

const mockedContext = requireTenantContext as jest.MockedFunction<
  typeof requireTenantContext
>;

function sessionRole(role: "owner" | "collaborator" | "client") {
  mockedContext.mockResolvedValue({ userId: "u1", tenantId: "org_a", plan: "pro", role });
}

const CREATED = Date.UTC(2026, 11, 1, 12, 0, 0);

function user(lastSignInAt: number | null) {
  return { firstName: "Ana", createdAt: CREATED, lastSignInAt };
}

async function renderPage() {
  render(await WelcomePage());
}

describe("isFirstSession", () => {
  it("login que acompanha o cadastro (dentro da janela) → primeira sessão", () => {
    expect(isFirstSession({ createdAt: CREATED, lastSignInAt: CREATED + 30_000 })).toBe(
      true,
    );
    expect(isFirstSession({ createdAt: CREATED, lastSignInAt: null })).toBe(true);
  });

  it("login depois da janela → o usuário voltou", () => {
    expect(
      isFirstSession({
        createdAt: CREATED,
        lastSignInAt: CREATED + FIRST_SESSION_WINDOW_MS + 1,
      }),
    ).toBe(false);
  });

  it("sem data de criação → não presume primeira sessão", () => {
    expect(isFirstSession({ createdAt: null, lastSignInAt: null })).toBe(false);
  });
});

describe("/welcome", () => {
  beforeEach(() => {
    mockedUser.mockReset();
    mockedProgress.mockReset();
    mockedContext.mockReset();
    sessionRole("owner");
  });

  it("primeiro acesso: 'Bem-vindo' e cartão 'Continuar a Trilha' com o próximo passo real", async () => {
    mockedUser.mockResolvedValue(user(CREATED + 5_000));
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress(),
    });
    await renderPage();

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent("Bem-vindo,");
    expect(heading).not.toHaveTextContent(/de volta/);
    expect(screen.queryByText(/Último acesso/)).not.toBeInTheDocument();

    const card = screen.getByRole("region", { name: "Trilha de Sucesso" });
    expect(
      within(card).getByText("0 de 7 passos essenciais concluídos"),
    ).toBeInTheDocument();
    expect(within(card).getByText("Cadastrar a primeira empresa")).toBeInTheDocument();
    expect(
      within(card).getByRole("link", {
        name: "Continuar a Trilha: Cadastrar a primeira empresa",
      }),
    ).toHaveAttribute("href", "/companies/new?onboarding=1");
    expect(
      within(card).getByRole("link", { name: "Ver a Trilha de Sucesso →" }),
    ).toHaveAttribute("href", "/getting-started");
  });

  it("os indicadores sem fonte ('—') e o 'Ver todas' sob Inovações saíram", async () => {
    mockedUser.mockResolvedValue(user(CREATED + 5_000));
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress(),
    });
    await renderPage();

    expect(screen.queryByText(/Precisão da IA/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Saúde da modelagem/)).not.toBeInTheDocument();
    expect(screen.queryByText("—")).not.toBeInTheDocument();
    expect(screen.queryByText(/Ver todas/)).not.toBeInTheDocument();
  });

  it("usuário que voltou: 'Bem-vindo de volta' com o último acesso", async () => {
    mockedUser.mockResolvedValue(user(CREATED + 3 * 24 * 3600 * 1000));
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress({ companies: 1 }),
    });
    await renderPage();

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Bem-vindo de volta,",
    );
    expect(screen.getByText(/Último acesso/)).toBeInTheDocument();
    // F8 · P2: depois da empresa, o próximo passo do administrador é habilitar o serviço
    // (antes era o funcionário, porque a Trilha não tinha esse passo).
    expect(
      screen.getByRole("link", {
        name: "Continuar a Trilha: Habilitar um serviço para a empresa",
      }),
    ).toHaveAttribute("href", "/companies?onboarding=1");
  });

  it("essenciais concluídos: sem 'Continuar', com o link para a Trilha", async () => {
    mockedUser.mockResolvedValue(user(CREATED + 3 * 24 * 3600 * 1000));
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress(ALL_ESSENTIALS),
    });
    await renderPage();

    const card = screen.getByRole("region", { name: "Trilha de Sucesso" });
    expect(
      within(card).queryByRole("link", { name: /Continuar a Trilha/ }),
    ).not.toBeInTheDocument();
    expect(
      within(card).getByText("Os passos essenciais da Trilha estão concluídos."),
    ).toBeInTheDocument();
  });

  it("primeira sessão de um membro convidado num escritório já em andamento: 'Bem-vindo'", async () => {
    // Decisão da revisão: o greeting depende só da sessão (Clerk), não do progresso da
    // Trilha, que é da organização inteira — um convidado entra com passos já feitos.
    sessionRole("collaborator");
    mockedUser.mockResolvedValue(user(CREATED + 5_000));
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress({ companies: 3, employees: 10 }, { role: "collaborator" }),
    });
    await renderPage();

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent("Bem-vindo,");
    expect(heading).not.toHaveTextContent(/de volta/);
  });

  it("papel client: nenhum cartão nem link para a Trilha, e a leitura nem é feita", async () => {
    sessionRole("client");
    mockedUser.mockResolvedValue(user(CREATED + 5_000));
    await renderPage();

    expect(mockedProgress).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Trilha de Sucesso" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("link", { name: /Trilha/ })).toBeNull();
  });

  it("staff com FORBIDDEN (ex.: GRANT/RLS, 42501): alerta, o cartão não some calado", async () => {
    sessionRole("collaborator");
    mockedUser.mockResolvedValue(user(CREATED + 5_000));
    mockedProgress.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Acesso negado" },
    });
    await renderPage();

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText(/FORBIDDEN/)).toBeInTheDocument();
    expect(within(alert).getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      "/welcome",
    );
  });

  it("falha de leitura mapeada (VALIDATION): alerta com Tentar novamente (erro ≠ vazio)", async () => {
    mockedUser.mockResolvedValue(user(CREATED + 5_000));
    mockedProgress.mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION", message: "falha" },
    });
    await renderPage();

    const alert = screen.getByRole("alert");
    expect(
      within(alert).getByText(/Não foi possível carregar a Trilha/),
    ).toBeInTheDocument();
    expect(within(alert).getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      "/welcome",
    );
    expect(screen.queryByText(/passos essenciais concluídos/)).toBeNull();
  });

  it("colaborador cujo próximo passo é do administrador: 'Aguardando…', sem 'Continuar'", async () => {
    sessionRole("collaborator");
    mockedUser.mockResolvedValue(user(CREATED + 3 * 24 * 3600 * 1000));
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress(
        { companies: 1, workUnits: 1, employees: 1, ges: 1 },
        { role: "collaborator" },
      ),
    });
    await renderPage();

    const card = screen.getByRole("region", { name: "Trilha de Sucesso" });
    expect(
      within(card).getByText("Habilitar um serviço para a empresa"),
    ).toBeInTheDocument();
    expect(
      within(card).getByText("Aguardando o administrador do escritório"),
    ).toBeInTheDocument();
    expect(
      within(card).queryByRole("link", { name: /Continuar a Trilha/ }),
    ).not.toBeInTheDocument();
  });

  it("passos pendentes só com erro de leitura: alerta, nunca 'concluídos'", async () => {
    mockedUser.mockResolvedValue(user(CREATED + 3 * 24 * 3600 * 1000));
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress({ enabledServices: 1 }, { failed: ["registry"] }),
    });
    await renderPage();

    const card = screen.getByRole("region", { name: "Trilha de Sucesso" });
    expect(within(card).getByRole("alert")).toHaveTextContent(
      /Não foi possível verificar todos os passos/,
    );
    expect(within(card).queryByText(/estão concluídos/)).toBeNull();
  });

  it("revisão P2-1: leitura da empresa falhou → o serviço não vira 'Depende de: Cadastrar empresa'", async () => {
    mockedUser.mockResolvedValue(user(CREATED + 3 * 24 * 3600 * 1000));
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress({}, { failed: ["registry"] }),
    });
    await renderPage();

    const card = screen.getByRole("region", { name: "Trilha de Sucesso" });
    expect(within(card).queryByText(/Depende de/)).toBeNull();
    expect(within(card).queryByText(/Próximo passo/)).toBeNull();
    expect(within(card).getByRole("alert")).toHaveTextContent(
      /Não foi possível verificar todos os passos/,
    );
  });
});
