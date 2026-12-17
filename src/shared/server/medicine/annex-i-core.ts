import "server-only";

import {
  ANNEX_I_SOURCE,
  annexISearchSchema,
  getAnnexIEntry,
  searchAnnexI,
} from "@/shared/domains/medicine/nr7-annex-i";
import { NotFoundError } from "@/shared/errors/not-found-error";
import type { PageParams } from "@/shared/pagination";

/**
 * Anexo I da NR-7, Quadros 1 e 2 (NOB-110, F6c2, lacuna 7): referência da norma, só leitura,
 * atrás de `requireOfficeStaff` como os demais catálogos. Cada resposta leva a fonte (URL e
 * SHA-256 do PDF oficial) e a situação da importação; linha não conferida não é selecionável.
 */
export function searchAnnexICatalog(input: unknown, page: PageParams = {}) {
  const { q, quadro } = annexISearchSchema.parse(input ?? {});
  return { ...searchAnnexI({ q, quadro }, page), source: ANNEX_I_SOURCE };
}

export function getAnnexICatalogEntry(id: string) {
  const entry = getAnnexIEntry(id.trim());
  if (!entry) throw new NotFoundError();
  return { ...entry, source: ANNEX_I_SOURCE };
}
