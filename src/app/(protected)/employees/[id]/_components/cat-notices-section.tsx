"use client";

import Link from "next/link";
import type { FormEvent } from "react";

import {
  CAT_EVENT_LABELS,
  type CatEventKind,
  type CatNoticeView,
} from "@/shared/domains/medicine/cat-notice";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { recordCatNoticeEventAction } from "@/shared/server/actions/medicine/cat-notices";

import { FormError, SelectField, SubmitButton, TextAreaField } from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

const describe = pathDescriber({
  fields: { kind: "Desfecho", accidentId: "Acidente/CAT", note: "Motivo" },
});
const fmt = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

const STATUS_TONE: Record<CatNoticeView["status"], string> = {
  pending_employer: "bg-amber-50 text-amber-900",
  cat_registered: "bg-emerald-50 text-emerald-900",
  not_issued: "bg-slate-50 text-slate-800",
  cancelled: "bg-slate-50 text-slate-800",
};

function EventForm({
  notice,
  kind,
  accidents,
  accidentsFailed,
}: {
  notice: CatNoticeView;
  kind: CatEventKind;
  accidents: { id: string; label: string }[];
  accidentsFailed: boolean;
}) {
  const { pending, feedback, run } = useActionFeedback({ describe });
  return (
    <details className="border-border rounded-lg border p-3">
      <summary className="text-primary cursor-pointer text-sm font-semibold">
        {CAT_EVENT_LABELS[kind]}
      </summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const note = String(fd.get("note") ?? "").trim();
          run(
            () =>
              recordCatNoticeEventAction(notice.id, {
                kind,
                ...(kind === "cat_registered"
                  ? { accidentId: fd.get("accidentId") ?? undefined }
                  : {}),
                ...(note ? { note } : {}),
              }),
            { slots: ["accidentId", "note"] },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        {kind === "cat_registered" ? (
          accidents.length ? (
            <SelectField
              label="Acidente/doença registrado com a CAT (mesmo trabalhador)"
              name="accidentId"
              required
              emptyLabel="— selecione —"
              options={accidents.map((a) => ({ value: a.id, label: a.label }))}
              error={feedback.fields.accidentId}
            />
          ) : accidentsFailed ? null : (
            <p role="note" className="text-text-subtle">
              Nenhum acidente registrado para este trabalhador.{" "}
              <Link href="/incidents/new" className="underline">
                Registrar o acidente com a CAT
              </Link>{" "}
              e voltar aqui.
            </p>
          )
        ) : null}
        <TextAreaField
          label={
            kind === "not_issued"
              ? "Motivo de não emitir (mínimo 10 caracteres, sem dado clínico)"
              : "Nota (opcional, sem dado clínico)"
          }
          name="note"
          required={kind === "not_issued"}
          rows={2}
          isFullWidth
          error={feedback.fields.note}
        />
        <SubmitButton
          pending={pending}
          label="Registrar"
          disabled={kind === "cat_registered" && !accidents.length}
        />
      </form>
    </details>
  );
}

/**
 * Indicações de CAT do médico (NOB-110, F6b, lacuna 10). Natureza, data e as indicações de
 * afastamento e de INSS; sem CID e sem diagnóstico. A equipe registra o desfecho (a CAT em si é
 * emitida fora do sistema e registrada em Incidentes); o médico autor pode cancelar.
 */
export function CatNoticesSection({
  items,
  loadError,
  accidents,
  accidentsError = null,
}: {
  items: CatNoticeView[];
  loadError: string | null;
  accidents: { id: string; label: string }[];
  /** Falha ao carregar os acidentes do trabalhador: o registro da CAT fica indisponível. */
  accidentsError?: string | null;
}) {
  return (
    <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
      <h2 className="text-text text-base font-semibold">Indicações de CAT do médico</h2>
      {accidentsError ? (
        <p role="alert" className="text-amber-900">
          Não foi possível carregar os acidentes do trabalhador: {accidentsError}
        </p>
      ) : null}
      {loadError ? (
        <p role="alert" className="text-amber-900">
          Não foi possível carregar as indicações de CAT: {loadError}
        </p>
      ) : !items.length ? (
        <p className="text-text-subtle">Nenhuma indicação de CAT.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((n) => (
            <li
              key={n.id}
              className="border-border flex flex-col gap-2 rounded-lg border p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{n.natureLabel}</span>
                <span>· evento em {fmt(n.eventOn)}</span>
                <span className={`rounded px-2 py-0.5 text-xs ${STATUS_TONE[n.status]}`}>
                  {n.statusLabel}
                </span>
              </div>
              <p className="text-text-subtle">
                Indicada por {n.authorName ?? "médico"} em {fmt(n.createdAt)} ·
                afastamento: {n.leaveRecommended ? "indicado" : "não indicado"} · INSS:{" "}
                {n.socialSecurityReferralRecommended ? "indicado" : "não indicado"}
              </p>
              {n.note ? <p>{n.note}</p> : null}
              {n.event ? (
                <p className="text-text-subtle">
                  {n.event.label} em {fmt(n.event.recordedAt)}
                  {n.event.note ? `: ${n.event.note}` : ""}
                  {n.event.accidentId ? (
                    <>
                      {" "}
                      ·{" "}
                      <Link
                        href={`/incidents/${n.event.accidentId}`}
                        className="underline"
                      >
                        ver acidente
                      </Link>
                    </>
                  ) : null}
                </p>
              ) : null}
              {n.availableEvents.map((kind) => (
                <EventForm
                  key={kind}
                  notice={n}
                  kind={kind}
                  accidents={accidents}
                  accidentsFailed={!!accidentsError}
                />
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
