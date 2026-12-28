import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { copyGes, getGesCopyPreview } from "@/shared/db/repositories/ges-copy";
import {
  gesCopyInputSchema,
  gesCopyPreviewQuerySchema,
} from "@/shared/domains/pgr/ges-copy";
import { assertPgrEditable } from "@/shared/server/pgr/pgr-lock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId }) => {
    const { id } = await params;
    const query = gesCopyPreviewQuerySchema.parse({
      companyId: req.nextUrl.searchParams.get("companyId") ?? undefined,
    });
    return getGesCopyPreview(tenantId, id, query.companyId);
  });
}

export function POST(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async ({ tenantId }) => {
      const { id } = await params;
      const values = gesCopyInputSchema.parse(await readJsonBody(req));
      if (values.pgrId) await assertPgrEditable(tenantId, values.pgrId);
      return copyGes(tenantId, id, values);
    },
    { status: 201 },
  );
}
