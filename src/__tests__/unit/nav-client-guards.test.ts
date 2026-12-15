import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { allNavHrefs, visibleNav } from "@/app/(protected)/_components/nav-config";
import type { AccessArea } from "@/shared/domains/platform/access-scopes";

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

function routeFiles(href: string): string[] {
  const segments = href.split("/").filter(Boolean);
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
