"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import {
  ABSENCE_CAUSE_LABELS,
  ABSENCE_CAUSES,
  PENDING_RETURN_EXAM_STATUSES,
  RETURN_EXAM_LINK_STATUS_LABELS,
  RETURN_EXAM_STATE_LABELS,
  WORK_RELATION_LABELS,
  WORK_RELATIONS,
  type AbsenceAssessment,
  type AbsenceCause,
  type ReturnExamLinkView,
  type WorkRelation,
} from "@/shared/domains/medicine/absences";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  cancelAbsenceAction,
  confirmAbsenceReturnAction,
  correctAbsenceReturnAction,
  createAbsenceAction,
  linkAbsenceReturnExamAction,
  updateAbsenceEndAction,
} from "@/shared/server/actions/medicine/absences";

import { FormError, SelectField, SubmitButton, TextField } from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

export type AbsenceItem = {
  id: string;
  cause: AbsenceCause;
  workRelation: WorkRelation;
  startsOn: string;
  endsOn: string | null;
  returnedOn: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  assessment: AbsenceAssessment;
  returnExamLink: ReturnExamLinkView;
};

const fmt = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");

const describeAbsencePath = pathDescriber({
  fields: {
    employeeId: "Funcionário",
    cause: "Causa",
    workRelation: "Relação com o trabalho",
    startsOn: "Início",
    endsOn: "Último dia",
    returnedOn: "Retorno confirmado em",
    reason: "Motivo do cancelamento",
    healthExamId: "Exame de retorno",
    late: "Cumprido com atraso",
  },
});

const useRun = () => useActionFeedback({ describe: describeAbsencePath });

const LINK_TONE: Record<ReturnExamLinkView["status"], string> = {
  linked: "bg-emerald-50 text-emerald-900",
  linked_late: "bg-amber-50 text-amber-900",
  not_required: "bg-slate-50 text-slate-800",
  return_exam_required: "bg-amber-50 text-amber-900",
  missing: "bg-red-50 text-red-900",
};

/**
 * Exame de retorno (NOB-139, NR-7 7.5.9): situação derivada e vínculo com o retorno confirmado.
 * Só o id e a data do exame aparecem; nunca aptidão ou conteúdo clínico. É aviso e pendência: o
 * registro do retorno não é bloqueado.
 */
function ReturnExamLink({ item }: { item: AbsenceItem }) {
  const { pending, feedback, run } = useRun();
  const link = item.returnExamLink;
  const [choice, setChoice] = useState("");
  return (
    <div className={`mt-1 flex flex-col gap-2 rounded p-2 ${LINK_TONE[link.status]}`}>
      <p role="status">
        <strong>{RETURN_EXAM_LINK_STATUS_LABELS[link.status]}:</strong> {link.reason}
        {link.dueOn && link.status !== "linked" && link.status !== "linked_late"
          ? ` Prazo: ${fmt(link.dueOn)}.`
          : ""}
      </p>
      <FormError message={feedback.formError} details={feedback.details} />
      {link.status === "linked" || link.status === "linked_late" ? (
        <button
          type="button"
          disabled={pending}
          className="self-start text-sm font-semibold underline disabled:opacity-60"
          onClick={() =>
            run(() => linkAbsenceReturnExamAction(item.id, { healthExamId: null }))
          }
        >
          Desfazer o vínculo
        </button>
      ) : link.window ? (
        link.candidates.length ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              run(
                () =>
                  linkAbsenceReturnExamAction(item.id, { healthExamId: choice || null }),
                { slots: ["healthExamId"] },
              );
            }}
          >
            <SelectField
              label="Exame de retorno na janela"
              name="healthExamId"
              value={choice}
              onChange={setChoice}
              required
              emptyLabel="— selecione —"
              options={link.candidates.map((c) => ({
                value: c.id,
                label: `Retorno ao trabalho em ${fmt(c.performedAt)}`,
              }))}
              error={feedback.fields.healthExamId}
            />
            <SubmitButton pending={pending} label="Vincular exame" />
          </form>
        ) : (
          <p className="text-xs">
            Nenhum exame de retorno ao trabalho entre {fmt(link.window.from)} e{" "}
            {fmt(link.window.to)} no cadastro de exames.
          </p>
        )
      ) : null}
      {link.status === "missing" && link.lateCandidates.length ? (
        <LateReturnExamLink item={item} />
      ) : null}
    </div>
  );
}

/**
 * Vínculo "cumprido com atraso" (NOB-110, F6a, D6.3): exame de retorno feito DEPOIS do retorno
 * confirmado, com motivo obrigatório. Não apaga o atraso: a situação fica "cumprido com atraso".
 */
function LateReturnExamLink({ item }: { item: AbsenceItem }) {
  const { pending, feedback, run } = useRun();
  const [choice, setChoice] = useState("");
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold underline">
        Vincular exame feito depois do retorno (cumprido com atraso)
      </summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(
            () =>
              linkAbsenceReturnExamAction(item.id, {
                healthExamId: choice || null,
                late: { reason: fd.get("lateReason") },
              }),
            { slots: ["healthExamId", "late"] },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <SelectField
          label="Exame de retorno feito depois do retorno"
          name="healthExamId"
          value={choice}
          onChange={setChoice}
          required
          emptyLabel="— selecione —"
          options={item.returnExamLink.lateCandidates.map((c) => ({
            value: c.id,
            label: `Retorno ao trabalho em ${fmt(c.performedAt)}`,
          }))}
          error={feedback.fields.healthExamId}
        />
        <TextField
          label="Motivo do atraso (sem dado clínico)"
          name="lateReason"
          required
          error={feedback.fields.late}
        />
        <SubmitButton pending={pending} label="Vincular com atraso" />
      </form>
    </details>
  );
}

/**
 * Correção da data do retorno confirmado (NOB-139): motivo obrigatório, histórico com o valor
 * anterior. Só sem exame de retorno vinculado.
 */
function ReturnCorrection({ item }: { item: AbsenceItem }) {
  const { pending, feedback, run } = useRun();
  if (!item.returnedOn || item.cancelledAt) return null;
  // Revisão F6a (P2): com vínculo com atraso o gatilho também recusa a correção.
  if (
    item.returnExamLink.status === "linked" ||
    item.returnExamLink.status === "linked_late"
  )
    return (
      <p className="text-text-subtle mt-1 text-xs">
        Para corrigir a data do retorno, desfaça antes o vínculo do exame de retorno.
      </p>
    );
  return (
    <details className="mt-1">
      <summary className="text-primary cursor-pointer text-sm font-semibold">
        Corrigir a data do retorno
      </summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(
            () =>
              correctAbsenceReturnAction(item.id, {
                returnedOn: fd.get("returnedOn"),
                reason: fd.get("reason"),
              }),
            { slots: ["returnedOn", "reason"] },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <TextField
          label="Data correta do retorno"
          name="returnedOn"
          type="date"
          required
          error={feedback.fields.returnedOn}
        />
        <TextField
          label="Motivo da correção"
          name="reason"
          required
          error={feedback.fields.reason}
        />
        <SubmitButton pending={pending} label="Corrigir retorno" />
      </form>
    </details>
  );
}

function AbsenceActions({ item }: { item: AbsenceItem }) {
  const { pending, feedback, run } = useRun();
  const fields = feedback.fields;
  if (item.cancelledAt || item.returnedOn) return null;
  return (
    <div className="flex flex-col gap-2">
      <FormError message={feedback.formError} details={feedback.details} />
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(
            () =>
              confirmAbsenceReturnAction(item.id, { returnedOn: fd.get("returnedOn") }),
            { slots: ["returnedOn"] },
          );
        }}
      >
        <TextField
          label="Retorno confirmado em"
          name="returnedOn"
          type="date"
          required
          error={fields.returnedOn}
        />
        <SubmitButton pending={pending} label="Confirmar retorno" />
      </form>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const value = (fd.get("endsOn") as string) || null;
          run(() => updateAbsenceEndAction(item.id, { endsOn: value }), {
            slots: ["endsOn"],
          });
        }}
      >
        <TextField
          label="Último dia previsto"
          name="endsOn"
          type="date"
          defaultValue={item.endsOn ?? undefined}
          error={fields.endsOn}
        />
        <SubmitButton pending={pending} label="Atualizar previsão" />
      </form>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(() => cancelAbsenceAction(item.id, { reason: fd.get("reason") }), {
            slots: ["reason"],
          });
        }}
      >
        <TextField label="Motivo do cancelamento" name="reason" error={fields.reason} />
        <SubmitButton pending={pending} label="Cancelar registro" />
      </form>
    </div>
  );
}

/**
 * Afastamentos do funcionário (NOB-139): registro administrativo, alerta de exame de retorno
 * (NR-7 7.5.9, sugestão para o médico) e sinalização informativa da NR-7 7.5.19.5 c. Nenhum CID
 * ou atestado aparece aqui: a área clínica é do coordenador vinculado.
 */
export function AbsencesSection({
  employeeId,
  items,
  loadError,
}: {
  employeeId: string;
  items: AbsenceItem[];
  loadError: string | null;
}) {
  const { pending, feedback, run } = useRun();
  const fields = feedback.fields;
  const [cause, setCause] = useState<AbsenceCause | "">("");
  const [onlyPending, setOnlyPending] = useState(false);
  const visible = onlyPending
    ? items.filter((i) => PENDING_RETURN_EXAM_STATUSES.includes(i.returnExamLink.status))
    : items;

  return (
    <section
      aria-labelledby="absences-title"
      className="glass-card flex flex-col gap-4 p-4 text-sm"
    >
      <h2 id="absences-title" className="text-text text-lg font-semibold">
        Afastamentos
      </h2>
      <p className="text-text-subtle">
        Registro administrativo do período. Atestado, CID e diagnóstico não ficam aqui: só
        o médico coordenador do PCMSO os registra, na área clínica. O alerta de exame de
        retorno é sugestão; quem decide a conduta e a aptidão é o médico.
      </p>
      {loadError ? <p role="alert">{loadError}</p> : null}
      <label className="text-text flex items-center gap-2">
        <input
          type="checkbox"
          checked={onlyPending}
          onChange={(e) => setOnlyPending(e.target.checked)}
        />
        Só pendentes de exame de retorno
      </label>
      {visible.length ? (
        <ul className="flex flex-col gap-3">
          {visible.map((item) => {
            const a = item.assessment;
            return (
              <li key={item.id} className="border-border rounded-lg border p-3">
                <p className="text-text font-semibold">
                  {ABSENCE_CAUSE_LABELS[item.cause]} ·{" "}
                  {WORK_RELATION_LABELS[item.workRelation]}
                </p>
                <p className="text-text-subtle">
                  Início {fmt(item.startsOn)} · último dia{" "}
                  {item.endsOn ? fmt(item.endsOn) : "não informado"} ·{" "}
                  {item.cancelledAt
                    ? `cancelado (${item.cancelReason})`
                    : item.returnedOn
                      ? `retorno confirmado em ${fmt(item.returnedOn)}`
                      : "em andamento, retorno não confirmado"}{" "}
                  · {a.elapsedDays} dia(s)
                </p>
                {item.cancelledAt ? null : (
                  <>
                    <p role="status" className="mt-1">
                      <strong>{RETURN_EXAM_STATE_LABELS[a.returnExam.state]}:</strong>{" "}
                      {a.returnExam.reason}
                      {a.returnExam.mustBeDoneBefore
                        ? ` Antes de ${fmt(a.returnExam.mustBeDoneBefore)}.`
                        : ""}{" "}
                      {a.returnExam.recordedOn
                        ? `Exame de retorno registrado em ${fmt(a.returnExam.recordedOn)}.`
                        : a.returnExam.state === "required"
                          ? "Nenhum exame de retorno registrado (o agendamento não é controlado aqui)."
                          : ""}
                    </p>
                    {a.chain && a.chain.absences > 1 ? (
                      <p className="text-text-subtle mt-1 text-xs">
                        Continuação sem dia de trabalho de {a.chain.absences - 1}{" "}
                        afastamento(s) anterior(es) pela mesma causa: a duração conta
                        desde {fmt(a.chain.startsOn)} ({a.chain.days} dia(s)).
                      </p>
                    ) : null}
                    <ReturnExamLink item={item} />
                    <ReturnCorrection item={item} />
                    {a.socialSecurityReferral?.flagged ? (
                      <p className="mt-1 rounded bg-amber-50 p-2 text-amber-900">
                        {a.socialSecurityReferral.reason}
                      </p>
                    ) : null}
                    <Link
                      href={`/absences/${item.id}/clinical`}
                      className="text-primary mt-1 inline-block underline"
                    >
                      Área clínica (só o coordenador do PCMSO)
                    </Link>
                    <AbsenceActions item={item} />
                  </>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-text-subtle">
          {onlyPending
            ? "Nenhum afastamento com exame de retorno pendente."
            : "Nenhum afastamento registrado."}
        </p>
      )}
      <form
        className="flex flex-col gap-3"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const form = e.currentTarget;
          const fd = new FormData(form);
          run(
            () =>
              createAbsenceAction(employeeId, {
                cause: fd.get("cause") || undefined,
                workRelation: fd.get("workRelation") || undefined,
                startsOn: fd.get("startsOn"),
                endsOn: (fd.get("endsOn") as string) || undefined,
              }),
            {
              // A relação com o trabalho só está na tela quando a causa não é "outro".
              slots: [
                "cause",
                "startsOn",
                "endsOn",
                ...(cause && cause !== "other" ? ["workRelation"] : []),
              ],
              onOk: () => {
                form.reset();
                setCause("");
              },
            },
          );
        }}
      >
        <h3 className="text-text font-semibold">Registrar afastamento</h3>
        <FormError message={feedback.formError} details={feedback.details} />
        <SelectField
          label="Causa"
          name="cause"
          required
          value={cause}
          onChange={(v) => setCause(v as AbsenceCause)}
          options={ABSENCE_CAUSES.map((c) => ({
            value: c,
            label: ABSENCE_CAUSE_LABELS[c],
          }))}
          emptyLabel="— selecione —"
          error={fields.cause}
        />
        {cause && cause !== "other" ? (
          <SelectField
            label="Relação com o trabalho (se informada)"
            name="workRelation"
            defaultValue="not_determined"
            options={WORK_RELATIONS.map((w) => ({
              value: w,
              label: WORK_RELATION_LABELS[w],
            }))}
            error={fields.workRelation}
          />
        ) : null}
        <TextField
          label="Início"
          name="startsOn"
          type="date"
          required
          error={fields.startsOn}
        />
        <TextField
          label="Último dia (se conhecido)"
          name="endsOn"
          type="date"
          error={fields.endsOn}
        />
        <SubmitButton pending={pending} label="Registrar afastamento" />
      </form>
    </section>
  );
}
