/**
 * NOB-109: catálogo do texto-base do PCMSO. Chaves únicas, textos padrão não vazios, blocos
 * editáveis validados (texto próprio ou adoção expressa do padrão) e proveniência resolvida.
 */
import {
  getPcmsoTextBlock,
  PCMSO_EDITABLE_TEXT_BLOCK_KEYS,
  PCMSO_TEXT_BLOCKS,
  PCMSO_TEXT_TEMPLATE_VERSION,
  pcmsoTextBlockInputSchema,
  pcmsoTextBlocksOnDefault,
  resolvePcmsoTextBlocks,
  type CurrentPcmsoTextBlock,
} from "@/shared/domains/medicine/pcmso-text-template";

const row = (o: Partial<CurrentPcmsoTextBlock> = {}): CurrentPcmsoTextBlock => ({
  key: "methodology",
  version: 2,
  body: "Texto fictício da coordenadora.",
  revertedToDefault: false,
  templateVersion: PCMSO_TEXT_TEMPLATE_VERSION,
  authorName: "Dra. Fictícia",
  authoredAt: "2026-11-01T10:00:00.000Z",
  ...o,
});

describe("catálogo do texto-base do PCMSO", () => {
  it("chaves únicas, no formato do banco, com título e texto padrão não vazios", () => {
    const keys = PCMSO_TEXT_BLOCKS.map((b) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const block of PCMSO_TEXT_BLOCKS) {
      expect(block.key).toMatch(/^[a-z][a-z_]{2,63}$/);
      expect(block.title.trim().length).toBeGreaterThan(3);
      expect(block.defaultBody.trim().length).toBeGreaterThan(80);
      expect(block.defaultBody.length).toBeLessThanOrEqual(8000);
    }
    expect(PCMSO_TEXT_TEMPLATE_VERSION.trim()).not.toBe("");
  });

  it("cobre os temas mínimos, com fixos e editáveis; sem reprodução de modelo de terceiros", () => {
    for (const key of [
      "objective",
      "responsibilities_employer",
      "responsibilities_physician",
      "methodology",
      "clinical_exam_guidelines",
      "interpretation_reference",
      "health_actions",
      "first_aid",
      "medical_records",
      "analytical_report_scope",
      "program_review",
    ])
      expect(getPcmsoTextBlock(key)).not.toBeNull();
    expect(getPcmsoTextBlock("medical_records")?.defaultBody).toMatch(
      /20 \(vinte\) anos/,
    );
    expect(getPcmsoTextBlock("analytical_report_scope")?.reference).toBe("NR-7 7.6.2");
    expect(PCMSO_EDITABLE_TEXT_BLOCK_KEYS.length).toBeGreaterThan(0);
    expect(PCMSO_TEXT_BLOCKS.some((b) => b.kind === "fixed")).toBe(true);
    const all = PCMSO_TEXT_BLOCKS.map((b) => b.defaultBody).join(" ");
    expect(all).not.toMatch(/REPRODU[ÇC][ÃA]O PROIBIDA|ANAMT/i);
  });

  it("entrada: texto próprio ou adoção do padrão; bloco fixo ou desconhecido é recusado", () => {
    expect(
      pcmsoTextBlockInputSchema.parse({ key: "methodology", body: "  Texto  " }),
    ).toEqual({ key: "methodology", body: "Texto", revertToDefault: false });
    expect(
      pcmsoTextBlockInputSchema.parse({ key: "first_aid", revertToDefault: true }),
    ).toEqual({ key: "first_aid", body: null, revertToDefault: true });
    for (const bad of [
      { key: "objective", body: "x" },
      { key: "inexistente", body: "x" },
      { key: "methodology", body: "   " },
      { key: "methodology" },
      { key: "methodology", body: "x", revertToDefault: true },
      { key: "methodology", body: "x".repeat(8001) },
      { key: "methodology", body: "x", extra: 1 },
    ])
      expect(pcmsoTextBlockInputSchema.safeParse(bad).success).toBe(false);
  });

  it("resolve o texto efetivo e a proveniência; padrão não revisado é listado", () => {
    const resolved = resolvePcmsoTextBlocks([
      row(),
      row({ key: "first_aid", version: 1, body: null, revertedToDefault: true }),
      // Linha de bloco fixo nunca substitui o texto do modelo.
      row({ key: "objective", body: "Tentativa." }),
    ]);
    expect(resolved.map((b) => b.key)).toEqual(PCMSO_TEXT_BLOCKS.map((b) => b.key));
    const by = (k: string) => resolved.find((b) => b.key === k)!;
    expect(by("methodology")).toMatchObject({
      source: "edited",
      body: "Texto fictício da coordenadora.",
      version: 2,
      authorName: "Dra. Fictícia",
    });
    expect(by("first_aid")).toMatchObject({
      source: "default_adopted",
      body: getPcmsoTextBlock("first_aid")!.defaultBody,
      version: 1,
    });
    expect(by("objective")).toMatchObject({
      source: "fixed",
      body: getPcmsoTextBlock("objective")!.defaultBody,
      version: null,
    });
    expect(by("program_review")).toMatchObject({ source: "default", version: null });
    const onDefault = pcmsoTextBlocksOnDefault([row()]).map((b) => b.key);
    expect(onDefault).not.toContain("methodology");
    expect(onDefault).not.toContain("objective");
    expect(onDefault).toEqual(
      PCMSO_EDITABLE_TEXT_BLOCK_KEYS.filter((k) => k !== "methodology"),
    );
    // Nenhum valor indefinido: o conteúdo vai para o hash e para o jsonb.
    expect(JSON.stringify(resolved)).not.toMatch(/undefined/);
    for (const b of resolved)
      for (const value of Object.values(b)) expect(value).not.toBeUndefined();
  });
});
