import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  ACTION_SCHEDULE_NO_CLINICAL_DATA_NOTICE,
  CYCLE_STATUS_LABELS,
  CYCLE_STATUS_TONES,
  dateLabel,
  monthLabelLong,
  monthOf,
} from "@/shared/domains/medicine/action-schedule";
import { listActionCyclesAction } from "@/shared/server/actions/medicine/pcmso-action-schedule";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader } from "../../../_ui/list";
import { SectionLoadError } from "../../../_ui/section-load-error";
import { StatusBadge } from "../../../_ui/status-badge";
import { CycleCreateForm } from "./_components/cycle-create-form";

export const dynamic = "force-dynamic";

/**
 * Cronograma anual de ações de saúde do PCMSO (NOB-110, F5a): ciclos de 12 meses com qualquer mês
 * inicial. Cada ciclo tem a programação (5W1H) aprovada e o realizado mês a mês. Só equipe do
 * escritório; nada clínico.
 */
export default async function ActionScheduleCyclesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const result = await listActionCyclesAction(id);
  const base = `/companies/${id}/pcmso-action-schedule`;
  const today = todayInSaoPaulo();

  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-6">
      <PageHeader
        title={`Cronograma anual de ações — ${company.data.razaoSocial}`}
        backHref={`/companies/${id}/pcmso`}
        description="Programado × realizado das ações de saúde do PCMSO: exames, campanhas, revisão do PCMSO, relatório analítico e ações educativas, com reprogramações registradas e indicadores com denominador."
      />
      <p role="note" className="text-text-subtle text-xs">
        {ACTION_SCHEDULE_NO_CLINICAL_DATA_NOTICE}
      </p>

      <section
        aria-labelledby="cycles-title"
        className="glass-card flex flex-col gap-4 rounded-xl p-5 text-sm"
      >
        <h2 id="cycles-title" className="text-text text-base font-semibold">
          Ciclos
        </h2>
        {!result.ok ? (
          <SectionLoadError what="os ciclos do cronograma anual" retryHref={base} />
        ) : result.data.cycles.length === 0 ? (
          <p className="text-text-subtle">
            Nenhum ciclo cadastrado. Crie o primeiro abaixo: o ciclo pode começar em
            qualquer mês (por exemplo, o mês de vigência do PCMSO).
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {result.data.cycles.map((c) => (
              <li
                key={c.id}
                className="rounded-field flex flex-col gap-1 border border-white/60 bg-white/40 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-0.5">
                  <Link
                    href={`${base}/${c.id}`}
                    className="text-text font-semibold underline"
                  >
                    {monthLabelLong(monthOf(c.startMonth))} a{" "}
                    {monthLabelLong(monthOf(c.endMonth))}
                  </Link>
                  <span className="text-text-muted text-xs">
                    {c.baselinedAt
                      ? `Programação aprovada em ${dateLabel(c.baselinedAt.toISOString().slice(0, 10))}`
                      : "Programação ainda não aprovada"}
                    {c.closedAt
                      ? ` · encerrado em ${dateLabel(c.closedAt.toISOString().slice(0, 10))}`
                      : ""}
                  </span>
                </div>
                <StatusBadge
                  tone={CYCLE_STATUS_TONES[c.status]}
                  label={CYCLE_STATUS_LABELS[c.status]}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {result.ok ? (
        <section
          aria-labelledby="new-cycle-title"
          className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm"
        >
          <h2 id="new-cycle-title" className="text-text text-base font-semibold">
            Novo ciclo
          </h2>
          <CycleCreateForm companyId={id} defaultMonth={monthOf(today)} />
        </section>
      ) : null}
    </div>
  );
}
