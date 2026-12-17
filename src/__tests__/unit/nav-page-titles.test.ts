import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NAV } from "@/app/(protected)/_components/nav-config";

/**
 * F8 · P8 (G-38): o título da página é o rótulo do menu. Lê o `title` do primeiro
 * `<PageHeader>` do `page.tsx` (ou o `<h1>` do arquivo indicado em `TITLE_SOURCE`) e
 * compara com o rótulo de cada item.
 */
const PROTECTED_DIR = join(process.cwd(), "src", "app", "(protected)");

/** Páginas cujo título não está no `page.tsx`. */
const TITLE_SOURCE: Record<string, string> = {
  "/dashboard": join("dashboard", "_components", "dashboard-client-wrapper.tsx"),
};

/**
 * Fora da comparação, cada um com o motivo:
 * - `/welcome`: o título é uma saudação com o nome da pessoa;
 * - telas da Medicina (M3, fora da F8 na develop): Painel, Autorizações de riscos e Exames e
 *   ASO ("PCMSO por empresa" já segue a regra, M2). Os atalhos da Medicina para telas de Segurança entram.
 */
const OUT_OF_SCOPE = new Set([
  "/welcome",
  "/medicine",
  "/risk-authorizations",
  "/health-exams",
]);

function menuLabels(): [string, string][] {
  return NAV.flatMap((entry): [string, string][] => {
    if (entry.kind === "link") return [[entry.href, entry.label]];
    return entry.items.flatMap((item): [string, string][] => [
      ...(item.href ? [[item.href, item.label] as [string, string]] : []),
      ...(item.children ?? []).map((child): [string, string] => [
        child.href,
        child.label,
      ]),
    ]);
  });
}

function pageTitle(href: string): string | null {
  const relative =
    TITLE_SOURCE[href] ?? join(...href.split("/").filter(Boolean), "page.tsx");
  const source = readFileSync(join(PROTECTED_DIR, relative), "utf8");
  const header = /<PageHeader[\s\S]*?\btitle="([^"]+)"/.exec(source);
  if (header) return header[1];
  const h1 = /<h1[^>]*>\s*([^<{]+?)\s*<\/h1>/.exec(source);
  return h1 ? h1[1] : null;
}

const cases = [
  ...new Map(menuLabels().filter(([href]) => !OUT_OF_SCOPE.has(href))).entries(),
];

describe("título da página = rótulo do menu (F8 · P8, G-38)", () => {
  it.each(cases)("%s → %s", (href, label) => {
    expect(pageTitle(href)).toBe(label);
  });

  it("cobre os 6 casos do desenho", () => {
    const hrefs = cases.map(([href]) => href);
    expect(hrefs).toEqual(
      expect.arrayContaining([
        "/reports",
        "/job-roles",
        "/training-catalog",
        "/training-compliance",
        "/psychosocial/risk-factors",
        "/retention",
      ]),
    );
  });
});
