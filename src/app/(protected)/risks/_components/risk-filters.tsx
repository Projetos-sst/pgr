"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";
import type { CompanyOption } from "@/shared/domains/pgr/companies";

import { Combobox } from "../../_ui/combobox";
import { SelectField } from "../../_ui/form";

/**
 * Filtro dependente Empresa → Obra/Contrato → GES: navega por query params. Obra e GES
 * buscam no servidor (F8 · P11), sem o teto de 100; o contexto (empresa, obra) só
 * restringe, e o filtro vindo da URL mostra o rótulo resolvido por id.
 */
export function RiskFilters({
  companies,
  companyId,
  workUnitId,
  gesId,
}: {
  companies: CompanyOption[];
  companyId?: string;
  workUnitId?: string;
  gesId?: string;
}) {
  const router = useRouter();
  const [company, setCompany] = useState(companyId ?? "");
  const [workUnit, setWorkUnit] = useState(workUnitId ?? "");
  const [ges, setGes] = useState(gesId ?? "");

  function navigate(nextCompany: string, nextWorkUnit: string, nextGes: string) {
    const usp = new URLSearchParams();
    if (nextCompany) usp.set("companyId", nextCompany);
    if (nextWorkUnit) usp.set("workUnitId", nextWorkUnit);
    if (nextGes) usp.set("gesId", nextGes);
    const qs = usp.toString();
    router.push(qs ? `/risks?${qs}` : "/risks");
  }

  function onCompany(value: string) {
    setCompany(value);
    setWorkUnit("");
    setGes("");
    navigate(value, "", "");
  }

  function onWorkUnit(value: string) {
    setWorkUnit(value);
    setGes("");
    navigate(company, value, "");
  }

  function onGes(value: string) {
    setGes(value);
    navigate(company, workUnit, value);
  }

  return (
    <div className="grid gap-4 sm:max-w-3xl sm:grid-cols-3">
      <SelectField
        label="Empresa"
        name="companyId"
        value={company}
        onChange={onCompany}
        options={companies.map((c) => ({ value: c.id, label: c.razaoSocial }))}
        emptyLabel="Todas as empresas"
      />
      <Combobox
        label="Obra/Contrato"
        name="workUnitId"
        value={workUnit}
        onChange={onWorkUnit}
        search={(query) => searchWorkUnitOptionsAction({ ...query, companyId: company })}
        contextKey={company}
        disabled={!company}
        disabledReason="Escolha a empresa para filtrar por obra."
        placeholder="Todas as obras"
        emptyMessage="Empresa sem obras."
      />
      <Combobox
        label="GES"
        name="gesId"
        value={ges}
        onChange={onGes}
        search={(query) =>
          searchGesOptionsAction({ ...query, companyId: company, workUnitId: workUnit })
        }
        contextKey={`${company}:${workUnit}`}
        disabled={!workUnit}
        disabledReason="Escolha a obra para filtrar por GES."
        placeholder="Todos os GES"
        emptyMessage="Obra sem GES."
      />
    </div>
  );
}
