import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { getProgram, saveProgram } from "@/shared/server/medicine/fatigue-program-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Programa de fadiga da empresa (NOB-142): `{ program | null, ges }`. Escritório lê.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => getProgram(ctx, (await context.params).id));
}

// Cria ou altera o programa ({ enabled?, objective*, scope*, targetGesIds?, periodStart*,
// periodEnd?, minGroupSize? (≥ 3, padrão 5) }). Só o coordenador em vigor, verificado; demais → 403.
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    saveProgram(ctx, (await context.params).id, await readJsonBody(req)),
  );
}
