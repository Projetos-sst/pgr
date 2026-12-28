import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getOnboardingProgress } from "@/shared/server/platform/onboarding-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  return restHandler(req, getOnboardingProgress);
}
