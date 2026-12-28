import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  IMMUNIZATION_GUIDANCE,
  IMMUNIZATION_PRIVACY_NOTICE,
} from "@/shared/domains/medicine/immunization";
import {
  immunizationPendenciesAction,
  listImmunizationRequirementsAction,
} from "@/shared/server/actions/medicine/immunization";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader } from "../../../_ui/list";
import { SectionLoadError } from "../../../_ui/section-load-error";
import { StatusBadge } from "../../../_ui/status-badge";
import {
  RequirementCreateForm,
  RequirementEditForm,
} from "./_components/requirement-forms";

export const dynamic = "force-dynamic";

const months = (n: number) => (n === 1 ? "1 mês" : `${n} meses`);

/**
 * Imunização ocupacional da empresa (NOB-110, F6c2, lacuna 8; NR-7 7.3.2 l). Requisitos por GES
 * do coordenador do PCMSO em vigor (criar, alterar e retirar aparecem só para ele) e a situação
 * por GES, só em contagens: nenhum nome de trabalhador nesta tela.
 */
export default async function CompanyImmunizationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const [result, pendencies] = await Promise.all([
    listImmunizationRequirementsAction(id),
    immunizationPendenciesAction(id),
  ]);
  const base = `/companies/${id}/immunization`;
  const active = result.ok ? result.data.items.filter((r) => r.status === "active") : [];
  const retired = result.ok
    ? result.data.items.filter((r) => r.status === "retired")
    : [];

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={`Imunização ocupacional — ${company.data.razaoSocial}`}
        backHref={`/companies/${id}/pcmso`}
        description={IMMUNIZATION_GUIDANCE}
      />
      <p role="note" className="text-text-subtle text-xs">
        {IMMUNIZATION_PRIVACY_NOTICE}
      </p>

      <section className="glass-card flex flex-col gap-4 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Requisitos por GES</h2>
        {!result.ok ? (
          result.error.code === "FORBIDDEN" ? (
            <p role="alert">{result.error.message}</p>
          ) : (
            <SectionLoadError what="os requisitos de imunização" retryHref={base} />
          )
        ) : (
          <>
            {result.data.canManage ? (
              <RequirementCreateForm companyId={id} gesOptions={result.data.gesOptions} />
            ) : (
              <p className="text-text-subtle">
                Só o médico coordenador do PCMSO em vigor da empresa cria, altera e retira
                requisitos.
              </p>
            )}
            {active.length === 0 ? (
              <p className="text-text-subtle">
                Nenhum requisito de imunização ativo. Sem requisito, nenhuma vacina é
                cobrada de ninguém.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {active.map((r) => (
                  <li
                    key={r.id}
                    className="rounded-field flex flex-col gap-1 border border-white/60 bg-white/40 p-3"
                  >
                    <span className="text-text font-semibold">
                      {r.vaccineName} · GES {r.gesName ?? "—"}
                    </span>
                    <span className="text-text-muted">
                      Esquema: {r.requiredDoses} dose(s)
                      {r.boosterMonths
                        ? ` · reforço a cada ${months(r.boosterMonths)}`
                        : ""}
                      {r.linkedRiskDescription
                        ? ` · risco: ${r.linkedRiskDescription}`
                        : ""}
                    </span>
                    <span className="text-text-subtle">
                      Referência: {r.basisReference}
                    </span>
                    <span className="text-text-subtle text-xs">
                      Definido por {r.authorName ?? "—"}
                    </span>
                    {result.data.canManage ? (
                      <RequirementEditForm requirement={r} />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {retired.length ? (
              <details>
                <summary className="text-text-muted cursor-pointer">
                  Requisitos retirados ({retired.length})
                </summary>
                <ul className="mt-2 flex flex-col gap-1">
                  {retired.map((r) => (
                    <li key={r.id} className="text-text-subtle">
                      {r.vaccineName} · GES {r.gesName ?? "—"} · {r.statusLabel}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )}
      </section>

      <section className="glass-card flex flex-col gap-4 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">
          Situação por GES (sem nomes)
        </h2>
        {!pendencies.ok ? (
          pendencies.error.code === "FORBIDDEN" ? (
            <p role="alert">{pendencies.error.message}</p>
          ) : (
            <SectionLoadError what="a situação da imunização" retryHref={base} />
          )
        ) : pendencies.data.items.length === 0 ? (
          <p className="text-text-subtle">
            Nenhum GES com requisito de imunização ativo.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="text-text-muted border-b border-white/50 text-left text-xs uppercase">
                <tr>
                  <th className="px-2 py-1 font-semibold">GES</th>
                  <th className="px-2 py-1 font-semibold">Trabalhadores</th>
                  <th className="px-2 py-1 font-semibold">Em dia</th>
                  <th className="px-2 py-1 font-semibold">Pendentes</th>
                  <th className="px-2 py-1 font-semibold">Atrasadas</th>
                  <th className="px-2 py-1 font-semibold">Não aplicadas</th>
                </tr>
              </thead>
              <tbody>
                {pendencies.data.items.map((g) => (
                  <tr key={g.gesId} className="border-t border-white/50">
                    <td className="px-2 py-1">{g.gesName ?? "—"}</td>
                    <td className="px-2 py-1">{g.workers}</td>
                    <td className="px-2 py-1">{g.upToDate}</td>
                    <td className="px-2 py-1">
                      {g.pending ? (
                        <StatusBadge tone="amber" label={String(g.pending)} />
                      ) : (
                        0
                      )}
                    </td>
                    <td className="px-2 py-1">
                      {g.overdue ? (
                        <StatusBadge tone="red" label={String(g.overdue)} />
                      ) : (
                        0
                      )}
                    </td>
                    <td className="px-2 py-1">{g.notAdministered}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-text-subtle mt-2 text-xs">
              Cada par trabalhador × requisito conta uma vez. Sem registro conta como
              pendente: falta de dado nunca vira “em dia”.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
