"use client";

import { COMPANY_SIZES } from "@/shared/domains/medicine/pcmso-exemption";
import {
  declarePcmsoExemptionAction,
  revokePcmsoExemptionAction,
} from "@/shared/server/actions/medicine/pcmso-exemption";

import {
  DeclareExemptionFormBase,
  RevokeExemptionFormBase,
} from "../../_components/exemption-forms";

export function DeclareExemptionForm({ companyId }: { companyId: string }) {
  return (
    <DeclareExemptionFormBase
      companyId={companyId}
      title="Declarar a dispensa do PCMSO (ato do empregador)"
      sizes={COMPANY_SIZES}
      declare={declarePcmsoExemptionAction}
    />
  );
}

export function RevokeExemptionForm({ companyId }: { companyId: string }) {
  return (
    <RevokeExemptionFormBase
      companyId={companyId}
      title="Revogar a declaração de dispensa"
      revoke={revokePcmsoExemptionAction}
    />
  );
}
