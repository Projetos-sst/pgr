"use client";

import Link from "next/link";
import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";

import { AgentProgress } from "@/app/(protected)/_ui/agent-progress";
import { AiFilledBadge } from "@/app/(protected)/_ui/ai-review";
import { Button } from "@/app/(protected)/_ui/button";
import {
  FormError,
  SelectField,
  TextAreaField,
  TextField,
} from "@/app/(protected)/_ui/form";
import { Skeleton } from "@/app/(protected)/_ui/skeleton";
import {
  MAX_SUGGESTIONS,
  type KnownRisk,
  type RiskDraft,
  type RiskDraftField,
  type SelectedRisk,
} from "@/shared/domains/pgr/ai-risk-suggestion";
import { riskKey } from "@/shared/domains/pgr/risk-agent-catalog";
import {
  exposureTimeLabel,
  exposureTimeSchema,
  riskAgentTypeLabel,
  riskAgentTypeSchema,
} from "@/shared/domains/pgr/risks";

import { GES_DIRTY_HINT } from "./ges-edit-dirty";

export type ReviewCard = {
  id: number;
  values: RiskDraft;
  isAiFilled: boolean;
  filled: readonly RiskDraftField[];
};

export type CardErrors = { agentType?: string; description?: string };

export type MoreResult = { count: number; titles: readonly string[] };

const FIRST_GENERATION_STAGES = [
  "Enviando os dados do GES…",
  "Identificando os riscos…",
  "Preparando a revisão…",
];

const MORE_STAGES = [
  "Enviando os riscos da revisão…",
  "Procurando outros riscos…",
  "Preparando os cartões…",
];

const FIELD_LABELS: Record<RiskDraftField, string> = {
  agentType: "Grupo do agente",
  exposureTime: "Tempo de exposição",
  hazard: "Perigo",
  description: "Descrição",
  sources: "Fontes geradoras",
  propagation: "Meios de propagação",
  possibleInjuries: "Possíveis lesões",
};

const MANUAL_FILL_HINT =
  "Escolha o grupo e informe o perigo para a IA preencher o resto.";

const AGENT_TYPE_OPTIONS = riskAgentTypeSchema.options.map((value) => ({
  value,
  label: riskAgentTypeLabel(value),
}));

const EXPOSURE_TIME_OPTIONS = exposureTimeSchema.options.map((value) => ({
  value,
  label: exposureTimeLabel(value),
}));

const LIMIT_MESSAGE = `Limite de ${MAX_SUGGESTIONS} riscos por envio. Salve estes e adicione os outros em seguida.`;

const PSYCHOSOCIAL_MESSAGE =
  "Nenhum fator psicossocial foi sugerido. A NR-01 pede que esse grupo seja avaliado: se você observou algum, inclua.";

export function RiskReviewModal({
  cards,
  knownRisks,
  pendingRisks,
  cardErrors,
  cardMessages,
  fillingIds,
  firstGeneration,
  generatingMore,
  saving,
  dirty,
  escapeBlocked,
  error,
  moreResult,
  generatedEmpty,
  basisLine,
  focusCardId,
  showPsychosocial,
  onEdit,
  onRemove,
  onFillCard,
  onAdd,
  onAddPsychosocial,
  onSuggestMore,
  onRetryPending,
  onFillPendingByHand,
  onSave,
  onClose,
  onStop,
  onStopMore,
}: {
  cards: readonly ReviewCard[];
  knownRisks: readonly KnownRisk[];
  pendingRisks: readonly SelectedRisk[];
  cardErrors: Readonly<Record<number, CardErrors>>;
  cardMessages: Readonly<Record<number, string>>;
  fillingIds: readonly number[];
  firstGeneration: boolean;
  generatingMore: boolean;
  saving: boolean;
  dirty: boolean;
  escapeBlocked: boolean;
  error: string | null;
  moreResult: MoreResult | null;
  generatedEmpty: boolean;
  basisLine: string | null;
  focusCardId: number | null;
  showPsychosocial: boolean;
  onEdit: (id: number, field: RiskDraftField, value: string) => void;
  onRemove: (id: number) => void;
  onFillCard: (id: number) => void;
  onAdd: () => void;
  onAddPsychosocial: () => void;
  onSuggestMore: () => void;
  onRetryPending: () => void;
  onFillPendingByHand: (risk: SelectedRisk) => void;
  onSave: () => void;
  onClose: () => void;
  onStop: () => void;
  onStopMore: () => void;
}) {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const busy = firstGeneration || generatingMore || saving;
  const limitReached = cards.length >= MAX_SUGGESTIONS;
  const knownKeys = new Set(knownRisks.map((risk) => riskKey(risk)));
  const retryTooBig = cards.length + pendingRisks.length > MAX_SUGGESTIONS;

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    function onEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || escapeBlocked) return;
      if (firstGeneration) onStop();
      else if (generatingMore) onStopMore();
      else onClose();
    }
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [escapeBlocked, firstGeneration, generatingMore, onClose, onStop, onStopMore]);

  const noun = cards.length === 1 ? "risco" : "riscos";
  const saveLabel = `Salvar ${cards.length} ${noun} no GES`;
  const excess = cards.length + pendingRisks.length - MAX_SUGGESTIONS;
  const newTitles = moreResult?.titles.join(", ") ?? "";
  const dirtyLink = (
    <Link
      href="#ges-form"
      onClick={onClose}
      className="text-primary font-medium underline"
    >
      Salvar alterações do GES
    </Link>
  );

  return createPortal(
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-2 backdrop-blur-md sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="glass-card flex max-h-[92vh] w-full max-w-3xl flex-col gap-4 overflow-hidden bg-white/95 p-4 sm:p-5"
      >
        <header className="flex items-center justify-between gap-3">
          <h3
            id={titleId}
            ref={titleRef}
            tabIndex={-1}
            className="text-text text-lg font-semibold outline-none"
          >
            {firstGeneration
              ? "Gerando sugestões de riscos"
              : `Riscos para revisar (${cards.length})`}
          </h3>
          {firstGeneration ? (
            <Button label="Parar" variant="secondary" onClick={onStop} />
          ) : (
            <Button
              label="Fechar"
              variant="secondary"
              disabled={saving}
              onClick={onClose}
            />
          )}
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
          {firstGeneration ? <GeneratingState /> : null}

          {!firstGeneration && basisLine ? (
            <p className="text-text-muted text-sm">{basisLine}</p>
          ) : null}

          {!firstGeneration && showPsychosocial ? (
            <section
              role="status"
              className="glass-panel rounded-card flex flex-col gap-3 p-3"
            >
              <p className="text-text text-sm">{PSYCHOSOCIAL_MESSAGE}</p>
              <div>
                <Button
                  label="Incluir fator psicossocial"
                  variant="secondary"
                  disabled={busy || limitReached}
                  onClick={onAddPsychosocial}
                />
              </div>
            </section>
          ) : null}

          {!firstGeneration && pendingRisks.length > 0 ? (
            <section className="glass-panel rounded-card flex flex-col gap-3 p-3">
              <h4 className="text-text text-sm font-semibold">
                {`A IA não devolveu ${pendingRisks.length} dos riscos marcados`}
              </h4>
              <ul className="flex flex-col gap-2">
                {pendingRisks.map((risk) => (
                  <li
                    key={riskKey(risk)}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="text-text text-sm">
                      {`${risk.hazard} (${riskAgentTypeLabel(risk.agentType)})`}
                    </span>
                    <Button
                      label="Preencher à mão"
                      variant="secondary"
                      disabled={busy || limitReached}
                      onClick={() => onFillPendingByHand(risk)}
                    />
                  </li>
                ))}
              </ul>
              <div className="flex flex-col gap-2">
                <div>
                  <Button
                    label="Tentar de novo"
                    variant="secondary"
                    disabled={busy || dirty || retryTooBig}
                    onClick={onRetryPending}
                  />
                </div>
                {retryTooBig ? (
                  <p role="status" className="text-text-muted text-sm">
                    {`Remova ${plural(excess, "cartão", "cartões")} ou salve estes para tentar de novo. O limite é ${MAX_SUGGESTIONS} por envio.`}
                  </p>
                ) : null}
              </div>
            </section>
          ) : null}

          {!firstGeneration && cards.length === 0 ? (
            <p className="text-text-subtle text-sm">
              {generatedEmpty
                ? "A IA não achou riscos com o que o GES tem salvo. Descreva o processo e vincule as funções, salve o GES e gere de novo."
                : "Nenhum risco na revisão. Adicione um risco ou peça mais sugestões à IA."}
            </p>
          ) : null}

          {!firstGeneration
            ? cards.map((card, index) => (
                <RiskCard
                  key={card.id}
                  title={`Risco ${index + 1}`}
                  card={card}
                  duplicate={isKnown(card.values, knownKeys)}
                  errors={cardErrors[card.id]}
                  message={cardMessages[card.id]}
                  filling={fillingIds.includes(card.id)}
                  focus={focusCardId === card.id}
                  disabled={saving}
                  onEdit={onEdit}
                  onRemove={onRemove}
                  onFill={onFillCard}
                />
              ))
            : null}

          {firstGeneration ? null : (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  label="Adicionar risco"
                  variant="secondary"
                  disabled={busy || limitReached}
                  onClick={onAdd}
                />
                <Button
                  label="Sugerir mais"
                  variant="secondary"
                  pending={generatingMore}
                  pendingLabel="Procurando…"
                  disabled={busy || dirty || limitReached}
                  onClick={onSuggestMore}
                />
              </div>
              {generatingMore ? (
                <div className="flex flex-wrap items-center gap-3">
                  <AgentProgress stages={MORE_STAGES} className="min-w-48 flex-1" />
                  <Button label="Parar" variant="secondary" onClick={onStopMore} />
                </div>
              ) : null}
              {moreResult && moreResult.count > 0 ? (
                <p role="status" className="text-text-muted text-sm">
                  {`${plural(moreResult.count, "risco novo", "riscos novos")} no fim da lista: ${newTitles}`}
                </p>
              ) : null}
              {moreResult && moreResult.count === 0 ? (
                <p role="status" className="text-text-muted text-sm">
                  A IA não encontrou outro risco além dos que já estão neste GES.
                </p>
              ) : null}
              {limitReached ? (
                <p role="status" className="text-text-muted text-sm">
                  {LIMIT_MESSAGE}
                </p>
              ) : null}
            </div>
          )}
        </div>

        {dirty ? (
          <div role="status" className="flex flex-wrap items-center gap-x-3 text-sm">
            <p className="text-text-muted">{GES_DIRTY_HINT}</p>
            {dirtyLink}
          </div>
        ) : null}
        <FormError message={error} />

        {firstGeneration ? null : (
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-black/5 pt-3">
            <Button
              label={saveLabel}
              pending={saving}
              pendingLabel="Salvando…"
              disabled={busy || cards.length === 0}
              onClick={onSave}
            />
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function plural(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

function isKnown(values: RiskDraft, knownKeys: ReadonlySet<string>): boolean {
  if (values.agentType === "" || values.hazard.trim() === "") return false;
  return knownKeys.has(riskKey(values));
}

function GeneratingState() {
  return (
    <>
      <AgentProgress stages={FIRST_GENERATION_STAGES} />
      <p className="text-text-subtle text-xs">Leva até 20 s</p>
      <ul aria-hidden="true" className="flex flex-col gap-2 overflow-hidden">
        {[0, 1, 2].map((row) => (
          <li key={row} className="glass-panel rounded-card flex flex-col gap-2 p-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-3 w-2/3" />
          </li>
        ))}
      </ul>
    </>
  );
}

function RiskCard({
  title,
  card,
  duplicate,
  errors,
  message,
  filling,
  focus,
  disabled,
  onEdit,
  onRemove,
  onFill,
}: {
  title: string;
  card: ReviewCard;
  duplicate: boolean;
  errors: CardErrors | undefined;
  message: string | undefined;
  filling: boolean;
  focus: boolean;
  disabled: boolean;
  onEdit: (id: number, field: RiskDraftField, value: string) => void;
  onRemove: (id: number) => void;
  onFill: (id: number) => void;
}) {
  const { id, values, isAiFilled, filled } = card;
  const prefix = `risk-${id}`;
  const canFill = values.agentType !== "" && values.hazard.trim() !== "";
  const ref = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    if (!focus) return;
    const field = ref.current?.querySelector<HTMLSelectElement>(
      `[name="${prefix}-agentType"]`,
    );
    field?.focus();
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [focus, prefix]);

  return (
    <fieldset
      ref={ref}
      disabled={disabled}
      className="glass-panel rounded-card flex min-w-0 flex-col gap-3 p-3"
    >
      <legend className="sr-only">{title}</legend>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-text text-sm font-semibold">{title}</span>
          {isAiFilled && filled.length === 0 ? <AiFilledBadge /> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAiFilled ? null : (
            <Button
              label="Preencher com IA pgr-e"
              variant="secondary"
              pending={filling}
              pendingLabel="Preenchendo…"
              disabled={!canFill}
              onClick={() => onFill(id)}
            />
          )}
          <Button label="Remover" variant="secondary" onClick={() => onRemove(id)} />
        </div>
      </div>
      {isAiFilled || canFill ? null : (
        <p role="status" className="text-text-muted text-sm">
          {MANUAL_FILL_HINT}
        </p>
      )}
      {filled.length > 0 ? (
        <p role="status" className="text-text-muted text-sm">
          {`A IA preencheu: ${filled.map((field) => FIELD_LABELS[field]).join(", ")}`}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label="Grupo do agente"
          name={`${prefix}-agentType`}
          required
          value={values.agentType}
          onChange={(value) => onEdit(id, "agentType", value)}
          options={AGENT_TYPE_OPTIONS}
          error={errors?.agentType}
        />
        <TextField
          label="Perigo"
          name={`${prefix}-hazard`}
          value={values.hazard}
          onChange={(value) => onEdit(id, "hazard", value)}
        />
        <TextAreaField
          label="Descrição"
          name={`${prefix}-description`}
          required
          rows={3}
          value={values.description}
          onChange={(value) => onEdit(id, "description", value)}
          error={errors?.description}
        />
        <SelectField
          label="Tempo de exposição"
          name={`${prefix}-exposureTime`}
          value={values.exposureTime}
          onChange={(value) => onEdit(id, "exposureTime", value)}
          options={EXPOSURE_TIME_OPTIONS}
          emptyLabel="— não informado —"
        />
        <TextAreaField
          label="Fontes geradoras"
          name={`${prefix}-sources`}
          rows={2}
          isFullWidth={false}
          value={values.sources}
          onChange={(value) => onEdit(id, "sources", value)}
        />
        <TextAreaField
          label="Meios de propagação"
          name={`${prefix}-propagation`}
          rows={2}
          isFullWidth={false}
          value={values.propagation}
          onChange={(value) => onEdit(id, "propagation", value)}
        />
        <TextAreaField
          label="Possíveis lesões"
          name={`${prefix}-possibleInjuries`}
          rows={2}
          isFullWidth={false}
          value={values.possibleInjuries}
          onChange={(value) => onEdit(id, "possibleInjuries", value)}
        />
      </div>
      {duplicate ? (
        <p role="status" className="text-sm text-amber-700">
          {`Já existe neste GES: ${values.hazard.trim()}`}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="text-text-muted text-sm">
          {message}
        </p>
      ) : null}
    </fieldset>
  );
}
