"use client";

import { useState, type FormEvent } from "react";

import { eventStatusLabel } from "@/shared/domains/esocial/events";
import {
  AUDIOMETRY_ORDER_LABELS,
  type AudiometryOrder,
  type S2220Problem,
} from "@/shared/domains/esocial/s2220";
import { generateS2220FromSignedAsoAction } from "@/shared/server/actions/esocial/s2220";

import { FormError, SelectField } from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

export type S2220AudiometryOption = { procedureId: string; label: string };

export type S2220CurrentView = {
  eventId: string;
  status: string;
  schemaVersion: string | null;
  problems: S2220Problem[];
  updatedAt: string;
} | null;

type Generated = {
  xml: string;
  schemaVersion: string | null;
  problems: S2220Problem[];
  eventId: string | null;
};

/**
 * S-2220 a partir do ASO assinado vigente (NOB-140): gera o XML, valida no XSD oficial e grava o
 * rascunho do evento. Nada é assinado nem transmitido ao eSocial. Só pede a ordem de cada
 * audiometria (inicial/sequencial), que o sistema não guarda; o resto vem do cadastro e do ASO.
 */
export function S2220Panel({
  examId,
  signedId,
  audiometries,
  current,
}: {
  examId: string;
  signedId: string;
  audiometries: S2220AudiometryOption[];
  current: S2220CurrentView;
}) {
  const { pending, feedback, run } = useActionFeedback();
  const [orders, setOrders] = useState<Record<string, string>>({});
  const [generated, setGenerated] = useState<Generated | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const audiometryOrders = audiometries
      .filter((a) => orders[a.procedureId])
      .map((a) => ({
        procedureId: a.procedureId,
        order: orders[a.procedureId] as AudiometryOrder,
      }));
    run(() => generateS2220FromSignedAsoAction(examId, signedId, { audiometryOrders }), {
      onOk: (result) => setGenerated(result.data),
    });
  }

  const shown = generated ?? null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
      <h3 className="text-text text-sm font-semibold">
        eSocial S-2220 (sem transmissão)
      </h3>
      <p className="text-text-subtle text-xs">
        Gera o XML do evento de monitoramento da saúde a partir deste ASO assinado, valida
        no esquema oficial e grava como rascunho no módulo eSocial. O XML não é assinado
        nem enviado ao governo. Só entram os campos do S-2220: nada de observação clínica.
      </p>
      {current ? (
        <p className="text-text-subtle text-xs" role="status">
          Evento atual: {eventStatusLabel(current.status)} · atualizado em{" "}
          {new Date(current.updatedAt).toLocaleString("pt-BR")}
          {current.schemaVersion ? ` · ${current.schemaVersion}` : ""}
          {current.problems.length
            ? ` · ${current.problems.length} erro(s) no XSD vigente`
            : " · válido no XSD vigente"}
        </p>
      ) : null}
      <form onSubmit={onSubmit} className="flex flex-col gap-2">
        {audiometries.map((a) => (
          <SelectField
            key={a.procedureId}
            label={`${a.label}: ordem do exame (ordExame)`}
            name={`audiometry-${a.procedureId}`}
            value={orders[a.procedureId] ?? ""}
            onChange={(value) =>
              setOrders((prev) => ({ ...prev, [a.procedureId]: value }))
            }
            options={Object.entries(AUDIOMETRY_ORDER_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        ))}
        <div>
          <button
            type="submit"
            disabled={pending}
            className="btn-primary rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
          >
            {pending ? "Gerando…" : "Gerar S-2220 (sem transmissão)"}
          </button>
        </div>
        <FormError message={feedback.formError} details={feedback.details} />
      </form>
      {shown ? (
        <div className="flex flex-col gap-2 text-xs">
          {shown.problems.length ? (
            <div role="alert" className="rounded-lg bg-amber-50 p-2 text-amber-900">
              <p className="font-semibold">
                O XML não passou no esquema {shown.schemaVersion}: nada foi gravado.
              </p>
              <ul className="list-disc pl-5">
                {shown.problems.map((p) => (
                  <li key={p.code}>{p.message}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p role="status" className="rounded-lg bg-emerald-50 p-2 text-emerald-900">
              Rascunho gravado e válido no esquema {shown.schemaVersion} (falta só a
              assinatura digital, aplicada no envio).
            </p>
          )}
          <pre className="max-h-64 overflow-auto rounded-lg bg-slate-50 p-2 break-all whitespace-pre-wrap">
            {shown.xml}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
