import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { formatInstantDateTime, todayInSaoPaulo } from "@/shared/dates";
import {
  ACTION_SCHEDULE_NO_CLINICAL_DATA_NOTICE,
  basisText,
  CYCLE_STATUS_LABELS,
  CYCLE_STATUS_TONES,
  monthLabelLong,
  monthOf,
  PENDING_KIND_LABELS,
  PENDING_KINDS,
  SCHEDULE_EVENT_LABELS,
  SCHEDULE_LEGEND,
  SLOT_STATUS_TONES,
  type PendingKind,
} from "@/shared/domains/medicine/action-schedule";
import { baselineFactsBefore } from "@/shared/domains/medicine/action-schedule-realization";
import {
  actionCycleHistoryAction,
  getActionCycleAction,
  getActionScheduleViewAction,
  listActionSchedulePendingAction,
} from "@/shared/server/actions/medicine/pcmso-action-schedule";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader, PrimaryLink } from "../../../../_ui/list";
import { SectionLoadError } from "../../../../_ui/section-load-error";
import { StatusBadge } from "../../../../_ui/status-badge";
import { CycleControls } from "../_components/cycle-controls";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "plan", label: "Plano (5W1H)" },
  { key: "monthly", label: "Mês a mês" },
  { key: "pending", label: "Pendências" },
  { key: "indicators", label: "Indicadores" },
  { key: "history", label: "Histórico" },
] as const;
type Tab = (typeof TABS)[number]["key"];

/**
 * Ciclo do cronograma anual (NOB-110, F5a): plano 5W1H, grade mês a mês (programado × realizado,
 * Anexo IV), pendências, indicadores com denominador e histórico só inclusão. Comandos só os que
 * valem na situação do ciclo.
 */
export default async function ActionCyclePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; cycleId: string }>;
  searchParams: Promise<{ tab?: string; kind?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id, cycleId } = await params;
  const sp = await searchParams;
  const tab: Tab = (TABS.map((t) => t.key) as string[]).includes(sp.tab ?? "")
    ? (sp.tab as Tab)
    : "plan";
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const loaded = await getActionCycleAction(cycleId);
  if (!loaded.ok) {
    if (loaded.error.code === "NOT_FOUND") notFound();
    return (
      <div className="flex flex-col gap-3 px-4 py-8 sm:px-6">
        <p role="alert" className="text-danger text-sm font-semibold">
          {loaded.error.message}
        </p>
      </div>
    );
  }
  const { cycle, actions } = loaded.data;
  if (cycle.companyId !== id) notFound();
  const base = `/companies/${id}/pcmso-action-schedule/${cycleId}`;
  const title = `${monthLabelLong(monthOf(cycle.startMonth))} a ${monthLabelLong(monthOf(cycle.endMonth))}`;
  const today = todayInSaoPaulo();
  const basisPreview = basisText({
    factsBefore: baselineFactsBefore(today, cycle.startMonth),
    activeOn: today,
  });

  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-6">
      <PageHeader
        title={`Cronograma anual — ${title}`}
        backHref={`/companies/${id}/pcmso-action-schedule`}
        description={`${company.data.razaoSocial} · ${actions.length} ação(ões) no ciclo.`}
        action={
          cycle.status !== "closed" ? (
            <PrimaryLink href={`${base}/actions/new`}>Nova ação</PrimaryLink>
          ) : undefined
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge
          tone={CYCLE_STATUS_TONES[cycle.status]}
          label={CYCLE_STATUS_LABELS[cycle.status]}
        />
        {cycle.note ? (
          <span className="text-text-muted text-sm">{cycle.note}</span>
        ) : null}
        <Link
          href={`/companies/${id}/pcmso-schedule?cycleId=${cycleId}`}
          className="text-sm underline"
        >
          Cronograma nominal neste ciclo
        </Link>
        {/* PDF de acompanhamento (F5b): binário do REST, sem nomes de trabalhadores. */}
        <a
          href={`/api/v1/pcmso-action-cycles/${cycleId}/pdf`}
          className="text-sm underline"
        >
          Baixar PDF de acompanhamento
        </a>
      </div>
      <p role="note" className="text-text-subtle text-xs">
        {ACTION_SCHEDULE_NO_CLINICAL_DATA_NOTICE}
      </p>
      <CycleControls
        companyId={id}
        cycleId={cycleId}
        status={cycle.status}
        basisPreview={basisPreview}
      />

      <nav aria-label="Seções do ciclo" className="flex flex-wrap gap-2 text-sm">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`${base}?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={`rounded-field border px-3 py-1 ${
              tab === t.key
                ? "border-accent bg-accent/10 font-semibold"
                : "border-white/60 bg-white/40 underline"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "pending" ? (
        <PendingSection cycleId={cycleId} base={base} kind={sp.kind} />
      ) : tab === "history" ? (
        <HistorySection cycleId={cycleId} base={base} />
      ) : (
        <ViewSection cycleId={cycleId} base={base} tab={tab} />
      )}
    </div>
  );
}

async function ViewSection({
  cycleId,
  base,
  tab,
}: {
  cycleId: string;
  base: string;
  tab: "plan" | "monthly" | "indicators";
}) {
  const result = await getActionScheduleViewAction(cycleId);
  if (!result.ok)
    return (
      <section className="glass-card rounded-xl p-5 text-sm">
        <SectionLoadError what="o cronograma do ciclo" retryHref={`${base}?tab=${tab}`} />
      </section>
    );
  const view = result.data;
  const header = (
    <>
      {view.basis ? <p className="text-text-muted text-xs">{view.basis}</p> : null}
      {view.warnings.map((w) => (
        <p key={w} role="note" className="text-accent-amber-strong text-xs font-semibold">
          {w}
        </p>
      ))}
    </>
  );

  if (tab === "indicators")
    return (
      <section
        aria-labelledby="indicators-title"
        className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm"
      >
        <h2 id="indicators-title" className="text-text text-base font-semibold">
          Indicadores até {monthLabelLong(view.refMonth)}
        </h2>
        {header}
        <dl className="flex flex-col gap-3">
          {view.indicators.map((ind) => (
            <div
              key={ind.key}
              className="rounded-field border border-white/60 bg-white/40 p-3"
            >
              <dt className="text-text font-semibold">
                {ind.key} · {ind.label}
              </dt>
              <dd className="text-text-muted">{ind.text}</dd>
              {ind.breakdown?.map((b) => (
                <dd key={b.label} className="text-text-subtle text-xs">
                  {b.label}: {b.text}
                </dd>
              ))}
              {ind.apart.map((a) => (
                <dd key={a} className="text-text-subtle text-xs">
                  {a}
                </dd>
              ))}
            </div>
          ))}
        </dl>
        <p className="text-text-subtle text-xs">
          Realizados sem meta programada (fora do numerador): clínicos{" "}
          {view.unplannedRealized.clinical}, complementares{" "}
          {view.unplannedRealized.complementary}.
        </p>
      </section>
    );

  if (view.rows.length === 0)
    return (
      <section className="glass-card rounded-xl p-5 text-sm">
        <p className="text-text-subtle">
          Nenhuma ação no ciclo. Use &quot;Sugerir ações padrão&quot; ou cadastre uma
          ação.
        </p>
      </section>
    );

  if (tab === "monthly")
    return (
      <section
        aria-labelledby="monthly-title"
        className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm"
      >
        <h2 id="monthly-title" className="text-text text-base font-semibold">
          Programado × realizado, mês a mês
        </h2>
        {header}
        <div className="overflow-x-auto">
          <table className="min-w-[960px] border-collapse text-xs">
            <caption className="sr-only">
              Cada ação ocupa duas linhas: programado e realizado, nos 12 meses do ciclo.
            </caption>
            <thead>
              <tr>
                <th scope="col" className="p-1 text-left">
                  Ação
                </th>
                <th scope="col" className="p-1 text-left">
                  Linha
                </th>
                {view.cycle.months.map((m) => (
                  <th key={m.key} scope="col" className="p-1 font-mono">
                    {m.label}
                  </th>
                ))}
                <th scope="col" className="p-1 text-left">
                  Situação
                </th>
              </tr>
            </thead>
            <tbody>
              {view.rows.flatMap((row) => [
                <tr key={`${row.actionId}-p`} className="border-t border-white/60">
                  <th
                    scope="row"
                    rowSpan={2}
                    className="max-w-56 p-1 text-left align-top"
                  >
                    <Link href={`${base}/actions/${row.actionId}`} className="underline">
                      {row.item}. {row.what}
                    </Link>
                  </th>
                  <td className="text-text-subtle p-1">Programado</td>
                  {row.cells.map((c) => (
                    <td key={c.month} className="p-1 text-center font-mono">
                      {c.programmed}
                    </td>
                  ))}
                  <td rowSpan={2} className="p-1 align-top">
                    <StatusBadge
                      tone={SLOT_STATUS_TONES[row.status]}
                      label={row.statusLabel}
                    />
                  </td>
                </tr>,
                <tr key={`${row.actionId}-r`}>
                  <td className="text-text-subtle p-1">Realizado</td>
                  {row.cells.map((c) => (
                    <td key={c.month} className="p-1 text-center font-mono">
                      {c.realized}
                    </td>
                  ))}
                </tr>,
              ])}
            </tbody>
          </table>
        </div>
        <p className="text-text-subtle text-xs">{SCHEDULE_LEGEND}</p>
        <p className="text-text-subtle text-xs">{view.onDemandNote}</p>
      </section>
    );

  return (
    <section
      aria-labelledby="plan-title"
      className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm"
    >
      <h2 id="plan-title" className="text-text text-base font-semibold">
        Plano de ações (5W1H)
      </h2>
      {header}
      <ul className="flex flex-col gap-3">
        {view.rows.map((row) => (
          <li
            key={row.actionId}
            className="rounded-field flex flex-col gap-1 border border-white/60 bg-white/40 p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link
                href={`${base}/actions/${row.actionId}`}
                className="text-text font-semibold underline"
              >
                {row.item}. {row.what}
              </Link>
              <StatusBadge tone={SLOT_STATUS_TONES[row.status]} label={row.statusLabel} />
            </div>
            <span className="text-text-subtle text-xs">
              {row.categoryLabel} · realizado por: {row.sourceLabel}
              {row.addedAfterBaseline ? " · incluída depois da aprovação" : ""}
            </span>
            <dl className="text-text-muted grid gap-x-4 gap-y-0.5 sm:grid-cols-2">
              <div>
                <dt className="inline font-semibold">Quem: </dt>
                <dd className="inline">{row.who}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Onde: </dt>
                <dd className="inline">{row.where}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Como: </dt>
                <dd className="inline">{row.how}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Por quê: </dt>
                <dd className="inline">{row.why}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Quando (original): </dt>
                <dd className="inline">{row.whenOriginal}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Programado atual: </dt>
                <dd className="inline">{row.whenCurrent}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Realizado: </dt>
                <dd className="inline">{row.realizedText}</dd>
              </div>
              <div>
                <dt className="inline font-semibold">Reprogramações: </dt>
                <dd className="inline">{row.reschedules.length}</dd>
              </div>
              {row.evidence.length ? (
                <div className="sm:col-span-2">
                  <dt className="inline font-semibold">Evidências: </dt>
                  <dd className="inline">{row.evidence.join("; ")}</dd>
                </div>
              ) : null}
              {row.notes ? (
                <div className="sm:col-span-2">
                  <dt className="inline font-semibold">Observações: </dt>
                  <dd className="inline">{row.notes}</dd>
                </div>
              ) : null}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function PendingSection({
  cycleId,
  base,
  kind,
}: {
  cycleId: string;
  base: string;
  kind?: string;
}) {
  const selected = (PENDING_KINDS as readonly string[]).includes(kind ?? "")
    ? (kind as PendingKind)
    : undefined;
  const result = await listActionSchedulePendingAction(cycleId, { kind: selected });
  const href = (k?: string) => `${base}?tab=pending${k ? `&kind=${k}` : ""}`;
  const csv = `/api/v1/pcmso-action-cycles/${cycleId}/pending?format=csv${selected ? `&kind=${selected}` : ""}`;
  return (
    <section
      aria-labelledby="pending-title"
      className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm"
    >
      <h2 id="pending-title" className="text-text text-base font-semibold">
        Pendências
      </h2>
      <nav aria-label="Filtro de pendências" className="flex flex-wrap gap-3">
        <Link
          href={href()}
          aria-current={selected ? undefined : "page"}
          className={selected ? "underline" : "font-semibold"}
        >
          Todas
        </Link>
        {PENDING_KINDS.map((k) => (
          <Link
            key={k}
            href={href(k)}
            aria-current={selected === k ? "page" : undefined}
            className={selected === k ? "font-semibold" : "underline"}
          >
            {PENDING_KIND_LABELS[k]}
          </Link>
        ))}
        <a href={csv} className="underline">
          Exportar CSV
        </a>
      </nav>
      {!result.ok ? (
        <SectionLoadError what="as pendências do ciclo" retryHref={href(selected)} />
      ) : result.data.items.length === 0 ? (
        <p className="text-text-subtle">Nenhuma pendência neste filtro.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {result.data.items.map((p, i) => (
            <li
              key={`${p.kind}-${p.employeeId ?? ""}-${p.actionItem ?? ""}-${i}`}
              className="rounded-field flex flex-col gap-0.5 border border-white/60 bg-white/40 p-3"
            >
              <span className="text-text font-semibold">
                {p.deadlineLabel} · {p.what}
              </span>
              {p.worker ? (
                <span className="text-text-muted">
                  {p.worker}
                  {p.functionAndGes ? ` · ${p.functionAndGes}` : ""}
                  {p.exam ? ` · ${p.exam}` : ""}
                </span>
              ) : null}
              <span className="text-text-subtle text-xs">
                {p.detail}
                {p.justified ? " · atraso justificado" : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

async function HistorySection({ cycleId, base }: { cycleId: string; base: string }) {
  const result = await actionCycleHistoryAction(cycleId);
  if (!result.ok)
    return (
      <section className="glass-card rounded-xl p-5 text-sm">
        <SectionLoadError what="o histórico do ciclo" retryHref={`${base}?tab=history`} />
      </section>
    );
  const voided = new Map(
    result.data.filter((e) => e.voidsId).map((e) => [e.voidsId!, e.reason ?? ""]),
  );
  return (
    <section
      aria-labelledby="history-title"
      className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm"
    >
      <h2 id="history-title" className="text-text text-base font-semibold">
        Histórico (só inclusão)
      </h2>
      {result.data.length === 0 ? (
        <p className="text-text-subtle">
          Nenhum registro ainda: o histórico começa na aprovação da programação.
        </p>
      ) : (
        <ol className="flex flex-col gap-2">
          {[...result.data].reverse().map((e) => {
            const voidReason = voided.get(e.id);
            return (
              <li
                key={e.id}
                className="rounded-field flex flex-col gap-0.5 border border-white/60 bg-white/40 p-3"
              >
                <span
                  className={`text-text font-semibold ${voidReason !== undefined ? "line-through" : ""}`}
                >
                  {SCHEDULE_EVENT_LABELS[e.kind]}
                  {e.actionItem ? ` · ação ${e.actionItem}. ${e.actionWhat}` : ""}
                  {e.slotMonth ? ` · mês ${monthLabelLong(monthOf(e.slotMonth))}` : ""}
                </span>
                <span className="text-text-muted text-xs">
                  {formatInstantDateTime(e.recordedAt)} · registrado por {e.recordedBy}
                  {e.fromMonth && e.toMonth
                    ? ` · de ${monthLabelLong(monthOf(e.fromMonth))} para ${monthLabelLong(monthOf(e.toMonth))}`
                    : ""}
                  {e.performedOn
                    ? ` · realizado em ${e.performedOn.split("-").reverse().join("/")}`
                    : ""}
                  {e.evidenceReference ? ` · evidência: ${e.evidenceReference}` : ""}
                </span>
                {e.reason ? (
                  <span className="text-text-subtle text-xs">{e.reason}</span>
                ) : null}
                {voidReason !== undefined ? (
                  <span className="text-danger text-xs">Anulado: {voidReason}</span>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
