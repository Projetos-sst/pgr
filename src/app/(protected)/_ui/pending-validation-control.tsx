"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { confirmErgonomicEvaluationAction } from "@/shared/server/actions/pgr/ergonomic-evaluations";
import { confirmRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";

import { Button } from "./button";
import { rowActionClass } from "./row-actions";
import { StatusBadge } from "./status-badge";

const CONFIRM = {
  assessment: confirmRiskAssessmentAction,
  ergonomic: confirmErgonomicEvaluationAction,
};

export function PendingValidationControl({
  kind,
  riskId,
  id,
  pending,
  placement = "inline",
}: {
  kind: keyof typeof CONFIRM;
  riskId: string;
  id: string;
  pending: boolean;
  placement?: "inline" | "row";
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (!pending) return null;

  function confirm() {
    setError(null);
    startTransition(async () => {
      const result = await CONFIRM[kind](riskId, id);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      router.refresh();
    });
  }

  const alert = error ? (
    <span role="alert" className="text-xs text-red-700">
      {error}
    </span>
  ) : null;

  if (placement === "row") {
    return (
      <>
        {alert}
        <button
          type="button"
          aria-label="Confirmar avaliação"
          title="Confirmar avaliação"
          disabled={isPending}
          onClick={confirm}
          className={`${rowActionClass} disabled:opacity-50`}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </button>
      </>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <StatusBadge tone="amber">Pendente de validação</StatusBadge>
      <Button
        label="Confirmar avaliação"
        pendingLabel="Confirmando…"
        variant="secondary"
        pending={isPending}
        onClick={confirm}
      />
      {alert}
    </span>
  );
}
