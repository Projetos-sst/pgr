import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { PLAN_EXAM_TYPES } from "@/shared/domains/medicine/exam-plan";
import {
  filterNominalSchedule,
  isNominalScheduleSort,
  monthLabelOf,
  NOMINAL_SCHEDULE_COLUMNS,
  NOMINAL_SCHEDULE_SORT_LABELS,
  NOMINAL_SCHEDULE_SORTS,
  sortNominalSchedule,
} from "@/shared/domains/medicine/nominal-schedule";
import { EXAM_TYPE_LABELS } from "@/shared/domains/pgr/health-exams";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import { getNominalScheduleAction } from "@/shared/server/actions/medicine/pcmso-schedule";

import { PageHeader } from "../../../_ui/list";
import { fieldClass } from "../../../_ui/form";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  month?: string;
  ges?: string;
  type?: string;
  sort?: string;
  cycleId?: string;
}>;

const cell = "border border-white/60 px-2 py-1.5 align-top";

/**
 * Cronograma nominal VIVO do PCMSO (questionário do médico, P2): plano aprovado vigente ×
 * trabalhadores ativos de hoje, com filtros (mês, GES, tipo), ordenação e exportação CSV. A prévia do PCMSO
 * congela o cronograma da data em que foi gerada. Só nomes e exames previstos.
 */
export default async function PcmsoSchedulePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const sp = await searchParams;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const cycleId = sp.cycleId || undefined;
  const result = await getNominalScheduleAction(id, cycleId);
  if (!result.ok)
    return (
      <div className="flex flex-col gap-3 p-6">
        <p role="alert">{result.error.message}</p>
      </div>
    );
  const { plan, schedule } = result.data;
  const filters = {
    month: sp.month || undefined,
    ges: sp.ges || undefined,
    type: sp.type || undefined,
  };
  const sort = isNominalScheduleSort(sp.sort) ? sp.sort : "month";
  const rows = sortNominalSchedule(filterNominalSchedule(schedule.rows, filters), sort);
  const months = [
    ...new Set(schedule.rows.map((r) => r.dueMonth).filter(Boolean)),
  ].sort() as string[];
  const gesNames = [
    ...new Set(schedule.rows.map((r) => r.gesName).filter((g): g is string => !!g)),
  ].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const csv = new URLSearchParams({ format: "csv" });
  for (const [key, value] of Object.entries(filters)) if (value) csv.set(key, value);
  if (sort !== "month") csv.set("sort", sort);
  if (cycleId) csv.set("cycleId", cycleId);

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={`Cronograma nominal — ${company.data.razaoSocial}`}
        backHref={`/companies/${id}/pcmso`}
        description="Exames previstos por trabalhador ativo a partir do plano de exames aprovado. Só nomes e exames previstos: sem resultados, aptidão ou diagnóstico."
      />
      <p className="text-sm">
        {cycleId ? (
          <>
            Meses de um ciclo do cronograma anual cadastrado.{" "}
            <Link
              href={`/companies/${id}/pcmso-action-schedule/${cycleId}`}
              className="underline"
            >
              Voltar ao ciclo
            </Link>
            {" · "}
            <Link href={`/companies/${id}/pcmso-schedule`} className="underline">
              12 meses a partir de hoje
            </Link>
          </>
        ) : (
          <Link href={`/companies/${id}/pcmso-action-schedule`} className="underline">
            Cronograma anual de ações (programado × realizado)
          </Link>
        )}
      </p>
      {!plan ? (
        <section className="glass-card rounded-xl p-5 text-sm">
          <p className="text-amber-900">
            Sem plano de exames aprovado: o cronograma depende da aprovação do médico
            coordenador.{" "}
            <Link href={`/companies/${id}/exam-plan`} className="underline">
              Ir para o plano de exames
            </Link>
          </p>
        </section>
      ) : (
        <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
          <p className="text-text-subtle">
            Plano de exames versão {plan.version} · ciclo {schedule.cycle.start} a{" "}
            {schedule.cycle.end} · {schedule.summary.employees} trabalhador(es) ativo(s) ·{" "}
            {schedule.summary.planned} exame(s) com mês previsto ·{" "}
            {schedule.summary.overdue} atrasado(s) · {schedule.summary.toDefine} a definir
            · {schedule.summary.warnings} aviso(s) de cadastro.
          </p>
          {schedule.warnings.length ? (
            <ul className="list-disc pl-5 text-amber-900">
              {schedule.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
          <form method="get" className="flex flex-wrap items-end gap-3">
            {cycleId ? <input type="hidden" name="cycleId" value={cycleId} /> : null}
            <label className="flex flex-col gap-1">
              <span className="text-text font-semibold">Mês previsto</span>
              <select
                name="month"
                defaultValue={filters.month ?? ""}
                className={fieldClass}
              >
                <option value="">Todos</option>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLabelOf(`${m}-01`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-text font-semibold">GES</span>
              <select name="ges" defaultValue={filters.ges ?? ""} className={fieldClass}>
                <option value="">Todos</option>
                {gesNames.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-text font-semibold">Tipo de exame</span>
              <select
                name="type"
                defaultValue={filters.type ?? ""}
                className={fieldClass}
              >
                <option value="">Todos</option>
                {PLAN_EXAM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {EXAM_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-text font-semibold">Ordenar por</span>
              <select name="sort" defaultValue={sort} className={fieldClass}>
                {NOMINAL_SCHEDULE_SORTS.map((s) => (
                  <option key={s} value={s}>
                    {NOMINAL_SCHEDULE_SORT_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              className="bg-primary rounded-field px-4 py-2 font-semibold text-white"
            >
              Filtrar
            </button>
            <a
              href={`/api/v1/companies/${id}/pcmso-schedule?${csv.toString()}`}
              className="text-primary underline"
            >
              Exportar CSV
            </a>
          </form>
          {rows.length ? (
            <div className="overflow-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr>
                    {NOMINAL_SCHEDULE_COLUMNS.map((c) => (
                      <th key={c} className={`${cell} text-left`}>
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.key}
                      className={
                        r.kind === "warning" ? "bg-amber-50 text-amber-900" : undefined
                      }
                    >
                      <td className={cell}>{r.functionAndGes}</td>
                      <td className={cell}>{r.exam}</td>
                      <td className={cell}>{r.typeLabel}</td>
                      <td className={cell}>{r.periodicity}</td>
                      <td className={cell}>
                        {r.worker}
                        {r.matchedBy === "name" ? (
                          <span className="text-text-subtle block">
                            casado pelo nome do GES
                          </span>
                        ) : null}
                      </td>
                      <td
                        className={`${cell} ${r.status === "overdue" ? "font-semibold text-red-700" : ""}`}
                      >
                        {r.monthLabel}
                        {r.status === "overdue" ? " (atrasado)" : ""}
                        {r.status === "out_of_cycle" ? " (fora do ciclo)" : ""}
                      </td>
                      <td className={cell}>{r.clinic}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-text-subtle">Nenhuma linha para os filtros escolhidos.</p>
          )}
        </section>
      )}
    </div>
  );
}
