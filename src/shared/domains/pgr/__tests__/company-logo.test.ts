import {
  MAX_LOGO_BYTES,
  isTenantCompanyLogoPath,
  validateLogoFile,
} from "@/shared/domains/pgr/company-logo";

const validFile = { name: "logo.png", size: 1024, type: "image/png" };

describe("validateLogoFile", () => {
  it("aceita PNG dentro do teto", () => {
    expect(validateLogoFile(validFile)).toEqual({ ok: true, extension: "png" });
  });

  it("aceita JPG dentro do teto", () => {
    expect(validateLogoFile({ ...validFile, type: "image/jpeg" })).toEqual({
      ok: true,
      extension: "jpg",
    });
  });

  it("rejeita arquivo ausente", () => {
    expect(validateLogoFile(null)).toMatchObject({ reason: "MISSING_FILE" });
    expect(validateLogoFile(undefined)).toMatchObject({ reason: "MISSING_FILE" });
  });

  it("rejeita arquivo vazio (size <= 0)", () => {
    expect(validateLogoFile({ ...validFile, size: 0 })).toMatchObject({
      reason: "EMPTY_FILE",
    });
    expect(validateLogoFile({ ...validFile, size: -1 })).toMatchObject({
      reason: "EMPTY_FILE",
    });
  });

  it("rejeita tipo não permitido (ex.: PDF)", () => {
    expect(validateLogoFile({ ...validFile, type: "application/pdf" })).toMatchObject({
      reason: "TYPE_NOT_ALLOWED",
    });
  });

  it("aceita exatamente no teto de tamanho (5 MB)", () => {
    expect(validateLogoFile({ ...validFile, size: MAX_LOGO_BYTES })).toEqual({
      ok: true,
      extension: "png",
    });
  });

  it("rejeita acima do teto de tamanho", () => {
    expect(validateLogoFile({ ...validFile, size: MAX_LOGO_BYTES + 1 })).toMatchObject({
      reason: "TOO_LARGE",
    });
  });
});

describe("isTenantCompanyLogoPath (NOB-110, leitura do logo para o ASO)", () => {
  const id = "0f8b6c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b";
  it("aceita o leiaute do upload deste tenant (png/jpg)", () => {
    // Mesmo formato de `buildCompanyLogoPath` (company-logo-storage.ts).
    expect(isTenantCompanyLogoPath("org_a", `org_a/logos/${id}.png`)).toBe(true);
    expect(isTenantCompanyLogoPath("org_a", `org_a/logos/${id}.jpg`)).toBe(true);
  });

  it.each([
    ["outro tenant", `org_b/logos/${id}.png`],
    ["prefixo parecido", `org_ab/logos/${id}.png`],
    ["subida de diretório", `org_a/logos/../../org_b/logos/${id}.png`],
    ["ponto-ponto no nome", `org_a/logos/..${id}.png`],
    ["barra invertida", `org_a\logos\${id}.png`],
    ["segmento vazio", `org_a//logos/${id}.png`],
    ["barra final", `org_a/logos/${id}.png/`],
    ["outra pasta", `org_a/aso/${id}.png`],
    ["nome fora do padrão", "org_a/logos/logo.png"],
    ["extensão não aceita", `org_a/logos/${id}.svg`],
    ["subpasta extra", `org_a/logos/x/${id}.png`],
    ["vazio", ""],
  ])("recusa %s", (_, path) => {
    expect(isTenantCompanyLogoPath("org_a", path)).toBe(false);
  });

  it("sem tenant ou sem caminho: recusa", () => {
    expect(isTenantCompanyLogoPath("", `org_a/logos/${id}.png`)).toBe(false);
    expect(isTenantCompanyLogoPath("org_a", null)).toBe(false);
  });
});
