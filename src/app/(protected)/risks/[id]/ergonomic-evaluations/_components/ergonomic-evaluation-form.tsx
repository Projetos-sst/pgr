"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

import {
  AiFillButton,
  AiFilledBadge,
  AiSaveConfirm,
  useAiGenerateWarning,
} from "@/app/(protected)/_ui/ai-review";
import {
  applyErgonomicFill,
  emptyErgonomicDraft,
  hasEmptyErgonomicField,
  type ErgonomicDraft,
  type ErgonomicFillField,
  type ErgonomicFillResult,
} from "@/shared/domains/pgr/ai-ergonomic-evaluation-fill";
import { aiFillErrorMessage } from "@/shared/domains/platform/ai-review";
import { fillErgonomicEvaluationAction } from "@/shared/server/actions/pgr/ai-ergonomic-evaluation-fill";
import {
  AET_DOC_TYPE,
  ERGONOMIC_ADEQUACIES,
  ERGONOMIC_DIMENSION_GROUPS,
  ERGONOMIC_METHOD_SUGGESTIONS,
  ergonomicAdequacyLabel,
  ergonomicDimensionLabel,
  ergonomicDimensionNotesKey,
  formatCampaignPeriod,
  type ErgonomicDimension,
  type ErgonomicEvaluationInput,
} from "@/shared/domains/pgr/ergonomics";
import {
  createErgonomicEvaluationAction,
  updateErgonomicEvaluationAction,
} from "@/shared/server/actions/pgr/ergonomic-evaluations";
import type { ActionError } from "@/shared/server/result";

import {
  CancelLink,
  FieldError,
  FormActions,
  FormError,
  FormSection,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../../_ui/form";
import { OptionsLoadError } from "../../../../_ui/options-load-error";

const ADEQUACY_OPTIONS = ERGONOMIC_ADEQUACIES.map((value) => ({
  value,
  label: ergonomicAdequacyLabel(value),
}));

export type LinkableCampaign = {
  id: string;
  name: string;
  startsAt: string | null;
  endsAt: string | null;
};

export type ErgonomicEvaluationFormInitial = {
  assessedAt: string;
  responsible?: string | null;
  method?: string | null;
  notes?: string | null;
  psychosocialCampaignId?: string | null;
} & Partial<Record<ErgonomicDimension | `${ErgonomicDimension}Notes`, string | null>>;

function fillSummary({ filled, hints }: ErgonomicFillResult): string {
  const hintCount = Object.keys(hints).length;
  const tips =
    hintCount > 0
      ? ` Em ${hintCount} dimensão(ões) sem fator escrito no risco ela deixou só a dica do que observar, que não é salva.`
      : "";
  if (filled.length === 0) return `A IA pgr-e não preencheu nenhum campo vazio.${tips}`;
  return `A IA pgr-e preencheu ${filled.length} campo(s), marcados abaixo. Revise antes de salvar.${tips}`;
}

function campaignOption(campaign: LinkableCampaign) {
  const period = formatCampaignPeriod(campaign.startsAt, campaign.endsAt);
  return {
    value: campaign.id,
    label: period ? `${campaign.name} (${period})` : campaign.name,
  };
}

/**
 * Formulário da avaliação ergonômica (NR-17, issue #40). Cartões por tema no wrapper
 * central de 940px — o mesmo vocabulário visual dos formulários corrigidos no Lote 2.
 *
 * Cada dimensão é adequação (select de três estados) + observação livre. Não há
 * conclusão geral: deixar em branco significa "não avaliado", e o documento imprime
 * exatamente isso.
 */
export function ErgonomicEvaluationForm({
  riskId,
  evaluationId,
  initial,
  campaigns,
  campaignsFailed = false,
  returnLabel,
}: {
  riskId: string;
  evaluationId?: string;
  initial: ErgonomicEvaluationFormInitial;
  /** Campanhas psicossociais encerradas da mesma unidade — pode vir vazio. */
  campaigns: LinkableCampaign[];
  /**
   * A leitura das campanhas falhou (F8 · P11): avisa em vez de dizer "nenhuma campanha" e
   * mantém o vínculo já gravado no envio (o seletor desabilitado não iria no FormData).
   */
  campaignsFailed?: boolean;
  /** Rótulo curto do risco, usado no retorno do upload da AET. */
  returnLabel: string;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [filling, startFill] = useTransition();
  const [{ draft, aiFilled, guidance, fillStatus }, setFields] = useState<{
    draft: ErgonomicDraft;
    aiFilled: ReadonlySet<ErgonomicFillField>;
    guidance: Pick<ErgonomicFillResult, "hints" | "evidence">;
    fillStatus: string | null;
  }>(() => ({
    draft: emptyErgonomicDraft(initial),
    aiFilled: new Set(),
    guidance: { hints: {}, evidence: {} },
    fillStatus: null,
  }));
  const [pendingInput, setPendingInput] = useState<ErgonomicEvaluationInput | null>(null);
  const canFill = hasEmptyErgonomicField(draft);

  const listPath = `/risks/${riskId}/ergonomic-evaluations`;
  const aetHref =
    `/documents/new?relatedEntityType=risk&relatedEntityId=${riskId}` +
    `&docType=${encodeURIComponent(AET_DOC_TYPE)}` +
    `&returnTo=${encodeURIComponent(listPath)}` +
    `&returnLabel=${encodeURIComponent(returnLabel)}`;

  function editField(field: ErgonomicFillField, value: string) {
    setFields((prev) => ({
      ...prev,
      draft: { ...prev.draft, [field]: value },
      aiFilled: new Set([...prev.aiFilled].filter((f) => f !== field)),
    }));
  }

  function fill() {
    setFormError(null);
    setFields((prev) => ({ ...prev, fillStatus: null }));
    startFill(async () => {
      const result = await fillErgonomicEvaluationAction(riskId);
      if (!result.ok) {
        setFormError(aiFillErrorMessage(result.error));
        return;
      }
      const evaluation = result.data.evaluation;
      if (!evaluation) {
        setFormError(
          "A IA pgr-e não conseguiu preencher esta avaliação. Detalhe melhor o risco, o GES e as funções ou preencha manualmente.",
        );
        return;
      }
      setFields((prev) => {
        const applied = applyErgonomicFill(prev.draft, evaluation);
        return {
          draft: applied.draft,
          aiFilled: new Set([...prev.aiFilled, ...applied.filled]),
          guidance: { hints: applied.hints, evidence: applied.evidence },
          fillStatus: fillSummary(applied),
        };
      });
    });
  }

  const warning = useAiGenerateWarning(fill);

  function aiBadge(field: ErgonomicFillField) {
    return aiFilled.has(field) ? <AiFilledBadge className="mt-1.5" /> : null;
  }

  function applyError(error: ActionError) {
    setErrors(error.fields ?? {});
    setFormError(error.fields ? null : error.message);
  }

  function save(input: ErgonomicEvaluationInput) {
    startTransition(async () => {
      const result = evaluationId
        ? await updateErgonomicEvaluationAction(riskId, evaluationId, input)
        : await createErgonomicEvaluationAction(riskId, input);
      if (result.ok) {
        router.push(listPath);
        router.refresh();
        return;
      }
      setPendingInput(null);
      applyError(result.error);
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const read = (name: string) => String(fd.get(name) ?? "");
    const input: ErgonomicEvaluationInput = {
      ...draft,
      assessedAt: read("assessedAt"),
      responsible: read("responsible"),
      psychosocialCampaignId: read("psychosocialCampaignId"),
    };
    if (aiFilled.size > 0) {
      setPendingInput(input);
      return;
    }
    save(input);
  }

  return (
    <form onSubmit={handleSubmit} className="flex w-full flex-col gap-[22px]">
      <FormError message={formError} fields={errors} focusOnError pending={pending} />

      <div className="glass-panel rounded-card flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-text-muted text-sm">
          {canFill
            ? "A IA pgr-e sugere o método, marca como Inadequado só a dimensão cujo fator está escrito no risco (e mostra o trecho) e indica o que observar nas demais. Marcar uma dimensão como Adequado fica com quem avalia o posto."
            : "Todos os campos que a IA pgr-e preenche já têm conteúdo. Ela não sobrescreve o que foi informado."}
        </p>
        <AiFillButton
          onClick={warning.request}
          pending={filling}
          disabled={pending || !canFill}
        />
        {fillStatus ? (
          <p aria-live="polite" className="text-text w-full text-sm">
            {fillStatus}
          </p>
        ) : null}
      </div>

      <FormSection title="Identificação da avaliação">
        <TextField
          label="Data da avaliação"
          name="assessedAt"
          type="date"
          required
          defaultValue={initial.assessedAt}
          error={errors.assessedAt}
        />
        <TextField
          label="Responsável pela avaliação"
          name="responsible"
          placeholder="Nome do profissional que realizou a avaliação"
          defaultValue={initial.responsible ?? ""}
          error={errors.responsible}
        />
        <div className="sm:col-span-full">
          <TextField
            label="Método / instrumento"
            name="method"
            suggestions={ERGONOMIC_METHOD_SUGGESTIONS}
            placeholder="Ex.: AEP — inspeção do posto de trabalho"
            value={draft.method ?? ""}
            onChange={(value) => editField("method", value)}
            error={errors.method}
            isFullWidth
          />
          {aiBadge("method")}
        </div>
        <SelectField
          label="Campanha psicossocial vinculada (opcional)"
          name="psychosocialCampaignId"
          defaultValue={initial.psychosocialCampaignId ?? ""}
          options={campaigns.map(campaignOption)}
          emptyLabel="— sem campanha vinculada —"
          disabled={campaigns.length === 0}
          error={errors.psychosocialCampaignId}
          isFullWidth
        />
        {campaignsFailed ? (
          <div className="sm:col-span-full">
            <OptionsLoadError results={[["as campanhas psicossociais", { ok: false }]]} />
            <input
              type="hidden"
              name="psychosocialCampaignId"
              value={initial.psychosocialCampaignId ?? ""}
            />
          </div>
        ) : (
          <p className="text-text-subtle text-xs sm:col-span-full">
            {campaigns.length === 0
              ? "Nenhuma campanha psicossocial encerrada nesta unidade. O vínculo é opcional — a avaliação continua válida sem ele."
              : "Ao vincular, o PGR mostra apenas o resultado agregado da campanha (período, nº de respostas e fatores derivados). Nenhuma resposta individual é exibida e o sistema não calcula escore COPSOQ."}
          </p>
        )}
      </FormSection>

      {ERGONOMIC_DIMENSION_GROUPS.map((group) => (
        <FormSection key={group.title} title={group.title}>
          {group.dimensions.map((dimension) => (
            <div key={dimension} className="contents">
              <div>
                <SelectField
                  label={ergonomicDimensionLabel(dimension)}
                  name={dimension}
                  value={draft[dimension] ?? ""}
                  onChange={(value) => editField(dimension, value)}
                  options={ADEQUACY_OPTIONS}
                  emptyLabel="— não avaliado —"
                  error={errors[dimension]}
                />
                {aiBadge(dimension)}
                {aiFilled.has(dimension) && guidance.evidence[dimension] ? (
                  <p className="text-text-muted mt-1 text-xs">
                    Trecho do risco: “{guidance.evidence[dimension]}”
                  </p>
                ) : null}
              </div>
              <div>
                <TextAreaField
                  label={`Observação — ${ergonomicDimensionLabel(dimension).toLowerCase()}`}
                  name={ergonomicDimensionNotesKey(dimension)}
                  rows={2}
                  value={draft[ergonomicDimensionNotesKey(dimension)] ?? ""}
                  onChange={(value) =>
                    editField(ergonomicDimensionNotesKey(dimension), value)
                  }
                  error={errors[ergonomicDimensionNotesKey(dimension)]}
                  isFullWidth={false}
                  autoGrow
                />
                {aiBadge(ergonomicDimensionNotesKey(dimension))}
                {guidance.hints[dimension] &&
                !draft[ergonomicDimensionNotesKey(dimension)] ? (
                  <p className="text-text-muted mt-1 text-xs">
                    O que observar (IA pgr-e, não é salvo): {guidance.hints[dimension]}
                  </p>
                ) : null}
              </div>
            </div>
          ))}
        </FormSection>
      ))}

      <FormSection title="Observações gerais" columns={1}>
        <div>
          <TextAreaField
            label="Observações"
            name="notes"
            rows={4}
            placeholder="Contexto da avaliação, recomendações e demais anotações do profissional."
            value={draft.notes ?? ""}
            onChange={(value) => editField("notes", value)}
            error={errors.notes}
            autoGrow
          />
          {aiBadge("notes")}
        </div>
        <p className="text-text-subtle text-xs">
          A <strong>AET</strong> (análise ergonômica do trabalho) é um laudo: anexe o
          arquivo ao risco pelo acervo de documentos, que já versiona e mantém o
          histórico.{" "}
          <Link href={aetHref} className="text-primary font-semibold hover:underline">
            Anexar laudo (AET)
          </Link>
        </p>
      </FormSection>

      <FieldError message={errors._} />
      <FormActions>
        <CancelLink href={listPath} />
        <SubmitButton
          pending={pending}
          label={evaluationId ? "Salvar alterações" : "Criar avaliação"}
        />
      </FormActions>

      {warning.modal}
      <AiSaveConfirm
        open={pendingInput !== null}
        pending={pending}
        onConfirm={() => pendingInput && save(pendingInput)}
        onCancel={() => setPendingInput(null)}
      />
    </form>
  );
}
