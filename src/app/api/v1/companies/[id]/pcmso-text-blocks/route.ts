import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  defineTextBlock,
  listTextBlocks,
} from "@/shared/server/medicine/pcmso-text-blocks-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Texto-base do PCMSO: blocos fixos e editáveis, com o texto efetivo e a proveniência.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => listTextBlocks(ctx, (await context.params).id));
}

// Nova versão de bloco editável ({ key, body } ou { key, revertToDefault: true }); só o
// coordenador em vigor, médico verificado.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      defineTextBlock(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
