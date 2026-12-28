import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  deleteActionCycle,
  getActionCycle,
  updateActionCycle,
} from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cycleId: string }> };

export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getActionCycle(ctx, (await context.params).cycleId),
  );
}

// `startMonth` só muda em rascunho; `note` sempre (exceto ciclo encerrado).
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    updateActionCycle(ctx, (await context.params).cycleId, await readJsonBody(req)),
  );
}

// Só ciclo em rascunho é excluído (com as ações); fora dele → 422.
export function DELETE(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      await deleteActionCycle(ctx, (await context.params).cycleId);
      return null;
    },
    { status: 204 },
  );
}
