"use client";

import Link from "next/link";
import type { FormEvent } from "react";

import {
  CUSTODY_TERM_NOTE_HINT,
  type CustodyTransferView,
} from "@/shared/domains/medicine/custody-transfer";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { openCustodyTransferAction } from "@/shared/server/actions/medicine/custody-transfers";

import { FormError, SelectField, SubmitButton, TextField } from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

const describe = pathDescriber({
  fields: {
    fromAssignmentId: "Designação",
    physicalArchiveNote: "Acervo físico",
    custodianNote: "Guarda dos prontuários",
  },
});
const fmt = (iso: string) => iso.split("-").reverse().join("/");

function ManualTermForm({
  companyId,
  withoutTerm,
}: {
  companyId: string;
  withoutTerm: { id: string; medicoName: string; startsOn: string; endsOn: string }[];
}) {
  const { pending, feedback, run } = useActionFeedback({ describe });
  return (
    <details className="border-border rounded-lg border p-3">
      <summary className="text-primary cursor-pointer text-sm font-semibold">
        Abrir termo de designação anterior
      </summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(
            () =>
              openCustodyTransferAction(companyId, {
                fromAssignmentId: fd.get("fromAssignmentId") ?? "",
                physicalArchiveNote: fd.get("physicalArchiveNote") ?? "",
                custodianNote: fd.get("custodianNote") ?? "",
              }),
            { slots: ["fromAssignmentId", "physicalArchiveNote", "custodianNote"] },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <SelectField
          label="Designação encerrada sem termo"
          name="fromAssignmentId"
          required
          emptyLabel="— selecione —"
          options={withoutTerm.map((a) => ({
            value: a.id,
            label: `${a.medicoName} · ${fmt(a.startsOn)} a ${fmt(a.endsOn)}`,
          }))}
          error={feedback.fields.fromAssignmentId}
        />
        <p role="note" className="text-text-subtle text-xs">
          {CUSTODY_TERM_NOTE_HINT}
        </p>
        <TextField
          label="Acervo físico em papel (opcional)"
          name="physicalArchiveNote"
          isFullWidth
          error={feedback.fields.physicalArchiveNote}
        />
        <TextField
          label="Guarda dos prontuários, se não houver sucessor (opcional)"
          name="custodianNote"
          isFullWidth
          error={feedback.fields.custodianNote}
        />
        <SubmitButton pending={pending} label="Abrir termo" />
      </form>
    </details>
  );
}

/**
 * Termos de transferência de prontuários da empresa (NOB-110, F6b; NR-7 7.6.1.2): contagens e
 * situação; a troca e o encerramento do coordenador abrem o termo. O owner abre à mão o termo de
 * designações encerradas antes da F6b.
 */
export function CustodyTransfersSection({
  companyId,
  items,
  loadError,
  withoutTerm,
  withoutTermError = null,
}: {
  companyId: string;
  items: CustodyTransferView[];
  loadError: string | null;
  /** `null` = a conta não abre termo manual (não é owner) ou a lista falhou. */
  withoutTerm:
    | { id: string; medicoName: string; startsOn: string; endsOn: string }[]
    | null;
  /** Falha ao carregar as designações sem termo (o termo manual fica indisponível). */
  withoutTermError?: string | null;
}) {
  return (
    <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
      <h2 className="text-text text-base font-semibold">
        Transferência de prontuários (NR-7 7.6.1.2)
      </h2>
      {loadError ? (
        <p role="alert" className="text-amber-900">
          Não foi possível carregar os termos de transferência: {loadError}
        </p>
      ) : !items.length ? (
        <p className="text-text-subtle">Nenhum termo de transferência.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((t) => (
            <li key={t.id}>
              <Link href={`/custody-transfers/${t.id}`} className="underline">
                Termo de {fmt(t.transferOn)}
              </Link>{" "}
              · {t.fromMedicoName} → {t.toMedicoName ?? "sem sucessor"} ·{" "}
              {t.counts.employees} trabalhador(es), {t.counts.exams} exame(s) ·{" "}
              <strong>{t.statusLabel}</strong>
            </li>
          ))}
        </ul>
      )}
      {withoutTermError ? (
        <p role="alert" className="text-amber-900">
          Não foi possível carregar as designações sem termo: {withoutTermError}
        </p>
      ) : null}
      {withoutTerm && withoutTerm.length ? (
        <ManualTermForm companyId={companyId} withoutTerm={withoutTerm} />
      ) : null}
    </section>
  );
}
