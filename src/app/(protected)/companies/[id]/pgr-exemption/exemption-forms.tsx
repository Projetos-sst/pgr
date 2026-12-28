"use client";

import { PGR_EXEMPTION_SIZES } from "@/shared/domains/pgr/pgr-exemption";
import {
  declarePgrExemptionAction,
  revokePgrExemptionAction,
} from "@/shared/server/actions/pgr/pgr-exemption";

import {
  DeclareExemptionFormBase,
  RevokeExemptionFormBase,
} from "../../_components/exemption-forms";

export function DeclarePgrExemptionForm({ companyId }: { companyId: string }) {
  return (
    <DeclareExemptionFormBase
      companyId={companyId}
      title="Declarar a dispensa do PGR (ato do empregador)"
      sizes={PGR_EXEMPTION_SIZES}
      declare={declarePgrExemptionAction}
    />
  );
}

export function RevokePgrExemptionForm({ companyId }: { companyId: string }) {
  return (
    <RevokeExemptionFormBase
      companyId={companyId}
      title="Revogar a declaração de dispensa do PGR"
      revoke={revokePgrExemptionAction}
    />
  );
}
