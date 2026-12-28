import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { pageParamsFrom, restHandler } from "@/shared/api/rest";
import * as repo from "@/shared/db/repositories/esocial-events";
import { generateGenericEvent } from "@/shared/server/esocial/esocial-events-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  return restHandler(req, ({ tenantId }) => {
    const sp = req.nextUrl.searchParams;
    return repo.listEvents(tenantId, {
      ...pageParamsFrom(req),
      status: (sp.get("status") ?? undefined) as never,
      eventType: (sp.get("eventType") ?? undefined) as never,
      dateFrom: sp.get("dateFrom") ?? undefined,
      dateTo: sp.get("dateTo") ?? undefined,
    });
  });
}

// POST { type, input, referenceId? } — gera e persiste um evento (status pending). S-2220 → 422:
// só nasce do ASO assinado (NOB-110, auditoria C-08).
export function POST(req: NextRequest) {
  return restHandler(
    req,
    async (ctx) => {
      const body = ((await readJsonBody(req)) ?? {}) as {
        type?: unknown;
        input?: unknown;
        referenceId?: string;
      };
      return generateGenericEvent(ctx, body.type, body.input, body.referenceId ?? null);
    },
    { status: 201 },
  );
}
