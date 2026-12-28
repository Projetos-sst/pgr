"use client";

import type { FormEvent } from "react";

import {
  ANALYTICAL_DIMENSION_LABELS,
  ANALYTICAL_DIMENSIONS,
  ON_DEMAND_FORECAST_TYPES,
  TRANSFERRED_RECORDS_LABELS,
  TRANSFERRED_RECORDS_STATUSES,
} from "@/shared/domains/medicine/analytical-report-v5";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { EXAM_TYPE_LABELS } from "@/shared/domains/pgr/health-exams";
import {
  generateAnalyticalReportAction,
  reviseAnalyticalReportAction,
} from "@/shared/server/actions/medicine/analytical-reports";

import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

const describeReportFormPath = pathDescriber({
  fields: {
    periodStart: "Início do período",
    periodEnd: "Fim do período",
    simplified: "Relatório simplificado",
    dimension: "Recorte",
    variationDiscussion: "Discussão sobre as variações",
    insufficiencyNote: "Informações insuficientes",
    workRelatedDiseaseNote: "Avaliação sobre doenças relacionadas ao trabalho",
    "transferredRecords.status": "Prontuários do médico anterior",
    "transferredRecords.note": "Prontuários do médico anterior — o que faltou",
    forecastEstimates: "Estimativas de exames sob demanda",
    revisionReason: "Motivo da retificação",
  },
  lists: {
    forecastEstimates: {
      item: "Estimativa",
      fields: { estimate: "número", note: "observação" },
    },
  },
});

const text = (fd: FormData, name: string) => (fd.get(name) as string | null) || undefined;

/**
 * Elaboração (ou retificação) do relatório pelo médico coordenador. Os números vêm do sistema; a
 * discussão, as notas e as estimativas de exames sob demanda são texto ou número do médico, sem
 * preenchimento automático. Estimativa vazia = sem estimativa ("sob demanda").
 */
export function ReportForm({
  companyId,
  suggested,
  hasPrevious,
  canSimplify,
  coordinatorChanged,
  revisionOf,
}: {
  companyId: string;
  suggested: { periodStart: string; periodEnd: string } | null;
  hasPrevious: boolean;
  canSimplify: boolean;
  /** Troca de médico responsável no período: a declaração dos prontuários é obrigatória. */
  coordinatorChanged?: boolean;
  /** Retificação da versão mais recente (sem período: vale o da versão substituída). */
  revisionOf?: { reportId: string; version: number } | null;
}) {
  const { pending, feedback, run } = useActionFeedback({
    describe: describeReportFormPath,
  });
  const fields = feedback.fields;
  const revision = revisionOf ?? null;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const estimates = ON_DEMAND_FORECAST_TYPES.flatMap((examType) => {
      const raw = (fd.get(`estimate-${examType}`) as string | null)?.trim();
      return raw ? [{ examType, estimate: Number(raw) }] : [];
    });
    const recordsStatus = text(fd, "transferredRecordsStatus");
    const body = {
      simplified: fd.get("simplified") === "on",
      dimension: text(fd, "dimension"),
      variationDiscussion: text(fd, "variationDiscussion"),
      insufficiencyNote: text(fd, "insufficiencyNote"),
      workRelatedDiseaseNote: text(fd, "workRelatedDiseaseNote"),
      transferredRecords: recordsStatus
        ? { status: recordsStatus, note: text(fd, "transferredRecordsNote") }
        : undefined,
      forecastEstimates: estimates.length ? estimates : undefined,
    };
    run(
      () =>
        revision
          ? reviseAnalyticalReportAction(companyId, revision.reportId, {
              ...body,
              revisionReason: fd.get("revisionReason"),
            })
          : generateAnalyticalReportAction(companyId, {
              ...body,
              periodStart: fd.get("periodStart"),
              periodEnd: fd.get("periodEnd"),
            }),
      {
        // Só os campos visíveis recebem o erro no próprio campo; os demais vão ao resumo.
        slots: [
          ...(revision ? ["revisionReason"] : ["periodStart", "periodEnd"]),
          "insufficiencyNote",
          "workRelatedDiseaseNote",
          ...(coordinatorChanged ? ["transferredRecords.note"] : []),
          ...(hasPrevious ? ["variationDiscussion"] : []),
        ],
      },
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      {revision ? (
        <TextAreaField
          label={`Motivo da retificação da versão ${revision.version} (mínimo de 10 caracteres)`}
          name="revisionReason"
          required
          error={fields.revisionReason}
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField
            label="Início do período"
            name="periodStart"
            type="date"
            defaultValue={suggested?.periodStart}
            required
            error={fields.periodStart}
          />
          <TextField
            label="Fim do período"
            name="periodEnd"
            type="date"
            defaultValue={suggested?.periodEnd}
            required
            error={fields.periodEnd}
          />
        </div>
      )}
      {revision ? (
        <p className="text-text-subtle text-xs">
          Recorte dos indicadores: o da versão substituída (uma dimensão por período).
        </p>
      ) : (
        <SelectField
          label="Recorte dos indicadores (uma dimensão por relatório)"
          name="dimension"
          defaultValue="ges"
          options={ANALYTICAL_DIMENSIONS.map((d) => ({
            value: d,
            label: ANALYTICAL_DIMENSION_LABELS[d],
          }))}
          error={fields.dimension}
        />
      )}
      {canSimplify ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="simplified" /> Relatório simplificado, só alíneas a
          e b (NR-7 7.6.6)
        </label>
      ) : null}
      {hasPrevious ? (
        <TextAreaField
          label="Discussão sobre as variações em relação ao relatório anterior (NR-7 7.6.2 f)"
          name="variationDiscussion"
          error={fields.variationDiscussion}
        />
      ) : null}
      {coordinatorChanged ? (
        <fieldset className="flex flex-col gap-2 rounded-lg border border-black/10 p-3">
          <legend className="px-1 text-sm font-semibold">
            Prontuários do médico anterior (NR-7 7.6.3 e 7.6.4) — obrigatório: houve troca
            de médico responsável no período
          </legend>
          <SelectField
            label="Situação dos prontuários"
            name="transferredRecordsStatus"
            required
            emptyLabel="Selecione"
            options={TRANSFERRED_RECORDS_STATUSES.map((s) => ({
              value: s,
              label: TRANSFERRED_RECORDS_LABELS[s],
            }))}
            error={fields["transferredRecords.status"]}
          />
          <TextAreaField
            label="O que faltou ou não foi recebido (obrigatório se não recebidos ou insuficientes)"
            name="transferredRecordsNote"
            error={fields["transferredRecords.note"]}
          />
        </fieldset>
      ) : null}
      <TextAreaField
        label="Avaliação do médico sobre doenças relacionadas ao trabalho (alínea d; texto livre, agregado, sem contagem gerada)"
        name="workRelatedDiseaseNote"
        error={fields.workRelatedDiseaseNote}
      />
      <fieldset className="flex flex-col gap-2 rounded-lg border border-black/10 p-3">
        <legend className="px-1 text-sm font-semibold">
          Exames sob demanda no período seguinte — estimativa do médico (opcional)
        </legend>
        <p className="text-text-subtle text-xs">
          O sistema não estima esses exames. Em branco, o relatório diz só “sob demanda”;
          com número, sai rotulado como estimativa do médico.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {ON_DEMAND_FORECAST_TYPES.map((type) => (
            <TextField
              key={type}
              label={EXAM_TYPE_LABELS[type]}
              name={`estimate-${type}`}
              type="number"
            />
          ))}
        </div>
      </fieldset>
      <TextAreaField
        label="Informações insuficientes ou prontuários não recebidos (NR-7 7.6.4), se houver"
        name="insufficiencyNote"
        error={fields.insufficiencyNote}
      />
      <SubmitButton
        pending={pending}
        label={revision ? "Gerar retificação" : "Elaborar prévia do relatório"}
      />
    </form>
  );
}
