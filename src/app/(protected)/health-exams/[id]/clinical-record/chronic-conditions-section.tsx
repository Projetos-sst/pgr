"use client";

import type { FormEvent } from "react";

import {
  CHRONIC_CONDITION_STATUS_LABELS,
  CHRONIC_EXAMINER_WINDOW_DAYS,
  CHRONIC_CONDITION_STATUSES,
  FOLLOW_UP_PERIODICITY_MAX_MONTHS,
  type ChronicConditionView,
} from "@/shared/domains/medicine/chronic-conditions";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  confirmChronicPeriodicityAction,
  createChronicConditionAction,
  updateChronicConditionAction,
} from "@/shared/server/actions/medicine/chronic-conditions";

import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

// Só rótulos: o texto clínico digitado nunca entra no resumo de erro.
const describeChronicPath = pathDescriber({
  fields: {
    description: "Condição",
    icd10Code: "CID-10",
    diagnosedOn: "Data do diagnóstico",
    status: "Situação",
    notes: "Observações",
    followUpPeriodicityMonths: "Periodicidade sugerida (meses)",
  },
});

const useSubmit = () => useActionFeedback({ describe: describeChronicPath });

const fmt = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const SLOTS = [
  "description",
  "icd10Code",
  "diagnosedOn",
  "status",
  "notes",
  "followUpPeriodicityMonths",
];

function valuesOf(form: HTMLFormElement) {
  const fd = new FormData(form);
  return {
    description: fd.get("description") ?? "",
    icd10Code: fd.get("icd10Code") ?? "",
    diagnosedOn: fd.get("diagnosedOn") ?? "",
    status: fd.get("status") || undefined,
    notes: fd.get("notes") ?? "",
    followUpPeriodicityMonths: fd.get("followUpPeriodicityMonths") ?? "",
  };
}

function ConditionFields({
  item,
  fields,
}: {
  item?: ChronicConditionView;
  fields: Record<string, string | undefined>;
}) {
  return (
    <>
      <TextField
        label="Condição (descrição do médico)"
        name="description"
        required
        defaultValue={item?.description}
        error={fields.description}
      />
      <TextField
        label="CID-10 (opcional)"
        name="icd10Code"
        defaultValue={item?.icd10Code}
        placeholder="Ex.: E11"
        isMono
        error={fields.icd10Code}
      />
      <TextField
        label="Data do diagnóstico (opcional)"
        name="diagnosedOn"
        type="date"
        defaultValue={item?.diagnosedOn}
        error={fields.diagnosedOn}
      />
      <SelectField
        label="Situação"
        name="status"
        defaultValue={item?.status ?? "active"}
        options={CHRONIC_CONDITION_STATUSES.map((s) => ({
          value: s,
          label: CHRONIC_CONDITION_STATUS_LABELS[s],
        }))}
        error={fields.status}
      />
      <TextField
        label="Periodicidade de acompanhamento sugerida (meses, opcional)"
        name="followUpPeriodicityMonths"
        type="number"
        defaultValue={item?.followUpPeriodicity.suggestedMonths?.toString()}
        error={fields.followUpPeriodicityMonths}
      />
      <TextAreaField
        label="Observações (opcional)"
        name="notes"
        rows={3}
        defaultValue={item?.notes}
        error={fields.notes}
      />
    </>
  );
}

function ConditionItem({ examId, item }: { examId: string; item: ChronicConditionView }) {
  const { pending, feedback, run } = useSubmit();
  const p = item.followUpPeriodicity;
  return (
    <li className="border-border flex flex-col gap-2 rounded-lg border p-3">
      <p className="text-text font-semibold">
        {item.description}
        {item.icd10Code ? ` · CID-10 ${item.icd10Code}` : ""} ·{" "}
        {CHRONIC_CONDITION_STATUS_LABELS[item.status]}
      </p>
      <p className="text-text-subtle text-xs">
        Diagnóstico: {fmt(item.diagnosedOn)} · registrada por{" "}
        {item.createdByName ?? "médico não identificado"} · última alteração por{" "}
        {item.updatedByName ?? "médico não identificado"}
      </p>
      {item.notes ? <p className="text-text whitespace-pre-wrap">{item.notes}</p> : null}
      <p role="status">
        {p.suggestedMonths === null
          ? "Sem periodicidade de acompanhamento sugerida."
          : p.confirmed
            ? `Periodicidade de acompanhamento: ${p.effectiveMonths} mes(es), confirmada por ${p.confirmedByName ?? "médico"}.`
            : `Periodicidade sugerida: ${p.suggestedMonths} mes(es), ainda sem confirmação médica (não vale até ser confirmada).`}
      </p>
      <FormError message={feedback.formError} details={feedback.details} />
      {p.suggestedMonths !== null && !p.confirmed ? (
        <button
          type="button"
          disabled={pending}
          className="text-primary self-start text-sm font-semibold underline disabled:opacity-60"
          onClick={() =>
            run(() =>
              confirmChronicPeriodicityAction(examId, item.id, {
                followUpPeriodicityMonths: p.suggestedMonths,
              }),
            )
          }
        >
          Confirmar a periodicidade de {p.suggestedMonths} mes(es)
        </button>
      ) : null}
      <details>
        <summary className="text-primary cursor-pointer text-sm font-semibold">
          Editar
        </summary>
        <form
          className="mt-2 flex flex-col gap-3"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const values = valuesOf(e.currentTarget);
            run(() => updateChronicConditionAction(examId, item.id, values), {
              slots: SLOTS,
            });
          }}
        >
          <ConditionFields item={item} fields={feedback.fields} />
          <SubmitButton pending={pending} label="Salvar alteração" />
        </form>
      </details>
    </li>
  );
}

/**
 * Condições crônicas do trabalhador (NOB-143), dentro do prontuário: só o coordenador do PCMSO em
 * vigor ou o médico examinador com exame não anulado dos últimos 30 dias (NOB-110 F2c) vê esta
 * seção; o examinador vê até quando. O sistema não diagnostica nem decide periodicidade; a
 * periodicidade sugerida só vale depois de confirmada por médico.
 */
export function ChronicConditionsSection({
  examId,
  items,
  accessUntil,
}: {
  examId: string;
  items: ChronicConditionView[];
  /** Último dia do acesso do examinador; `null` para o coordenador (sem prazo). */
  accessUntil: string | null;
}) {
  const { pending, feedback, run } = useSubmit();
  return (
    <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
      <h2 className="text-text text-base font-semibold">Condições crônicas</h2>
      {accessUntil ? (
        <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
          Seu acesso às condições crônicas termina em {fmt(accessUntil)} (
          {CHRONIC_EXAMINER_WINDOW_DAYS} dias após o seu exame mais recente deste
          trabalhador). Depois, o coordenador do PCMSO em vigor mantém o acesso.
        </p>
      ) : null}
      <p className="text-text-subtle">
        Dado de saúde sigiloso do trabalhador nesta empresa: não aparece no ASO, no PCMSO,
        no relatório analítico nem para o RH. A periodicidade de acompanhamento é decisão
        do médico e só vale depois de confirmada. Registros não são apagados; uma condição
        superada fica como resolvida, com histórico.
      </p>
      {items.length ? (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <ConditionItem key={item.id} examId={examId} item={item} />
          ))}
        </ul>
      ) : (
        <p className="text-text-subtle">Nenhuma condição crônica registrada.</p>
      )}
      <form
        className="flex flex-col gap-3"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const form = e.currentTarget;
          const values = valuesOf(form);
          run(() => createChronicConditionAction(examId, values), {
            slots: SLOTS,
            onOk: () => form.reset(),
          });
        }}
      >
        <h3 className="text-text font-semibold">Registrar condição crônica</h3>
        <FormError message={feedback.formError} details={feedback.details} />
        <ConditionFields fields={feedback.fields} />
        <p className="text-text-subtle text-xs">
          Periodicidade entre 1 e {FOLLOW_UP_PERIODICITY_MAX_MONTHS} meses (limite do
          campo, não critério clínico).
        </p>
        <SubmitButton pending={pending} label="Registrar condição" />
      </form>
    </section>
  );
}
