"use client";

import { useEffect, useState } from "react";

import { todayInSaoPaulo } from "@/shared/dates";
import { previewAssignmentRiskChangeAction } from "@/shared/server/actions/medicine/assignment-changes";

import { TextField } from "../../_ui/form";

type Preview =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; examRequired: boolean | null; message: string };

/**
 * Troca de lotação no cadastro (NOB-110, F6a; NR-7 7.5.10): a data da mudança (não futura; vazia
 * = hoje) e, na mesma empresa, a simulação dos riscos para agendar o exame ANTES da data. Aviso,
 * nunca bloqueio: o RH salva a troca de qualquer modo (D5.6). Só datas, GES, função e riscos do
 * PGR; nada clínico.
 */
export function AssignmentChangeFields({
  employeeId,
  sameCompany,
  gesId,
  jobRoleId,
  error,
}: {
  employeeId: string;
  sameCompany: boolean;
  gesId: string;
  jobRoleId: string;
  error?: string;
}) {
  const [preview, setPreview] = useState<Preview>({ state: "idle" });
  // Só aparece depois que o RH troca GES, função ou empresa (sem divergência de hidratação).
  const [today] = useState(() => todayInSaoPaulo());

  useEffect(() => {
    let active = true;
    (async () => {
      if (!sameCompany) {
        setPreview({
          state: "ready",
          examRequired: false,
          message:
            "Troca de empresa: não é mudança de riscos. O admissional na nova empresa segue pelo cronograma.",
        });
        return;
      }
      setPreview({ state: "loading" });
      const result = await previewAssignmentRiskChangeAction(employeeId, {
        gesId,
        jobRoleId,
      });
      if (!active) return;
      setPreview(
        result.ok
          ? {
              state: "ready",
              examRequired: result.data.examRequired,
              message: result.data.message,
            }
          : { state: "error", message: result.error.message },
      );
    })();
    return () => {
      active = false;
    };
  }, [employeeId, sameCompany, gesId, jobRoleId]);

  const tone =
    preview.state === "ready" && preview.examRequired
      ? "border-amber-200 bg-amber-50 text-amber-900"
      : "border-slate-200 bg-slate-50 text-slate-700";

  return (
    <div className="flex flex-col gap-3 sm:col-span-2">
      <TextField
        label="Data da mudança de lotação"
        name="assignmentEffectiveOn"
        type="date"
        defaultValue={today}
        error={error}
      />
      <div
        role="status"
        aria-live="polite"
        className={`rounded-lg border px-3 py-2 text-sm ${tone}`}
      >
        {preview.state === "loading" && "Comparando os riscos do GES/função…"}
        {preview.state === "error" &&
          `Não foi possível comparar os riscos agora (${preview.message}). A troca pode ser salva; a mudança fica para avaliação.`}
        {preview.state === "ready" && preview.message}
        {preview.state === "idle" && "A data registra a troca no histórico de lotação."}
      </div>
    </div>
  );
}
