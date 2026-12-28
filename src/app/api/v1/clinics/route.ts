import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { pageParamsFrom, restHandler } from "@/shared/api/rest";
import * as repo from "@/shared/db/repositories/clinics";
import {
  CLINIC_STATUSES,
  clinicInputSchema,
  type ClinicStatus,
} from "@/shared/domains/medicine/clinics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function statusFrom(req: NextRequest): ClinicStatus | undefined {
  const value = req.nextUrl.searchParams.get("status");
  return (CLINIC_STATUSES as readonly string[]).includes(value ?? "")
    ? (value as ClinicStatus)
    : undefined;
}

export function GET(req: NextRequest) {
  return restHandler(req, ({ tenantId }) =>
    repo.listClinics(tenantId, {
      ...pageParamsFrom(req),
      search: req.nextUrl.searchParams.get("search") ?? undefined,
      status: statusFrom(req),
    }),
  );
}

export function POST(req: NextRequest) {
  return restHandler(
    req,
    async ({ tenantId }) => {
      const input = clinicInputSchema.parse(await readJsonBody(req));
      return repo.createClinic(tenantId, input);
    },
    { status: 201 },
  );
}
