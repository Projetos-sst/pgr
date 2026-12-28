import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { listPcmsoExemptionEvents } from "@/shared/db/repositories/pcmso-exemption";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

// Histórico só de inclusão (declarações e revogações), do mais recente ao mais antigo.
export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async (ctx) => {
    const id = requiredUuid("Empresa inválida.").parse((await params).id);
    return (await listPcmsoExemptionEvents(ctx, id)).reverse();
  });
}
