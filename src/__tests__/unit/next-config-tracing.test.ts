/**
 * @jest-environment node
 */
import nextConfig from "../../../next.config";
import { PGR_DOCX_TEMPLATE_FILE } from "@/shared/domains/pgr/pgr-docx/template-file";

// O picomatch embutido no Next não traz tipos; a assinatura usada é só esta.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const picomatch = require("next/dist/compiled/picomatch") as (
  glob: string,
  options: { dot: boolean; contains: boolean },
) => (input: string) => boolean;

// Mesma regra do build do Next (`collect-build-traces`): a chave é um glob casado contra a rota
// normalizada com `{ dot: true, contains: true }`.
function tracedFor(route: string): string[] {
  const includes = nextConfig.outputFileTracingIncludes ?? {};
  return Object.entries(includes)
    .filter(([glob]) => picomatch(glob, { dot: true, contains: true })(route))
    .flatMap(([, files]) => files.map((file) => file.replace(/^\.\//, "")));
}

describe("next.config — arquivos lidos do disco entram no deploy (NOB-110)", () => {
  // Rotas cujo código chega a `pgrDocxTemplateSha256` (aprovação, assinatura, emissão conferida,
  // Trilha e hub da empresa). Sem o template, o editor do PGR não oferecia assinatura nem emissão.
  it.each([
    "/pgr/[id]",
    "/pgr/[id]/reviews",
    "/getting-started",
    "/companies/[id]",
    "/welcome",
    "/api/v1/pgr/[id]/approval",
    "/api/v1/pgr/[id]/signature",
    "/api/v1/pgr/[id]/pdf",
    "/api/v1/pgr/[id]/docx",
  ])("o template DOCX do PGR acompanha %s", (route) => {
    expect(tracedFor(route)).toContain(PGR_DOCX_TEMPLATE_FILE);
  });

  it.each([
    "/health-exams/[id]/aso",
    "/api/v1/health-exams/[id]/signed-asos/[signedId]/s2220",
  ])("os XSD do S-2220 continuam em %s", (route) => {
    expect(tracedFor(route)).toContain("src/shared/domains/esocial/xsd/**/*.xsd");
  });
});
