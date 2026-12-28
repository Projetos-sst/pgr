import type { NextRequest } from "next/server";

import { pageParamsFrom, restHandler } from "@/shared/api/rest";
import { searchAnnexICatalog } from "@/shared/server/medicine/annex-i-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Anexo I da NR-7, Quadros 1 e 2 (NOB-110, F6c2): referência da norma, só leitura, sem
// POST/PUT/DELETE. Filtros `quadro` (1|2) e `q`; paginação `page`/`pageSize`. Linha
// `unverified` vem com `selectable: false`; valores só como texto (nunca comparados).
export function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  return restHandler(req, async () =>
    searchAnnexICatalog(
      {
        q: q.get("q") ?? "",
        ...(q.get("quadro") ? { quadro: q.get("quadro") } : {}),
      },
      pageParamsFrom(req),
    ),
  );
}
