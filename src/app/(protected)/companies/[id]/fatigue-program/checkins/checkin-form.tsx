"use client";

import { useRef, type FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  FATIGUE_QUESTION_KIND_LABELS,
  type FatigueQuestionKind,
} from "@/shared/domains/medicine/fatigue-program";
import { createFatigueCheckinAction } from "@/shared/server/actions/medicine/fatigue-program";

import {
  FormError,
  FormSection,
  SelectField,
  SubmitButton,
  TextField,
} from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

type Question = { id: string; position: number; kind: FatigueQuestionKind; text: string };

const inputClass = "glass-input text-text rounded-xl px-3 py-2 text-sm";

/**
 * Check-in de sono e jornada registrado pela equipe de saúde (NOB-142). Canal fixo "equipe de
 * saúde": o portal do trabalhador não existe (NOB-122/123). Correção = novo check-in que
 * substitui o anterior (só inclusão). Sem escore nem conclusão clínica.
 */
export function CheckinForm({
  companyId,
  questions,
  employees,
  correctable,
  today,
}: {
  companyId: string;
  questions: Question[];
  employees: { id: string; name: string }[];
  /** Check-ins ainda não corrigidos (a correção é do mesmo trabalhador). */
  correctable: { id: string; label: string }[];
  today: string;
}) {
  const describe = pathDescriber({
    fields: {
      employeeId: "Trabalhador",
      checkinDate: "Data do check-in",
      channel: "Canal",
      supersedesId: "Check-in corrigido",
      answers: "Respostas",
      ...Object.fromEntries(
        questions.map((q) => [`answers.${q.position}`, `Pergunta ${q.position}`]),
      ),
    },
  });
  const { pending, feedback, run } = useActionFeedback({ describe });
  const formRef = useRef<HTMLFormElement>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const text = (key: string) => (fd.get(key) as string | null) ?? "";
    run(
      () =>
        createFatigueCheckinAction(companyId, {
          employeeId: text("employeeId"),
          checkinDate: text("checkinDate"),
          channel: "health_team",
          supersedesId: text("supersedesId"),
          answers: questions.map((q) => ({
            questionId: q.id,
            value: text(`q-${q.id}`),
          })),
        }),
      {
        slots: [
          "employeeId",
          "checkinDate",
          "supersedesId",
          ...questions.map((q) => `answers.${q.position}`),
        ],
        onOk: () => formRef.current?.reset(),
      },
    );
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={feedback.formError} details={feedback.details} />
      <FormSection
        title="Novo check-in"
        description="Registrado pela equipe de saúde. Dado individual de saúde: não vai ao ASO, ao PCMSO, a exportação nem a IA."
      >
        <SelectField
          label="Trabalhador"
          name="employeeId"
          options={employees.map((e) => ({ value: e.id, label: e.name }))}
          emptyLabel="Selecione"
          required
          error={feedback.fields.employeeId}
        />
        <TextField
          label="Data do check-in"
          name="checkinDate"
          type="date"
          defaultValue={today}
          required
          error={feedback.fields.checkinDate}
        />
        <SelectField
          label="Corrige o check-in (opcional)"
          name="supersedesId"
          options={correctable.map((c) => ({ value: c.id, label: c.label }))}
          emptyLabel="Nenhum: novo registro"
          error={feedback.fields.supersedesId}
          isFullWidth
        />
        {questions.map((q) => {
          const name = `q-${q.id}`;
          const error = feedback.fields[`answers.${q.position}`];
          return (
            <label key={q.id} className="flex flex-col gap-1 text-sm sm:col-span-2">
              <span>
                {q.position}. {q.text}{" "}
                <span className="text-text-subtle text-xs">
                  ({FATIGUE_QUESTION_KIND_LABELS[q.kind]})
                </span>
              </span>
              {q.kind === "yes_no" ? (
                <select name={name} className={inputClass} required defaultValue="">
                  <option value="">Selecione</option>
                  <option value="true">Sim</option>
                  <option value="false">Não</option>
                </select>
              ) : q.kind === "free_text" ? (
                <textarea name={name} className={inputClass} />
              ) : (
                <input
                  name={name}
                  className={inputClass}
                  type="number"
                  required
                  min={0}
                  max={q.kind === "hours" ? 24 : 10}
                  step={q.kind === "hours" ? 0.01 : 1}
                />
              )}
              {error ? (
                <span role="alert" className="text-danger text-xs">
                  {error}
                </span>
              ) : null}
            </label>
          );
        })}
      </FormSection>
      <SubmitButton pending={pending} label="Registrar check-in" />
    </form>
  );
}
