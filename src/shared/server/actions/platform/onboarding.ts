"use server";

import type { OnboardingProgress } from "@/shared/domains/platform/onboarding";
import { officeAction } from "@/shared/server/office-action";
import { getOnboardingProgress } from "@/shared/server/platform/onboarding-core";
import type { ActionResult } from "@/shared/server/result";

export async function getOnboardingProgressAction(): Promise<
  ActionResult<OnboardingProgress>
> {
  return officeAction("platform.onboarding.progress", getOnboardingProgress);
}
