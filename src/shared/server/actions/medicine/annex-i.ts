"use server";

import type { PageParams } from "@/shared/pagination";
import {
  getAnnexICatalogEntry,
  searchAnnexICatalog,
} from "@/shared/server/medicine/annex-i-core";
import { officeAction } from "@/shared/server/office-action";

/** Anexo I da NR-7 (Quadros 1 e 2): consulta, sem cadastro nem edição (NOB-110, F6c2). */
export async function searchAnnexIAction(
  query: string,
  quadro?: string,
  page: PageParams = {},
) {
  return officeAction("medicine.annex_i.search", async () =>
    searchAnnexICatalog({ q: query, ...(quadro ? { quadro } : {}) }, page),
  );
}

export async function getAnnexIEntryAction(id: string) {
  return officeAction("medicine.annex_i.get", async () => getAnnexICatalogEntry(id));
}
