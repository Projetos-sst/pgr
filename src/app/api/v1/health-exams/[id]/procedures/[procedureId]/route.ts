import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { removeProcedure } from "@/shared/server/medicine/aso-core";
import { setProcedureResultStatusForViewer } from "@/shared/server/medicine/clinical-interpretation-views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; procedureId: string }> };

// Atualiza a situação do resultado e/ou a interpretação ({ resultStatus?: "available" | "pending",
// resultInterpretation?: "normal" | "altered" | null }) (NOB-110/NOB-163). Interpretação é dado
// clínico (nunca para o perfil cliente nem no ASO); resultado pendente não tem interpretação.
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, procedureId } = await context.params;
    return setProcedureResultStatusForViewer(
      ctx,
      id,
      procedureId,
      await readJsonBody(req),
    );
  });
}

export function DELETE(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, procedureId } = await context.params;
      await removeProcedure(ctx, id, procedureId);
    },
    { status: 204 },
  );
}
