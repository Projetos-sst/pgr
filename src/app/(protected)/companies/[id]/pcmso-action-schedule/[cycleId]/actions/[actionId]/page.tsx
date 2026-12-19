import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { formatInstantDateTime } from "@/shared/dates";
import {
  actionCycleMonths,
  AUTOMATIC_SOURCES,
  buildSlots,
  CATEGORY_LABELS,
  monthLabelLong,
  monthOf,
  SCHEDULE_EVENT_LABELS,
  SOURCE_LABELS,
  voidableEventIds,
  type ActionCategory,
  type ActionInput,
  type ActionSourceKind,
} from "@/shared/domains/medicine/action-schedule";
import { getScheduleActionAction } from "@/shared/server/actions/medicine/pcmso-action-schedule";

import { PageHeader } from "../../../../../../_ui/list";
import { ActionForm } from "../../../_components/action-form";
import { DeleteActionButton } from "../../../_components/delete-action-button";
import { EventForm } from "../../../_components/event-form";
import { VoidEventButton } from "../../../_components/void-event-button";

export const dynamic = "force-dynamic";

/**
 * Ação do cronograma: textos 5W1H (meses só em rascunho), registros depois da aprovação e o
 * histórico da ação com anulações.
 */
export default async function ScheduleActionPage({
  params,
}: {
  params: Promise<{ id: string; cycleId: string; actionId: string }>;
}) {
  await requireOfficeStaffPage();
  const { id, cycleId, actionId } = await params;
  const loaded = await getScheduleActionAction(actionId);
  if (!loaded.ok) {
    if (loaded.error.code === "NOT_FOUND") notFound();
    return (
      <p role="alert" className="text-danger px-6 py-8 text-sm font-semibold">
        {loaded.error.message}
      </p>
    );
  }
  const { action, cycle, events } = loaded.data;
  if (cycle.companyId !== id || cycle.id !== cycleId) notFound();
  const back = `/companies/${id}/pcmso-action-schedule/${cycleId}`;
  const months = actionCycleMonths(cycle.startMonth);
  const eventInputs = events.map((e) => ({
    ...e,
    recordedAt: new Date(e.recordedAt).toISOString(),
  }));
  const slots = buildSlots(
    { ...action, plannedMonths: action.plannedMonths } as unknown as ActionInput,
    eventInputs,
  );
  // Só o que o servidor aceita anular (reprogramação: só a última ativa do mês).
  const voidable = voidableEventIds(eventInputs);
  const voided = new Map(
    events.filter((e) => e.voidsId).map((e) => [e.voidsId!, e.reason]),
  );
  const automatic = AUTOMATIC_SOURCES.includes(action.sourceKind as ActionSourceKind);

  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-6">
      <PageHeader
        title={`${action.itemNumber}. ${action.what}`}
        backHref={back}
        description={`${CATEGORY_LABELS[action.category as ActionCategory]} · realizado por: ${SOURCE_LABELS[action.sourceKind as ActionSourceKind]}${
          action.addedAfterBaseline ? " · incluída depois da aprovação" : ""
        }`}
      />
      {slots.length ? (
        <section
          aria-labelledby="slots-title"
          className="glass-card flex flex-col gap-2 rounded-xl p-5 text-sm"
        >
          <h2 id="slots-title" className="text-text text-base font-semibold">
            Meses programados
          </h2>
          <ul className="flex flex-col gap-1">
            {slots.map((s) => (
              <li key={s.original}>
                Original {monthLabelLong(s.original)}
                {s.current !== s.original ? ` · atual ${monthLabelLong(s.current)}` : ""}
                {s.reschedules.length
                  ? ` · ${s.reschedules.length} reprogramação(ões)`
                  : ""}
                {s.performed
                  ? ` · realizado em ${s.performed.on.split("-").reverse().join("/")}`
                  : ""}
                {s.cancelled ? " · cancelado" : ""}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {cycle.status !== "closed" ? (
        <section className="glass-card flex flex-col gap-3 rounded-xl p-5">
          <h2 className="text-text text-base font-semibold">Dados da ação</h2>
          <ActionForm
            companyId={id}
            cycleId={cycleId}
            months={months}
            campaigns={[]}
            editing={{
              id: action.id,
              what: action.what,
              who: action.who,
              how: action.how,
              where: action.where,
              why: action.why,
              notes: action.notes,
              plannedMonths: action.plannedMonths,
            }}
            monthsEditable={
              cycle.status === "draft" &&
              !["nominal_exams", "on_demand_exams"].includes(action.sourceKind)
            }
          />
          {cycle.status === "draft" ? (
            <div>
              <DeleteActionButton actionId={action.id} redirectTo={back} />
            </div>
          ) : null}
        </section>
      ) : null}

      {cycle.status !== "draft" ? (
        <section className="glass-card flex flex-col gap-3 rounded-xl p-5">
          <h2 className="text-text text-base font-semibold">Registrar</h2>
          {automatic ? (
            <p className="text-text-subtle text-xs">
              Fonte automática: o realizado vem do registro no sistema (
              {SOURCE_LABELS[action.sourceKind as ActionSourceKind]}), não de registro
              manual.
            </p>
          ) : null}
          {cycle.status === "closed" ? (
            <p className="text-text-subtle text-xs">
              Ciclo encerrado: só nota e anulação de registro.
            </p>
          ) : null}
          <EventForm
            actionId={action.id}
            slots={
              cycle.status === "closed"
                ? []
                : slots.map((s) => ({
                    original: s.original,
                    label: `${monthLabelLong(s.original)}${s.current !== s.original ? ` (atual ${monthLabelLong(s.current)})` : ""}`,
                  }))
            }
            months={months.map((m) => ({ key: m.key, label: monthLabelLong(m.key) }))}
            manual={!automatic}
            closed={cycle.status === "closed"}
          />
        </section>
      ) : null}

      <section
        aria-labelledby="action-history-title"
        className="glass-card flex flex-col gap-2 rounded-xl p-5 text-sm"
      >
        <h2 id="action-history-title" className="text-text text-base font-semibold">
          Histórico da ação
        </h2>
        {events.length === 0 ? (
          <p className="text-text-subtle">Nenhum registro.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {[...events].reverse().map((e) => {
              const isVoided = voided.has(e.id);
              return (
                <li
                  key={e.id}
                  className="rounded-field border border-white/60 bg-white/40 p-3"
                >
                  <div className={`font-semibold ${isVoided ? "line-through" : ""}`}>
                    {SCHEDULE_EVENT_LABELS[e.kind]}
                    {e.slotMonth ? ` · mês ${monthLabelLong(monthOf(e.slotMonth))}` : ""}
                    {e.fromMonth && e.toMonth
                      ? ` · de ${monthLabelLong(monthOf(e.fromMonth))} para ${monthLabelLong(monthOf(e.toMonth))}`
                      : ""}
                  </div>
                  <div className="text-text-muted text-xs">
                    {formatInstantDateTime(e.recordedAt)} · registrado por {e.recordedBy}
                    {e.performedOn
                      ? ` · realizado em ${e.performedOn.split("-").reverse().join("/")}`
                      : ""}
                    {e.evidenceReference ? ` · evidência: ${e.evidenceReference}` : ""}
                  </div>
                  {e.reason ? (
                    <div className="text-text-subtle text-xs">{e.reason}</div>
                  ) : null}
                  {isVoided ? (
                    <div className="text-danger text-xs">Anulado: {voided.get(e.id)}</div>
                  ) : voidable.has(e.id) && cycle.status !== "draft" ? (
                    <VoidEventButton
                      eventId={e.id}
                      label={SCHEDULE_EVENT_LABELS[e.kind]}
                    />
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
