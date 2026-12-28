import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  createActionCycle,
  listActionCycles,
} from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Ciclos do cronograma anual de ações do PCMSO da empresa (NOB-110, F5a).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listActionCycles(ctx, (await context.params).id),
  );
}

// Novo ciclo: `startMonth` AAAA-MM (qualquer mês) e `note` opcional.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      createActionCycle(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
