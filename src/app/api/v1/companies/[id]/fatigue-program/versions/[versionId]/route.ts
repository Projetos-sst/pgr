import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  deleteDraft,
  getVersion,
  replaceDraft,
} from "@/shared/server/medicine/fatigue-program-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; versionId: string }> };

export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, versionId } = await context.params;
    return getVersion(ctx, id, versionId);
  });
}

// Substitui as perguntas do rascunho; versão publicada é imutável (422).
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, versionId } = await context.params;
    return replaceDraft(ctx, id, versionId, await readJsonBody(req));
  });
}

// Descarta o rascunho (204); versão publicada nunca sai (422).
export function DELETE(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, versionId } = await context.params;
      await deleteDraft(ctx, id, versionId);
    },
    { status: 204 },
  );
}
