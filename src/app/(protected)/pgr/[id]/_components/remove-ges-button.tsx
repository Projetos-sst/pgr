"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { removeGesFromPgrAction } from "@/shared/server/actions/pgr/pgr-ges";

import { ConfirmModal } from "../../../_ui/confirm-modal";
import { compactDangerButtonClass } from "../../../_ui/row-actions";

function removedRisksText(riskCount: number): string {
  if (riskCount === 0) return "O GES deixa de aparecer no inventário e no documento.";
  if (riskCount === 1) {
    return "O risco deste GES deixa de aparecer no inventário e no documento.";
  }
  return `Os ${riskCount} riscos deste GES deixam de aparecer no inventário e no documento.`;
}

export function RemoveGesButton({
  pgrId,
  gesId,
  gesName,
  riskCount,
  onRemoved,
}: {
  pgrId: string;
  gesId: string;
  gesName: string;
  riskCount: number;
  onRemoved?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function openDialog() {
    setError(null);
    setOpen(true);
  }

  function confirmRemoval() {
    startTransition(async () => {
      const result = await removeGesFromPgrAction(pgrId, gesId);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setOpen(false);
      onRemoved?.();
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        aria-label={`Retirar "${gesName}" deste PGR`}
        className={compactDangerButtonClass}
      >
        Retirar GES deste PGR
      </button>
      <ConfirmModal
        open={open}
        title={`Retirar "${gesName}" deste PGR?`}
        description={`${removedRisksText(riskCount)} O GES e os riscos continuam no cadastro; só o vínculo com este PGR é removido.`}
        confirmLabel="Retirar GES"
        pending={pending}
        onConfirm={confirmRemoval}
        onCancel={() => setOpen(false)}
      >
        {error ? (
          <p role="alert" className="text-xs font-semibold text-red-600">
            {error}
          </p>
        ) : null}
      </ConfirmModal>
    </>
  );
}
