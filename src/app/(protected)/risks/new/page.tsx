import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { pgrCompanyAvailability } from "@/shared/domains/pgr/company-availability";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import { getGesAction } from "@/shared/server/actions/pgr/ges";
import type { Risk } from "@/shared/domains/pgr/risk";

import { PageHeader } from "../../_ui/list";
import { CompanyAvailabilityNotice } from "../../_components/company-availability-notice";
import { OnboardingTip } from "../../_components/onboarding-tip";
import { RiskForm, type RiskFormInitial } from "../_components/risk-form";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ companyId?: string; from?: string; onboarding?: string }>;

/**
 * Reutilização por prefill: com `?from=<id>`, lê o risco de origem (mesmo tenant) e o
 * GES para preencher a cascata Empresa→Obra→GES; a criação gera um novo `id`.
 */
async function buildPrefill(fromId: string): Promise<RiskFormInitial | undefined> {
  const source = await getRiskAction(fromId);
  if (!source.ok) return undefined;
  const risk: Risk = source.data;
  const ges = await getGesAction(risk.gesId);
  return {
    companyId: ges.ok ? ges.data.ges.companyId : undefined,
    workUnitId: ges.ok ? ges.data.ges.workUnitId : undefined,
    gesId: risk.gesId,
    agentType: risk.agentType,
    hazard: risk.hazard,
    description: risk.description,
    sources: risk.sources,
    propagation: risk.propagation,
    exposureTime: risk.exposureTime,
    possibleInjuries: risk.possibleInjuries,
    noxiousAgentCode: risk.noxiousAgentCode,
    measurementUnit: risk.measurementUnit,
    concentrationIntensity: risk.concentrationIntensity,
  };
}

export default async function NewRiskPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const ctx = await requireOfficeStaffPage();
  const sp = await searchParams;
  // Mesmo tenant e mesma sessão: as habilitadas para PGR (seletor) e todas as do escritório
  // (para explicar as que não aparecem — G-07/U-02).
  const [companyOptions, allCompanies, prefill] = await Promise.all([
    listCompanyOptionsAction("pgr"),
    listCompanyOptionsAction(),
    sp.from ? buildPrefill(sp.from) : Promise.resolve(undefined),
  ]);
  const companies = companyOptions.ok ? companyOptions.data : [];
  // `?companyId=` (da Trilha de Sucesso) só pré-seleciona empresa habilitada que a sessão já
  // enxerga; a reutilização (`?from=`) tem precedência.
  const initial =
    prefill ??
    (companies.some((c) => c.id === sp.companyId)
      ? { companyId: sp.companyId }
      : undefined);
  const availability = pgrCompanyAvailability(
    allCompanies.ok ? allCompanies.data : null,
    companyOptions.ok ? companyOptions.data : null,
  );

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref="/risks"
        title="Novo risco"
        description={
          prefill
            ? "Reutilizando um risco existente — ajuste o GES de destino e os campos conforme necessário."
            : "Cadastro de risco de um Grupo de Exposição Similar (NR-01/GRO / eSocial S-2240)."
        }
      />
      <OnboardingTip stepKey="risks" show={sp.onboarding === "1"} />
      <CompanyAvailabilityNotice
        availability={availability}
        canManageServices={ctx.role === "owner"}
        purpose="risk"
      />
      <RiskForm
        companies={companies}
        initial={initial}
        onboarding={sp.onboarding === "1"}
      />
    </div>
  );
}
