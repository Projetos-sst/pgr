import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { recordCatNoticeEvent } from "@/shared/server/medicine/cat-notice-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Desfecho da indicação de CAT (NOB-110, F6b), um por indicação, só inclusão:
// cat_registered { accidentId } (acidente da mesma empresa e trabalhador) e not_issued { note }
// pela equipe do escritório; cancelled só pelo médico autor. 201 com a situação derivada.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      recordCatNoticeEvent(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
