import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getEquipmentHeaderOptionsAction } from "@/shared/server/actions/inspections/equipment-inspections";

import { ListErrorState } from "../../_ui/list-error-state";
import { EmptyState, EmptyStateLink, PageHeader } from "../../_ui/list";
import { HeaderForm } from "../_components/header-form";

export const dynamic = "force-dynamic";

export default async function NovaInspecaoEquipamentoPage() {
  await requireOfficeStaffPage();
  const optionsResult = await getEquipmentHeaderOptionsAction();

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        backHref="/equipment-inspections"
        title="Nova inspeção de equipamento"
        description="Passo 1 de 2 — cabeçalho (equipamento e plano)."
      />
      {!optionsResult.ok ? (
        // Erro ≠ vazio: sem isto a falha pedia para cadastrar um equipamento.
        <ListErrorState
          title="Não foi possível carregar os equipamentos e planos"
          description="A leitura falhou; isso não quer dizer que não haja equipamentos ou planos cadastrados."
          code={optionsResult.error.code}
          retryHref="/equipment-inspections/new"
        />
      ) : optionsResult.data.equipment.length === 0 ? (
        // G-24: o equipamento é um item do Catálogo de EPI com o tipo Máquina.
        <EmptyState
          title="Nenhum equipamento cadastrado"
          message="Os equipamentos ficam no Catálogo de EPI, com o tipo Máquina. Cadastre um antes de inspecionar."
          action={
            <EmptyStateLink href="/epi-catalog/new?type=machine">
              Cadastrar equipamento
            </EmptyStateLink>
          }
        />
      ) : optionsResult.data.plans.length === 0 ? (
        <EmptyState
          title="Nenhum plano de inspeção de equipamento"
          message="Cadastre um plano de inspeção do tipo equipamento antes de inspecionar."
          action={
            <EmptyStateLink href="/inspection-plans/new">Cadastrar plano</EmptyStateLink>
          }
        />
      ) : (
        <HeaderForm
          equipment={optionsResult.data.equipment}
          plans={optionsResult.data.plans}
        />
      )}
      <Link
        href="/equipment-inspections"
        className="text-text-subtle text-sm hover:underline"
      >
        ← Voltar
      </Link>
    </div>
  );
}
