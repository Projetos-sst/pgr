import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  createCheckin,
  listCheckins,
} from "@/shared/server/medicine/fatigue-program-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Check-ins individuais (NOB-142, dado de saúde): só a equipe de saúde (examinador do trabalhador
// na empresa ou coordenador, conta vinculada e verificada); owner, colaborador e cliente → 403.
// Filtro `?employeeId=`.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listCheckins(ctx, (await context.params).id, {
      employeeId: req.nextUrl.searchParams.get("employeeId") ?? undefined,
    }),
  );
}

// Novo check-in ({ employeeId*, checkinDate*, channel? (só health_team; worker_portal → 422,
// NOB-122/123), supersedesId?, answers*: [{ questionId*, value }] }). Só inclusão.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => createCheckin(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
