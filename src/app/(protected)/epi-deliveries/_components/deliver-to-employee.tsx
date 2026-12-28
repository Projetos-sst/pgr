"use client";

import { useRouter } from "next/navigation";

import { searchEmployeeOptionsAction } from "@/shared/server/actions/pgr/employees";

import { Combobox } from "../../_ui/combobox";

/**
 * J5 (F8 · P11): "Entregar EPI a…" direto da lista de entregas. Escolher o funcionário
 * (busca no servidor por nome ou matrícula; nunca CPF) abre a ficha dele na seção de
 * entregas, onde ficam a entrega, a assinatura e a devolução.
 */
export function DeliverToEmployee() {
  const router = useRouter();
  return (
    <div className="glass-card flex max-w-md flex-col gap-1 p-4">
      <Combobox
        label="Entregar EPI a"
        name="employeeId"
        search={searchEmployeeOptionsAction}
        placeholder="Digite o nome ou a matrícula"
        emptyMessage="Nenhum funcionário cadastrado."
        onChange={(value) => {
          if (value) router.push(`/employees/${encodeURIComponent(value)}#entregas-epi`);
        }}
      />
    </div>
  );
}
