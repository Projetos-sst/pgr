"use client";

import { useState, type FormEvent } from "react";

import {
  FATIGUE_EMPTY_QUESTIONNAIRE_HELP,
  FATIGUE_QUESTION_KIND_LABELS,
  FATIGUE_QUESTION_KINDS,
  type FatigueQuestionKind,
} from "@/shared/domains/medicine/fatigue-program";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  createFatigueDraftAction,
  deleteFatigueDraftAction,
  publishFatigueVersionAction,
  replaceFatigueDraftAction,
} from "@/shared/server/actions/medicine/fatigue-program";

import { FormError, SubmitButton } from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

type Question = { kind: FatigueQuestionKind; text: string; sourceNote: string };

const describe = pathDescriber({
  fields: { questions: "Perguntas" },
  lists: {
    questions: {
      item: "Pergunta",
      fields: { kind: "Tipo", text: "Texto", sourceNote: "Fonte" },
    },
  },
});

const inputClass = "glass-input text-text rounded-xl px-3 py-2 text-sm";

/**
 * Rascunho do questionário pelo médico coordenador (NOB-142). O texto de cada pergunta é dele; o
 * sistema não sugere pergunta nem escala. Publicada, a versão não muda: a próxima é outro rascunho
 * (que pode partir das perguntas publicadas, escritas pelo próprio coordenador).
 */
export function QuestionnaireEditor({
  companyId,
  draftId,
  initial,
}: {
  companyId: string;
  draftId: string | null;
  initial: { kind: FatigueQuestionKind; text: string; sourceNote: string | null }[];
}) {
  const { pending, feedback, run } = useActionFeedback({ describe });
  const [questions, setQuestions] = useState<Question[]>(
    initial.map((q) => ({ ...q, sourceNote: q.sourceNote ?? "" })),
  );

  const update = (index: number, patch: Partial<Question>) =>
    setQuestions((list) => list.map((q, i) => (i === index ? { ...q, ...patch } : q)));

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = { questions };
    run(() =>
      draftId
        ? replaceFatigueDraftAction(companyId, draftId, input)
        : createFatigueDraftAction(companyId, input),
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <FormError message={feedback.formError} details={feedback.details} />
        {questions.length === 0 ? (
          <p role="status" className="text-text-subtle text-sm">
            {FATIGUE_EMPTY_QUESTIONNAIRE_HELP}
          </p>
        ) : null}
        <ol className="flex flex-col gap-3">
          {questions.map((q, index) => (
            <li
              key={index}
              className="glass-card flex flex-col gap-2 rounded-xl p-3 text-sm"
            >
              <span className="font-semibold">Pergunta {index + 1}</span>
              <label className="flex flex-col gap-1">
                Tipo
                <select
                  className={inputClass}
                  value={q.kind}
                  onChange={(e) =>
                    update(index, { kind: e.target.value as FatigueQuestionKind })
                  }
                >
                  {FATIGUE_QUESTION_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {FATIGUE_QUESTION_KIND_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                Texto da pergunta
                <textarea
                  className={inputClass}
                  value={q.text}
                  required
                  onChange={(e) => update(index, { text: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                Fonte (opcional: instrumento e licença, se adotar algum)
                <input
                  className={inputClass}
                  value={q.sourceNote}
                  onChange={(e) => update(index, { sourceNote: e.target.value })}
                />
              </label>
              <button
                type="button"
                className="text-danger self-start text-xs underline"
                onClick={() => setQuestions((list) => list.filter((_, i) => i !== index))}
              >
                Remover pergunta
              </button>
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="glass-input self-start rounded-xl px-3 py-2 text-sm font-bold"
          onClick={() =>
            setQuestions((list) => [
              ...list,
              { kind: "scale_0_10", text: "", sourceNote: "" },
            ])
          }
        >
          Adicionar pergunta
        </button>
        <SubmitButton
          pending={pending}
          label={draftId ? "Salvar rascunho" : "Criar rascunho"}
        />
      </form>
      {draftId ? <DraftActions companyId={companyId} draftId={draftId} /> : null}
    </div>
  );
}

function DraftActions({ companyId, draftId }: { companyId: string; draftId: string }) {
  const { pending, feedback, run } = useActionFeedback();
  return (
    <div className="flex flex-col gap-2">
      <FormError message={feedback.formError} details={feedback.details} />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          className="glass-input rounded-xl px-3 py-2 text-sm font-bold"
          onClick={() => run(() => publishFatigueVersionAction(companyId, draftId))}
        >
          Publicar versão (depois de publicada, não muda)
        </button>
        <button
          type="button"
          disabled={pending}
          className="text-danger rounded-xl px-3 py-2 text-sm underline"
          onClick={() => run(() => deleteFatigueDraftAction(companyId, draftId))}
        >
          Descartar rascunho
        </button>
      </div>
    </div>
  );
}
