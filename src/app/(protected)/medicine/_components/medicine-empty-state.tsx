import Link from "next/link";

import { listCompaniesAction } from "@/shared/server/actions/pgr/companies";

import { EmptyState } from "../../_ui/list";

/**
 * Atalho do owner para habilitar a Medicina (F8 · P5): com uma empresa só no escritório, vai
 * direto aos Serviços dela; com várias (ou nenhuma), à lista de Empresas. Lê só a primeira
 * página com 2 linhas (basta saber se há exatamente uma). Se a leitura falhar, o atalho continua
 * valendo: cai na lista de Empresas, sem afirmar nada sobre as empresas.
 */
async function ownerShortcut(): Promise<{
  href: string;
  label: string;
  message: string;
}> {
  const companies = await listCompaniesAction({ page: 1, pageSize: 2 });
  const only =
    companies.ok && companies.data.total === 1 ? companies.data.rows[0] : undefined;
  if (only)
    return {
      href: `/companies/${encodeURIComponent(only.id)}/services`,
      label: "Abrir os Serviços da empresa",
      message: `Habilite a Medicina do Trabalho nos Serviços de ${only.razaoSocial} para acompanhar os exames dos funcionários.`,
    };
  return {
    href: "/companies",
    label: "Ir para Empresas",
    message:
      "Habilite a Medicina em Empresas → Serviços para acompanhar os exames dos funcionários.",
  };
}

/**
 * Vazio "nenhuma empresa com Medicina habilitada" — texto por papel: só o owner
 * habilita serviços (`changeCompanyModule`), então só ele recebe o atalho; o
 * collaborator é orientado a pedir ao administrador (e nada é lido para ele).
 */
export async function MedicineEmptyState({
  role,
  isFlat,
}: {
  role: string;
  isFlat?: boolean;
}) {
  const shortcut = role === "owner" ? await ownerShortcut() : null;
  return (
    <EmptyState
      isFlat={isFlat}
      title="Nenhuma empresa com Medicina do Trabalho habilitada"
      message={
        shortcut
          ? shortcut.message
          : "Peça ao administrador do escritório para habilitar a Medicina do Trabalho em uma empresa."
      }
      action={
        shortcut ? (
          <Link
            href={shortcut.href}
            className="btn-primary inline-flex h-11 items-center rounded-xl px-[18px] text-[13px] font-bold transition-colors"
          >
            {shortcut.label}
          </Link>
        ) : undefined
      }
    />
  );
}
