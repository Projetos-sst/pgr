import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { createDraft, listVersions } from "@/shared/server/medicine/fatigue-program-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Versões do questionário de fadiga (NOB-142), da mais recente, com as perguntas. Escritório lê.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => listVersions(ctx, (await context.params).id));
}

// Novo rascunho ({ questions*: [{ kind*, text*, sourceNote? }] }); um rascunho por programa.
// Só o coordenador. Nenhuma pergunta vem pronta do sistema.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => createDraft(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
