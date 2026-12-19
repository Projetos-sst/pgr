import { z } from "zod";

/**
 * Abas do editor do PGR que a URL pode pedir (`?tab=`). Só estas chaves; qualquer outra
 * coisa abre na Identificação. Módulo puro: a página (servidor) e o editor (cliente) usam.
 */
export const PGR_EDITOR_TABS = [
  "basic",
  "ges",
  "consolidated",
  "revisions",
  "signature",
  "documents",
] as const;

export type PgrEditorTab = (typeof PGR_EDITOR_TABS)[number];

export function parsePgrEditorTab(value: unknown): PgrEditorTab {
  return PGR_EDITOR_TABS.find((tab) => tab === value) ?? "basic";
}

export function parseFocusRiskId(value: unknown): string | undefined {
  return z.guid().safeParse(value).data;
}
