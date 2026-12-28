import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  getEmployeeImmunization,
  recordEmployeeImmunization,
} from "@/shared/server/medicine/immunization-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Imunização do trabalhador (NOB-110, F6c2; NR-7 7.3.2 l). GET: situação derivada por requisito
// ativo do GES e os registros (equipe com Medicina e área de saúde na empresa). POST (201): dose
// { vaccineName, doseLabel, administeredOn, evidenceType } ou not_administered { vaccineName,
// reason: declined | medical_reason }, só a categoria. Só inclusão: sem PUT nem DELETE.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getEmployeeImmunization(ctx, (await context.params).id),
  );
}

export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      recordEmployeeImmunization(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
