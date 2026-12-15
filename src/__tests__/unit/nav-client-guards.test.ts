import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { render } from "@testing-library/react";
import { currentUser } from "@clerk/nextjs/server";

import { allNavHrefs, visibleNav } from "@/app/(protected)/_components/nav-config";
import WelcomePage from "@/app/(protected)/welcome/page";
import { requireTenantContext } from "@/shared/auth/require-tenant-context";
import type { AccessArea } from "@/shared/domains/platform/access-scopes";
import { getOnboardingProgressAction } from "@/shared/server/actions/platform/onboarding";

jest.mock("@clerk/nextjs/server", () => ({ currentUser: jest.fn() }));
jest.mock("@/shared/auth/require-tenant-context", () => ({
  requireTenantContext: jest.fn(),
}));
jest.mock("@/shared/server/actions/platform/onboarding", () => ({
  getOnboardingProgressAction: jest.fn(),
}));

/**
 * F8 · P8 (§8.2): o menu é conforto, não segurança — mas não pode oferecer ao `client` um
 * destino que dá 403. Checagem estática: para cada `href` que `visibleNav` mostra ao `client`
 * (com qualquer combinação de áreas), nem a página nem um layout no caminho chama um guard
 * que recusa o `client`.
 */
const PROTECTED_DIR = join(process.cwd(), "src", "app", "(protected)");

// Guards de página que recusam o `client` (o primeiro é o do escritório; o segundo, o da
// plataforma). `forbidden(` cobre um 403 escrito à mão na própria página.
const CLIENT_REJECTING_GUARDS = [
  "requireOfficeStaffPage",
  "requireMasterPage",
  "forbidden(",
];

const AREA_SETS: AccessArea[][] = [["safety", "health"], ["safety"], ["health"], []];

function pathOf(href: string): string {
  return href.split(/[?#]/)[0];
}

function routeFiles(href: string): string[] {
  const segments = pathOf(href).split("/").filter(Boolean);
  const layouts = segments.map((_, index) =>
    join(PROTECTED_DIR, ...segments.slice(0, index + 1), "layout.tsx"),
  );
  return [join(PROTECTED_DIR, ...segments, "page.tsx"), ...layouts].filter((file) =>
    existsSync(file),
  );
}

function guardsIn(file: string): string[] {
  const source = readFileSync(file, "utf8");
  return CLIENT_REJECTING_GUARDS.filter((guard) => source.includes(guard));
}

const clientHrefs = [
  ...new Set(AREA_SETS.flatMap((areas) => allNavHrefs(visibleNav(areas, "client")))),
];

describe("menu do client × guards das páginas (F8 · P8)", () => {
  it("o client tem algum destino no menu", () => {
    expect(clientHrefs.length).toBeGreaterThan(0);
  });

  it.each(clientHrefs)("%s existe e não recusa o client", (href) => {
    const page = join(PROTECTED_DIR, ...href.split("/").filter(Boolean), "page.tsx");
    expect(existsSync(page)).toBe(true);

    const blocked = routeFiles(href).flatMap((file) =>
      guardsIn(file).map((guard) => `${file}: ${guard}`),
    );
    expect(blocked).toEqual([]);
  });

  it("a checagem acusa uma página do escritório (prova de que o teste morde)", () => {
    expect(guardsIn(join(PROTECTED_DIR, "dashboard", "page.tsx"))).toContain(
      "requireOfficeStaffPage",
    );
  });
});

/**
 * Revisão da P8 (P2-1): o 403 manda o `client` para `/welcome` — a página não pode ser um
 * beco cheio de outros 403. Renderiza `/welcome` com a sessão de `client` e aplica a mesma
 * checagem a cada link interno que ela mostra.
 */
describe("links do /welcome para o client × guards (F8 · P8, revisão P2-1)", () => {
  async function clientWelcomeHrefs(): Promise<string[]> {
    jest.mocked(requireTenantContext).mockResolvedValue({
      userId: "u_client",
      tenantId: "org_a",
      plan: "pro",
      role: "client",
    });
    jest.mocked(currentUser).mockResolvedValue({
      firstName: "Ana",
      createdAt: Date.UTC(2026, 0, 1),
      lastSignInAt: Date.UTC(2026, 11, 1),
    } as never);
    const { container, unmount } = render(await WelcomePage());
    const hrefs = [...container.querySelectorAll("a[href]")]
      .map((link) => link.getAttribute("href") ?? "")
      .filter((href) => href.startsWith("/"));
    unmount();
    return [...new Set(hrefs)];
  }

  it("não lê a Trilha para o client", async () => {
    await clientWelcomeHrefs();
    expect(getOnboardingProgressAction).not.toHaveBeenCalled();
  });

  it("mostra ao client a ação dele: indicar quem autoriza os riscos (§8.2)", async () => {
    expect(await clientWelcomeHrefs()).toContain("/risk-authorizations");
  });

  it("nenhum link do /welcome do client leva a uma página que o recusa", async () => {
    const hrefs = await clientWelcomeHrefs();
    const blocked = hrefs.flatMap((href) => {
      const page = join(
        PROTECTED_DIR,
        ...pathOf(href).split("/").filter(Boolean),
        "page.tsx",
      );
      if (!existsSync(page)) return [`${href}: página inexistente`];
      return routeFiles(href).flatMap((file) =>
        guardsIn(file).map((guard) => `${href}: ${guard}`),
      );
    });
    expect(blocked).toEqual([]);
  });
});
