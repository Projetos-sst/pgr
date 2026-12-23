import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  CREATE_RECORD,
  createInArea,
  noWriteAccessHint,
} from "@/shared/domains/platform/capabilities";
import { loadEffectiveCapabilities } from "@/shared/server/platform/capabilities";
import { getVehicularHeaderOptionsAction } from "@/shared/server/actions/inspections/vehicular-inspections";

import { ListErrorState } from "../../_ui/list-error-state";
import { EmptyState, EmptyStateLink, PageHeader } from "../../_ui/list";
import { HeaderForm } from "../_components/header-form";
import { VehicleIcon } from "../_components/vehicle-icon";

export const dynamic = "force-dynamic";

// Veículo é cadastro do escritório; plano de inspeção é da Segurança do Trabalho (§10).
const CREATE_PLAN = createInArea("safety");

export default async function NovaInspecaoVeicularPage() {
  const ctx = await requireOfficeStaffPage();
  // Uma leitura de escopo, no máximo, para os dois CTAs.
  const caps = await loadEffectiveCapabilities(ctx, [CREATE_RECORD, CREATE_PLAN]);
  const canCreateVehicle = caps.can(CREATE_RECORD);
  const canCreatePlan = caps.can(CREATE_PLAN);
  const optionsResult = await getVehicularHeaderOptionsAction();

  return (
    <div className="animate-fade-slide-up mx-auto flex w-full max-w-[1320px] flex-col gap-[22px] px-5 py-8 sm:px-[30px]">
      <PageHeader
        title="Nova Inspeção Veicular"
        description="Passo 1 de 2 — cabeçalho (veículo, plano e dados da rota)."
        icon={<VehicleIcon />}
        backHref="/vehicular-inspections"
        backLabel="Voltar para inspeções veiculares"
      />
      {!optionsResult.ok ? (
        // Erro ≠ vazio: sem isto a falha pedia para cadastrar um veículo.
        <ListErrorState
          title="Não foi possível carregar os veículos e planos"
          description="A leitura falhou; isso não quer dizer que não haja veículos ou planos cadastrados."
          code={optionsResult.error.code}
          retryHref="/vehicular-inspections/new"
        />
      ) : optionsResult.data.vehicles.length === 0 ? (
        // G-25: o motivo já estava explicado; agora com o caminho.
        <EmptyState
          title="Nenhum veículo cadastrado"
          message={
            canCreateVehicle
              ? "Cadastre ao menos um veículo antes de inspecionar."
              : `É preciso ao menos um veículo. ${noWriteAccessHint(CREATE_RECORD)}`
          }
          action={
            canCreateVehicle ? (
              <EmptyStateLink href="/vehicles/new">Cadastrar veículo</EmptyStateLink>
            ) : undefined
          }
        />
      ) : optionsResult.data.plans.length === 0 ? (
        <EmptyState
          title="Nenhum plano de inspeção veicular"
          message={
            canCreatePlan
              ? "Cadastre um plano de inspeção do tipo veicular antes de inspecionar."
              : `É preciso um plano de inspeção do tipo veicular. ${noWriteAccessHint(CREATE_PLAN)}`
          }
          action={
            canCreatePlan ? (
              <EmptyStateLink href="/inspection-plans/new">
                Cadastrar plano
              </EmptyStateLink>
            ) : undefined
          }
        />
      ) : (
        <HeaderForm
          vehicles={optionsResult.data.vehicles}
          plans={optionsResult.data.plans}
        />
      )}
    </div>
  );
}
