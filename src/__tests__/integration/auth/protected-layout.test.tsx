/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import { redirect } from "next/navigation";

jest.mock("next/navigation", () => ({
  redirect: jest.fn((path: string) => {
    throw new Error(`__redirect:${path}`);
  }),
  // O mega-menu (NavMenu) usa usePathname para destacar a rota ativa.
  usePathname: () => "/dashboard",
}));

jest.mock("next/headers", () => ({
  headers: jest.fn(async () => ({
    get: (key: string) => (key === "x-pathname" ? "/dashboard" : null),
  })),
}));

jest.mock("@clerk/nextjs", () => ({
  useUser: () => ({ user: { firstName: "Douglas", username: "douglas" } }),
  // UserProfilePill usa useClerk() para signOut — precisa estar no mock
  useClerk: () => ({ signOut: jest.fn() }),
  UserButton: () => <div data-testid="user-button" />,
  OrganizationSwitcher: (props: {
    hidePersonal?: boolean;
    afterSelectOrganizationUrl?: string;
  }) => (
    <div
      data-testid="org-switcher"
      data-hide-personal={String(Boolean(props.hidePersonal))}
      data-after-select={props.afterSelectOrganizationUrl}
    />
  ),
}));

// O seletor de tenant (server component async) é composto na barra unificada.
jest.mock("@/app/_components/tenant-switcher", () => ({
  TenantSwitcher: () => <div data-testid="tenant-switcher" />,
}));

// O sino de notificações importa Server Action → cadeia de DB; mockar evita
// carregar o driver postgres no jsdom.
jest.mock("@/app/(protected)/_ui/notifications-bell", () => ({
  NotificationsBell: () => <div data-testid="notifications-bell" />,
}));

jest.mock("@/shared/auth/require-tenant-context", () => ({
  requireTenantContext: jest.fn(),
}));

// Badge da Trilha de Sucesso: a Server Action importa a cadeia de DB;
// mockar evita carregar o driver postgres no jsdom (mesmo motivo do sino acima).
jest.mock("@/shared/server/actions/platform/onboarding", () => ({
  getOnboardingProgressAction: jest.fn(async () => ({
    ok: true,
    data: { allDone: true, tracks: [] },
  })),
  getOfficeTrailBadgeAction: jest.fn(async () => ({ ok: true, data: { show: false } })),
}));

// Áreas do menu: a equipe lê o escopo pela MESMA leitura das capacidades da página
// (`listAccessScopesAction` via `readOwnAccessScopes`); o client, pela action dele.
jest.mock("@/shared/server/actions/platform/access-scopes", () => ({
  getOwnAccessAreasAction: jest.fn(),
  listAccessScopesAction: jest.fn(),
}));

import {
  getOwnAccessAreasAction,
  listAccessScopesAction,
} from "@/shared/server/actions/platform/access-scopes";

const scope = (area: "safety" | "health") => ({
  id: `s_${area}`,
  userId: "user_2",
  companyId: "c1",
  companyName: "Empresa",
  workUnitId: null,
  workUnitName: null,
  area,
  grantedBy: "user_1",
  grantedAt: new Date(0),
});
import {
  getOfficeTrailBadgeAction,
  getOnboardingProgressAction,
} from "@/shared/server/actions/platform/onboarding";
import { requireTenantContext } from "@/shared/auth/require-tenant-context";
import { NoTenantContextError, UnauthorizedError } from "@/shared/auth/errors";
import ProtectedLayout from "@/app/(protected)/layout";

const mockedRequire = requireTenantContext as jest.MockedFunction<
  typeof requireTenantContext
>;
const mockedRedirect = redirect as unknown as jest.Mock;

const renderLayout = async () => {
  const node = await ProtectedLayout({ children: <span>conteúdo</span> });
  return render(node as React.ReactElement);
};

describe("ProtectedLayout (gate Modelo B via requireTenantContext)", () => {
  beforeEach(() => {
    mockedRequire.mockReset();
    mockedRedirect.mockClear();
    jest.mocked(getOwnAccessAreasAction).mockReset();
    jest
      .mocked(getOwnAccessAreasAction)
      .mockResolvedValue({ ok: true, data: ["safety", "health"] });
    jest.mocked(listAccessScopesAction).mockReset();
    jest.mocked(listAccessScopesAction).mockResolvedValue({ ok: true, data: [] });
  });

  it("(a) sem sessão (UnauthorizedError) → redirect('/sign-in?redirect_url=...')", async () => {
    mockedRequire.mockRejectedValue(new UnauthorizedError());

    await expect(renderLayout()).rejects.toThrow(/__redirect:\/sign-in/);
    expect(mockedRedirect).toHaveBeenCalledWith("/sign-in?redirect_url=%2Fdashboard");
  });

  it("(b) sem tenant ativo (NoTenantContextError) → redirect('/no-organization') (FR-024)", async () => {
    mockedRequire.mockRejectedValue(new NoTenantContextError());

    await expect(renderLayout()).rejects.toThrow(/__redirect:\/no-organization/);
    // Nunca `/sign-in`: a sessão existe, e o Clerk devolveria a pessoa para cá
    // — laço de redirecionamento. O bloqueio da FR-024 continua valendo.
    expect(mockedRedirect).toHaveBeenCalledWith("/no-organization");
    expect(mockedRedirect).not.toHaveBeenCalledWith("/sign-in");
  });

  it("(c) tenant ativo resolvido → renderiza children, sem onboarding nem switcher duplicado", async () => {
    mockedRequire.mockResolvedValue({
      userId: "user_1",
      tenantId: "tenant_1",
      plan: "free",
      role: "owner",
    });

    const { container } = await renderLayout();
    expect(container.textContent).toContain("conteúdo");
    expect(screen.queryByTestId("org-switcher")).toBeNull();
    expect(mockedRedirect).not.toHaveBeenCalled();
  });

  // Revisão P4 · P2-5: o layout roda em toda navegação; o badge só lê se há documento
  // disponível (uma consulta), nunca o progresso inteiro da Trilha.
  it.each([
    [{ ok: true, data: { show: true } }, 1],
    [{ ok: true, data: { show: false } }, 0],
    [{ ok: false, error: { code: "FORBIDDEN", message: "cliente" } }, 0],
  ] as const)(
    "(f) badge do header só pela leitura do documento: %j",
    async (result, badges) => {
      mockedRequire.mockResolvedValue({
        userId: "user_1",
        tenantId: "tenant_1",
        plan: "free",
        role: "owner",
      });
      jest.mocked(getOfficeTrailBadgeAction).mockResolvedValue(result as never);
      jest.mocked(getOnboardingProgressAction).mockClear();

      await renderLayout();
      expect(getOfficeTrailBadgeAction).toHaveBeenCalled();
      expect(getOnboardingProgressAction).not.toHaveBeenCalled();
      expect(screen.queryAllByLabelText("Trilha de Sucesso pendente")).toHaveLength(
        badges,
      );
    },
  );

  it("(d) menu reflete as áreas permitidas do usuário (NOB-175)", async () => {
    mockedRequire.mockResolvedValue({
      userId: "user_2",
      tenantId: "tenant_1",
      plan: "pro",
      role: "collaborator",
    });
    jest
      .mocked(listAccessScopesAction)
      .mockResolvedValue({ ok: true, data: [scope("health")] });

    await renderLayout();
    // Uma leitura do escopo (a mesma das capacidades da página), sem a leitura separada.
    expect(listAccessScopesAction).toHaveBeenCalledTimes(1);
    expect(getOwnAccessAreasAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Gestão de Segurança/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Medicina do Trabalho/ })).toBeTruthy();
  });

  // F8 · P8 (G-03): Trilha, Pendências, sino e os itens do avatar dão 403 ao client.
  it("(g) header do client: sem Trilha, Pendências nem sino; menu só com o que ele abre", async () => {
    mockedRequire.mockResolvedValue({
      userId: "user_3",
      tenantId: "tenant_1",
      plan: "pro",
      role: "client",
    });

    await renderLayout();
    expect(screen.queryByTestId("notifications-bell")).toBeNull();
    expect(screen.queryByTitle("Trilha do Sucesso — PGR-e")).toBeNull();
    expect(screen.queryByTitle("Pendências")).toBeNull();
    expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Cadastro/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Boas-vindas" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Abrir Menu de Perfil" })).toBeTruthy();
  });

  it("(h) header do escritório mantém Trilha, Pendências e sino", async () => {
    mockedRequire.mockResolvedValue({
      userId: "user_1",
      tenantId: "tenant_1",
      plan: "free",
      role: "owner",
    });

    await renderLayout();
    expect(screen.getByTestId("notifications-bell")).toBeTruthy();
    expect(screen.getByTitle("Trilha do Sucesso — PGR-e")).toBeTruthy();
    expect(screen.getByTitle("Pendências")).toBeTruthy();
  });

  it("(e) sem conseguir ler as áreas, o menu não oferece nenhuma área restrita", async () => {
    mockedRequire.mockResolvedValue({
      userId: "user_2",
      tenantId: "tenant_1",
      plan: "pro",
      role: "collaborator",
    });
    jest.mocked(listAccessScopesAction).mockResolvedValue({
      ok: false,
      error: { code: "UNKNOWN", message: "falha" },
    });

    await renderLayout();
    expect(screen.queryByRole("button", { name: /Gestão de Segurança/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Medicina do Trabalho/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Cadastro/ })).toBeTruthy();
  });
});
