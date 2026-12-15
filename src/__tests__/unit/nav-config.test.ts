import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  allNavHrefs,
  groupHrefs,
  homeHrefFor,
  isOfficeRole,
  NAV,
  visibleNav,
} from "@/app/(protected)/_components/nav-config";
import { OFFICE_STAFF_ROLES } from "@/shared/auth/require-office-staff";
import { ACCESS_AREAS } from "@/shared/domains/platform/access-scopes";

// `require-office-staff` só é importado pela constante; a cadeia da sessão não roda aqui.
jest.mock("@/shared/auth/require-tenant-context", () => ({
  requireTenantContext: jest.fn(),
}));

const PROTECTED_DIR = join(process.cwd(), "src", "app", "(protected)");

const SHARED_MASTER_DATA = [
  "/companies",
  "/work-units",
  "/job-roles",
  "/ges",
  "/employees",
  "/categories",
  "/vehicles",
  "/form-controls",
];

const SAFETY_ONLY = [
  "/service-orders",
  "/work-permits",
  "/epi-catalog",
  "/epi-stock",
  "/epi-returns",
  "/training-catalog",
  "/training-compliance",
  "/training-expiry",
  "/inspection-plans",
];

const SHORTCUTS_IN_BOTH_AREAS = ["/incidents", "/psychosocial/campaigns"];

describe("mapa de menus (NOB-172, SEG-06)", () => {
  it("leva cada item a uma página que existe", () => {
    const broken = allNavHrefs().filter(
      (href) => !existsSync(join(PROTECTED_DIR, ...href.split("/"), "page.tsx")),
    );

    expect(broken).toEqual([]);
  });

  it("mantém no Cadastro só os cadastros mestres compartilhados", () => {
    expect(groupHrefs("Cadastro")).toEqual(SHARED_MASTER_DATA);
  });

  it("trata OS, permissões de trabalho, EPI, treinamentos e planos de inspeção como Segurança", () => {
    const safety = groupHrefs("Gestão de Segurança");
    const health = groupHrefs("Medicina do Trabalho");

    expect(SAFETY_ONLY.filter((href) => !safety.includes(href))).toEqual([]);
    expect(SAFETY_ONLY.filter((href) => health.includes(href))).toEqual([]);
  });

  it("dá entrada a incidentes e psicossocial nas duas áreas", () => {
    const safety = groupHrefs("Gestão de Segurança");
    const health = groupHrefs("Medicina do Trabalho");

    expect(SHORTCUTS_IN_BOTH_AREAS.filter((href) => !safety.includes(href))).toEqual([]);
    expect(SHORTCUTS_IN_BOTH_AREAS.filter((href) => !health.includes(href))).toEqual([]);
  });

  it("só repete destino entre áreas nos atalhos previstos, nunca dentro do mesmo menu", () => {
    const groups = NAV.flatMap((entry) => (entry.kind === "group" ? [entry.label] : []));
    const repeatedInsideGroup = groups.filter((label) => {
      const hrefs = groupHrefs(label);
      return new Set(hrefs).size !== hrefs.length;
    });
    const hrefs = allNavHrefs();
    const repeatedAcrossGroups = [
      ...new Set(hrefs.filter((href, index) => hrefs.indexOf(href) !== index)),
    ];

    expect(repeatedInsideGroup).toEqual([]);
    expect(repeatedAcrossGroups).toEqual(SHORTCUTS_IN_BOTH_AREAS);
  });

  it("expõe a emissão de relatórios em PDF no menu", () => {
    expect(groupHrefs("Módulos")).toContain("/reports");
  });

  it("dá entrada à política de guarda e descarte junto do GED", () => {
    expect(groupHrefs("Qualidade")).toEqual(["/documents", "/retention"]);
  });

  it("mostra ao escritório o menu inteiro, menos o início do cliente (NOB-175, P8)", () => {
    const officeNav = NAV.filter(
      (entry) => entry.kind !== "link" || entry.href !== "/welcome",
    );

    expect(visibleNav(["safety", "health"], "owner")).toEqual(officeNav);
    expect(visibleNav(["safety", "health"], "collaborator")).toEqual(officeNav);
  });

  it("esconde Gestão de Segurança e o PGR de quem só tem a área de Saúde", () => {
    const nav = visibleNav(["health"], "collaborator");
    const hrefs = allNavHrefs(nav);

    expect(nav.map((entry) => entry.label)).not.toContain("Gestão de Segurança");
    expect(nav.map((entry) => entry.label)).toContain("Medicina do Trabalho");
    expect(hrefs).toEqual(expect.arrayContaining([...SHORTCUTS_IN_BOTH_AREAS]));
    expect(hrefs).toEqual(expect.arrayContaining(SHARED_MASTER_DATA));
    expect(hrefs.filter((href) => ["/pgr", "/risks"].includes(href))).toEqual([]);
    expect(SAFETY_ONLY.filter((href) => hrefs.includes(href))).toEqual([]);
  });

  it("esconde Medicina do Trabalho de quem só tem a área de Segurança", () => {
    const nav = visibleNav(["safety"], "collaborator");
    const hrefs = allNavHrefs(nav);

    expect(nav.map((entry) => entry.label)).not.toContain("Medicina do Trabalho");
    expect(hrefs).toEqual(
      expect.arrayContaining(["/pgr", "/risks", ...SHORTCUTS_IN_BOTH_AREAS]),
    );
    expect(
      hrefs.filter((href) => ["/health-exams", "/medicos", "/medicine"].includes(href)),
    ).toEqual([]);
  });

  it("sem área nenhuma deixa só o que não pertence a uma área", () => {
    expect(visibleNav([], "collaborator").map((entry) => entry.label)).toEqual([
      "Dashboard",
      "Módulos",
      "Cadastro",
      "Qualidade",
    ]);
    expect(allNavHrefs(visibleNav([], "collaborator"))).not.toContain("/pgr");
  });

  it("mantém a identidade profissional na Medicina do Trabalho", () => {
    expect(groupHrefs("Medicina do Trabalho")).toContain("/professional-identity");
  });
});

describe("menu por papel (F8 · P8, G-01)", () => {
  it("o client vê só o início, as autorizações de riscos e a identidade profissional", () => {
    expect(allNavHrefs(visibleNav(ACCESS_AREAS, "client"))).toEqual([
      "/welcome",
      "/risk-authorizations",
      "/professional-identity",
    ]);
  });

  it("o client não vê Dashboard nem nenhum grupo do escritório", () => {
    const labels = visibleNav(ACCESS_AREAS, "client").map((entry) => entry.label);

    expect(labels).toEqual(["Boas-vindas", "Medicina do Trabalho"]);
  });

  it("papel desconhecido cai no menu do client (menor privilégio)", () => {
    expect(visibleNav(ACCESS_AREAS, "org:guest")).toEqual(
      visibleNav(ACCESS_AREAS, "client"),
    );
  });

  it("o escritório não recebe o atalho de início do client", () => {
    expect(allNavHrefs(visibleNav(ACCESS_AREAS, "owner"))).not.toContain("/welcome");
  });

  it("trata como escritório exatamente os papéis que requireOfficeStaff admite", () => {
    for (const role of ["owner", "collaborator", "client", "org:admin", ""]) {
      expect(isOfficeRole(role)).toBe(OFFICE_STAFF_ROLES.has(role));
    }
  });

  it("manda o client para /welcome e o escritório para /dashboard (G-02)", () => {
    expect(homeHrefFor("client")).toBe("/welcome");
    expect(homeHrefFor(null)).toBe("/welcome");
    expect(homeHrefFor("owner")).toBe("/dashboard");
    expect(homeHrefFor("collaborator")).toBe("/dashboard");
  });
});

describe("nomes únicos (F8 · P8, G-37)", () => {
  it("dá o mesmo rótulo a um destino repetido em mais de um menu", () => {
    const labelsByHref = new Map<string, Set<string>>();
    const add = (href: string, label: string) =>
      labelsByHref.set(href, (labelsByHref.get(href) ?? new Set()).add(label));
    for (const entry of NAV) {
      if (entry.kind === "link") {
        add(entry.href, entry.label);
        continue;
      }
      for (const item of entry.items) {
        if (item.href) add(item.href, item.label);
        for (const child of item.children ?? []) add(child.href, child.label);
      }
    }

    const divergent = [...labelsByHref].filter(([, labels]) => labels.size > 1);
    expect(divergent).toEqual([]);
  });
});
