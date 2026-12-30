import { z } from "zod";

import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";

import annexIJson from "./nr7-annex-i/annex-i.json";
import {
  ANNEX_I_QUADROS,
  annexIFileSchema,
  type AnnexIEntry,
  type AnnexIQuadro,
} from "./nr7-annex-i/annex-i-file";
import { normalizeForSearch } from "./procedure-catalog";

/**
 * Catálogo do Anexo I da NR-7, Quadros 1 e 2 (NOB-110, F6c2, lacuna 7): só leitura, a partir do
 * arquivo importado do PDF oficial (`nr7-annex-i/annex-i.json`). Sem tabela nem migration: um
 * catálogo persistido só depois da curadoria clínica D7.1 (Dr. Alcides); até lá nenhuma linha está
 * aprovada. Só linha validada clinicamente e sem problema estrutural é selecionável; valores só
 * como texto; nada é sugerido nem ligado às Tabelas 24/27.
 */
const FILE = annexIFileSchema.parse(annexIJson);

export const ANNEX_I_SOURCE = {
  source: FILE.source,
  url: FILE.url,
  sha256: FILE.sha256,
  importedOn: FILE.importedOn,
  status: FILE.status,
  note: FILE.note,
  problems: FILE.problems,
  count: FILE.count,
} as const;

export const ANNEX_I_VERIFICATION_LABELS = {
  verified: "Conferido",
  unverified: "Não conferido",
} as const;

export type AnnexIEntryView = AnnexIEntry & {
  /** Só linha validada clinicamente e sem problema estrutural pode ser escolhida (D7.2). */
  selectable: boolean;
  verificationLabel: string;
};

/**
 * Disponibilidade (derivada, nunca gravada): só linha validada clinicamente, com a conferência
 * registrada, E sem problema estrutural. Qualquer automação clínica futura (sugestão de exame,
 * plano, alerta) só pode ler linhas que passem aqui.
 */
export function isSelectableAnnexIEntry(
  entry: Pick<AnnexIEntry, "verification" | "structuralIssues">,
): boolean {
  return entry.verification === "verified" && entry.structuralIssues.length === 0;
}

const toView = (entry: AnnexIEntry): AnnexIEntryView => ({
  ...entry,
  selectable: isSelectableAnnexIEntry(entry),
  verificationLabel: ANNEX_I_VERIFICATION_LABELS[entry.verification],
});

export const annexISearchSchema = z
  .object({
    q: z.string().trim().max(100, "Pesquisa muito longa.").default(""),
    quadro: z.preprocess(
      (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
      z.union([z.literal(1), z.literal(2)], { error: "Quadro: 1 ou 2." }).optional(),
    ),
  })
  .strict();

const INDEX = FILE.entries.map((entry) => ({
  entry,
  text: normalizeForSearch(
    [entry.agent, entry.cas ?? "", entry.indicator, entry.collectionMoment ?? ""].join(
      " ",
    ),
  ),
}));

/** Busca por agente, CAS, indicador ou momento (todas as palavras, sem acento), por quadro. */
export function searchAnnexI(
  input: { q?: string; quadro?: AnnexIQuadro },
  page: PageParams = {},
): Paginated<AnnexIEntryView> {
  const { limit, offset } = resolvePageParams(page);
  const tokens = normalizeForSearch(input.q ?? "")
    .split(" ")
    .filter(Boolean);
  const matches = INDEX.filter(
    ({ entry, text }) =>
      (!input.quadro || entry.quadro === input.quadro) &&
      tokens.every((t) => text.includes(t)),
  ).map(({ entry }) => toView(entry));
  return { rows: matches.slice(offset, offset + limit), total: matches.length };
}

export function getAnnexIEntry(id: string): AnnexIEntryView | null {
  const entry = FILE.entries.find((e) => e.id === id);
  return entry ? toView(entry) : null;
}

export { ANNEX_I_QUADROS, type AnnexIQuadro };
