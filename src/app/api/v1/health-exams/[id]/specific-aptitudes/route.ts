import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  getSpecificAptitudes,
  putSpecificAptitudes,
} from "@/shared/server/medicine/specific-aptitudes-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Aptidões para atividades específicas (NR-7 7.5.19.2) + atividades críticas exigidas pelo plano.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getSpecificAptitudes(ctx, (await context.params).id),
  );
}

// Só o médico examinador do exame: { aptitudes: [{ activityCode, result, notes? }] } (conjunto
// completo; o que não vier é retirado).
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    putSpecificAptitudes(ctx, (await context.params).id, await readJsonBody(req)),
  );
}
