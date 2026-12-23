"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { confirmErgonomicEvaluationAction } from "@/shared/server/actions/pgr/ergonomic-evaluations";
import { confirmRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import { PENDING_VALIDATION_LABEL } from "@/shared/domains/pgr/assessment-validation";

import { Button } from "./button";
import { rowActionClass } from "./row-actions";
import { StatusBadge } from "./status-badge";

const CONFIRM = {
  assessment: confirmRiskAssessmentAction,
  ergonomic: confirmErgonomicEvaluationAction,
};

const IMMEDIATE_ACTION_FIELDS = new Set([
  "activityInProgress",
  "immediateAction",
  "immediateActionDescription",
]);

type Refusal = { message: string; details: string[]; fixHref: string | null };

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
  const [error, setError] = useState<Refusal | null>(null);

  if (!pending) return null;

  function confirm() {
    setError(null);
    startTransition(async () => {
      const result = await CONFIRM[kind](riskId, id);
      if (!result.ok) {
        const fields = Object.entries(result.error.fields ?? {});
        const missingAction = fields.some(([field]) =>
          IMMEDIATE_ACTION_FIELDS.has(field),
        );
        setError({
          message: result.error.message,
          details: fields.map(([, detail]) => detail),
          fixHref:
            kind === "assessment" && missingAction
              ? `/risks/${riskId}/assessments/${id}/edit`
              : null,
        });
        return;
      }
      router.refresh();
    });
  }

  const alert = error ? (
    <span role="alert" className="flex flex-col gap-0.5 text-xs text-red-700">
      <span>{error.message}</span>
      {error.details.map((detail) => (
        <span key={detail}>{detail}</span>
      ))}
      {error.fixHref ? (
        <Link href={error.fixHref} className="w-fit font-semibold underline">
          Preencher a providência
        </Link>
      ) : null}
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
      <StatusBadge tone="amber">{PENDING_VALIDATION_LABEL}</StatusBadge>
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
