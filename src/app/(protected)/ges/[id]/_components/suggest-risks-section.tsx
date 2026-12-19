"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import {
  AiFillButton,
  AiSaveConfirm,
  useAiGenerateWarning,
} from "@/app/(protected)/_ui/ai-review";
import { Button } from "@/app/(protected)/_ui/button";
import { ConfirmModal } from "@/app/(protected)/_ui/confirm-modal";
import { FormError } from "@/app/(protected)/_ui/form";
import { PrimaryLink } from "@/app/(protected)/_ui/list";
import { withReturnTo } from "@/app/(protected)/_ui/return-to";
import {
  acceptSuggestedRisks,
  fillRisk,
  suggestRisks,
} from "@/shared/server/actions/pgr/ai-risk-suggestion";
import {
  MAX_SUGGESTIONS,
  applyRiskFill,
  dropKnownRisks,
  toRiskDraft,
  type KnownRisk,
  type RiskDraft,
  type RiskDraftField,
  type SelectedRisk,
} from "@/shared/domains/pgr/ai-risk-suggestion";
import { riskKey } from "@/shared/domains/pgr/risk-agent-catalog";
import { riskAgentTypeSchema } from "@/shared/domains/pgr/risks";
import { aiFillErrorMessage } from "@/shared/domains/platform/ai-review";

import { GES_DIRTY_HINT, useGesEditDirty } from "./ges-edit-dirty";
import { RiskPicker } from "./risk-picker";
import {
  RiskReviewModal,
  plural,
  type CardErrors,
  type MoreResult,
  type ReviewCard,
} from "./risk-review-modal";

const EMPTY_DRAFT: RiskDraft = {
  agentType: "",
  exposureTime: "",
  hazard: "",
  description: "",
  sources: "",
  propagation: "",
  possibleInjuries: "",
};

const PSYCHOSOCIAL = "psychosocial";

type Generation = "first" | "more" | null;

type SavedNotice = { created: number; titles: string[]; pendingNames: string[] };

export type GesContextSummary = {
  hasProcessDescription: boolean;
  environmentFilled: number;
  roleCount?: number;
};

const ENVIRONMENT_FIELD_COUNT = 7;

const TITLE_MAX = 60;

function cardTitle(values: RiskDraft): string {
  const title = values.hazard.trim() || values.description.trim();
  return title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1).trimEnd()}…` : title;
}

function basisLine(marked: number, context: GesContextSummary): string {
  if (marked > 0) {
    return marked === 1
      ? "A IA detalhou o risco marcado."
      : `A IA detalhou os ${marked} riscos marcados.`;
  }
  const process = context.hasProcessDescription
    ? "descrição do processo"
    : "sem descrição do processo";
  const roles =
    context.roleCount === undefined
      ? ""
      : ` e ${plural(context.roleCount, "função", "funções")}`;
  return `A IA usou o GES salvo: ${process}, ${context.environmentFilled} de ${ENVIRONMENT_FIELD_COUNT} campos do ambiente${roles}.`;
}

export function SuggestRisksSection({
  gesId,
  knownRisks,
  context,
  pendingAnalysis = 0,
  returnTo,
}: {
  gesId: string;
  knownRisks: readonly KnownRisk[];
  context: GesContextSummary;
  pendingAnalysis?: number;
  returnTo?: string;
}) {
  const analyzeHref = withReturnTo(`/ges/${gesId}/analyze`, returnTo ?? null);
  const router = useRouter();
  const { dirty } = useGesEditDirty();
  const nextId = useRef(0);
  const epoch = useRef(0);
  const moreRun = useRef(0);
  const [open, setOpen] = useState(false);
  const [cards, setCards] = useState<ReviewCard[]>([]);
  const [selected, setSelected] = useState<SelectedRisk[]>([]);
  const [pendingRisks, setPendingRisks] = useState<SelectedRisk[]>([]);
  const [generation, setGeneration] = useState<Generation>(null);
  const [saving, setSaving] = useState(false);
  const [hasGenerated, setHasGenerated] = useState(false);
  const [psychosocialSeen, setPsychosocialSeen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreResult, setMoreResult] = useState<MoreResult | null>(null);
  const [generatedEmpty, setGeneratedEmpty] = useState(false);
  const [generatedMarked, setGeneratedMarked] = useState(0);
  const [focusCardId, setFocusCardId] = useState<number | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const [notice, setNotice] = useState<SavedNotice | null>(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [cardErrors, setCardErrors] = useState<Record<number, CardErrors>>({});
  const [cardMessages, setCardMessages] = useState<Record<number, string>>({});
  const [fillingIds, setFillingIds] = useState<number[]>([]);

  const hasDraft = cards.length > 0;
  const showPsychosocial =
    hasGenerated &&
    !psychosocialSeen &&
    !cards.some((card) => card.values.agentType === PSYCHOSOCIAL) &&
    !pendingRisks.some((risk) => risk.agentType === PSYCHOSOCIAL);

  function makeCard(values: Partial<RiskDraft>, isAiFilled: boolean): ReviewCard {
    const id = nextId.current;
    nextId.current += 1;
    return { id, values: { ...EMPTY_DRAFT, ...values }, isAiFilled, filled: [] };
  }

  function resetDraft() {
    setCards([]);
    setPendingRisks([]);
    setHasGenerated(false);
    setPsychosocialSeen(false);
    setCardErrors({});
    setCardMessages({});
    setFillingIds([]);
    setMoreResult(null);
    setGeneratedEmpty(false);
    setFocusCardId(null);
    setGeneration(null);
    setError(null);
  }

  async function generate() {
    epoch.current += 1;
    moreRun.current += 1;
    const mine = epoch.current;
    resetDraft();
    setNotice(null);
    setDiscarded(false);
    setOpen(true);
    setGeneration("first");
    const result = await suggestRisks(gesId, { selected, drafts: [] });
    if (mine !== epoch.current) return;
    setGeneration(null);
    if (!result.ok) {
      setOpen(false);
      setError(aiFillErrorMessage(result.error));
      return;
    }
    setCards(result.data.suggestions.map((s) => makeCard(toRiskDraft(s), true)));
    setPendingRisks(result.data.missing);
    setGeneratedMarked(selected.length);
    setGeneratedEmpty(result.data.suggestions.length === 0 && selected.length === 0);
    setHasGenerated(true);
    setPsychosocialSeen(result.data.hasPsychosocial);
  }

  const warning = useAiGenerateWarning(generate);

  async function generateMore(retry: boolean) {
    const mine = epoch.current;
    moreRun.current += 1;
    const run = moreRun.current;
    setError(null);
    setMoreResult(null);
    setGeneration("more");
    const result = await suggestRisks(gesId, {
      selected: retry ? pendingRisks : [],
      drafts: cards.map((card) => ({
        agentType: card.values.agentType,
        hazard: card.values.hazard,
        description: card.values.description,
      })),
    });
    if (mine !== epoch.current || run !== moreRun.current) return;
    setGeneration(null);
    if (!result.ok) {
      setError(aiFillErrorMessage(result.error));
      return;
    }
    const added = dropKnownRisks(
      result.data.suggestions.map(toRiskDraft),
      cards.map((card) => card.values),
    )
      .slice(0, Math.max(0, MAX_SUGGESTIONS - cards.length))
      .map((values) => makeCard(values, true));
    setCards((previous) => {
      const current = new Set(previous.map((card) => riskKey(card.values)));
      const fresh = added.filter((card) => !current.has(riskKey(card.values)));
      return [...previous, ...fresh].slice(0, MAX_SUGGESTIONS);
    });
    setMoreResult({ count: added.length, titles: added.map((c) => cardTitle(c.values)) });
    setFocusCardId(added[0]?.id ?? null);
    if (retry) setPendingRisks(result.data.missing);
    setHasGenerated(true);
    setPsychosocialSeen((seen) => seen || result.data.hasPsychosocial);
  }

  async function fillCard(id: number) {
    const card = cards.find((item) => item.id === id);
    if (!card) return;
    const mine = epoch.current;
    setFillingIds((previous) => [...previous, id]);
    setCardMessages((previous) => ({ ...previous, [id]: "" }));
    const result = await fillRisk(gesId, {
      agentType: card.values.agentType,
      hazard: card.values.hazard,
      description: card.values.description,
    });
    if (mine !== epoch.current) return;
    setFillingIds((previous) => previous.filter((item) => item !== id));
    if (!result.ok) {
      setCardMessages((previous) => ({
        ...previous,
        [id]: aiFillErrorMessage(result.error),
      }));
      return;
    }
    const risk = result.data.risk;
    if (!risk) {
      setCardMessages((previous) => ({
        ...previous,
        [id]: "A IA não encontrou sugestão para este risco. Preencha à mão.",
      }));
      return;
    }
    setCards((previous) =>
      previous.map((item) => {
        if (item.id !== id) return item;
        const applied = applyRiskFill(item.values, risk);
        return {
          ...item,
          values: applied.draft,
          isAiFilled: item.isAiFilled || applied.filled.length > 0,
          filled: [...item.filled, ...applied.filled],
        };
      }),
    );
  }

  function editCard(id: number, field: RiskDraftField, value: string) {
    setCards((previous) =>
      previous.map((card) =>
        card.id === id ? { ...card, values: { ...card.values, [field]: value } } : card,
      ),
    );
  }

  function removeCard(id: number) {
    setCards((previous) => previous.filter((card) => card.id !== id));
    setCardErrors((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([key]) => key !== String(id))),
    );
  }

  function addCard(values: Partial<RiskDraft>) {
    if (cards.length >= MAX_SUGGESTIONS) return;
    const card = makeCard(values, false);
    setCards((previous) => [...previous, card]);
    setGeneratedEmpty(false);
    setFocusCardId(card.id);
  }

  function fillByHand(risk: SelectedRisk) {
    if (cards.length >= MAX_SUGGESTIONS) return;
    setPendingRisks((previous) =>
      previous.filter((item) => riskKey(item) !== riskKey(risk)),
    );
    addCard({ agentType: risk.agentType, hazard: risk.hazard });
  }

  function openWithBlank() {
    setNotice(null);
    setDiscarded(false);
    setError(null);
    if (cards.length === 0) addCard({});
    setOpen(true);
  }

  function closeReview() {
    setOpen(false);
    setFocusCardId(null);
    if (cards.length === 0 && generation === null) resetDraft();
  }

  function stopMore() {
    moreRun.current += 1;
    setGeneration(null);
    setMoreResult(null);
  }

  function stop() {
    discard();
    setDiscarded(true);
  }

  function discard() {
    epoch.current += 1;
    moreRun.current += 1;
    resetDraft();
    setConfirmDiscard(false);
    setOpen(false);
  }

  function validate(): boolean {
    const errors: Record<number, CardErrors> = {};
    for (const card of cards) {
      const found: CardErrors = {};
      if (!riskAgentTypeSchema.safeParse(card.values.agentType).success) {
        found.agentType = "Escolha o grupo do agente.";
      }
      if (card.values.description.trim() === "") {
        found.description = "Informe a descrição.";
      }
      if (found.agentType || found.description) errors[card.id] = found;
    }
    setCardErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function save() {
    setError(null);
    setSaving(true);
    const result = await acceptSuggestedRisks(gesId, {
      suggestions: cards.map((card) => card.values),
    });
    setSaving(false);
    setConfirmSave(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    epoch.current += 1;
    moreRun.current += 1;
    setNotice({
      created: result.data.created,
      titles: cards.map((card) => cardTitle(card.values)),
      pendingNames: pendingRisks.map((risk) => risk.hazard),
    });
    setSelected(pendingRisks);
    resetDraft();
    setOpen(false);
    router.refresh();
  }

  function requestSave() {
    if (cards.length === 0) return;
    if (!validate()) return;
    if (cards.some((card) => card.isAiFilled)) setConfirmSave(true);
    else void save();
  }

  const escapeBlocked = saving || confirmSave || confirmDiscard;
  const busy = generation !== null || saving;

  return (
    <section id="riscos-ia" className="glass-card flex scroll-mt-24 flex-col gap-4 p-4">
      <header>
        <h2 className="text-text text-lg font-semibold">
          Sugestão de riscos com a IA pgr-e
        </h2>
        <p className="text-text-subtle mt-1 text-sm">
          A IA sugere riscos a partir da descrição do processo, das características do
          ambiente e das funções vinculadas. Você revisa e confirma antes de salvar.
        </p>
      </header>

      <RiskPicker
        knownRisks={knownRisks}
        selected={selected}
        onChange={setSelected}
        disabled={busy}
      />

      <div className="flex flex-wrap items-center gap-3">
        {hasDraft && !open ? (
          <>
            <Button
              label={`Continuar revisão (${cards.length})`}
              onClick={() => setOpen(true)}
            />
            <Button
              label="Descartar"
              variant="secondary"
              onClick={() => setConfirmDiscard(true)}
            />
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <AiFillButton
                onClick={warning.request}
                pending={generation === "first"}
                disabled={dirty || busy}
              />
              <p className="text-text-muted text-sm">
                {selected.length === 0
                  ? "Nenhum marcado: a IA escolhe pelo contexto do GES"
                  : selected.length === 1
                    ? "1 marcado: a IA detalha só esse"
                    : `${selected.length} marcados: a IA detalha só esses`}
              </p>
            </div>
            <Button label="Adicionar risco" variant="secondary" onClick={openWithBlank} />
          </>
        )}
        {dirty && !open && !hasDraft ? (
          <div role="status" className="flex flex-wrap items-center gap-x-3 text-sm">
            <p className="text-text-muted">{GES_DIRTY_HINT}</p>
            <Link href="#ges-form" className="text-primary font-medium underline">
              Salvar alterações do GES
            </Link>
          </div>
        ) : null}
      </div>

      {open ? null : <FormError message={error} />}
      {discarded ? (
        <p role="status" className="text-text-muted text-sm">
          A sugestão foi descartada. Ela pode contar na cota do mês.
        </p>
      ) : null}
      {notice ? <SavedRisksNotice analyzeHref={analyzeHref} notice={notice} /> : null}
      {!notice && pendingAnalysis > 0 ? (
        <PendingAnalysisLine analyzeHref={analyzeHref} count={pendingAnalysis} />
      ) : null}

      {open ? (
        <RiskReviewModal
          cards={cards}
          knownRisks={knownRisks}
          pendingRisks={pendingRisks}
          cardErrors={cardErrors}
          cardMessages={cardMessages}
          fillingIds={fillingIds}
          firstGeneration={generation === "first"}
          generatingMore={generation === "more"}
          saving={saving}
          dirty={dirty}
          escapeBlocked={escapeBlocked}
          error={error}
          moreResult={moreResult}
          generatedEmpty={generatedEmpty}
          basisLine={hasGenerated ? basisLine(generatedMarked, context) : null}
          focusCardId={focusCardId}
          showPsychosocial={showPsychosocial}
          onEdit={editCard}
          onRemove={removeCard}
          onFillCard={(id) => void fillCard(id)}
          onAdd={() => addCard({})}
          onAddPsychosocial={() => addCard({ agentType: PSYCHOSOCIAL })}
          onSuggestMore={() => void generateMore(false)}
          onRetryPending={() => void generateMore(true)}
          onFillPendingByHand={fillByHand}
          onSave={requestSave}
          onClose={closeReview}
          onStop={stop}
          onStopMore={stopMore}
        />
      ) : null}

      {warning.modal}
      <AiSaveConfirm
        open={confirmSave}
        pending={saving}
        onConfirm={() => void save()}
        onCancel={() => setConfirmSave(false)}
      />
      <ConfirmModal
        open={confirmDiscard}
        title={`Descartar ${cards.length} ${cards.length === 1 ? "risco" : "riscos"}?`}
        description="As edições se perdem."
        confirmLabel="Descartar"
        onConfirm={discard}
        onCancel={() => setConfirmDiscard(false)}
      />
    </section>
  );
}

function PendingAnalysisLine({
  analyzeHref,
  count,
}: {
  analyzeHref: string;
  count: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <p className="text-text-muted">
        {count === 1
          ? "Falta 1 risco para analisar."
          : `Faltam ${count} riscos para analisar.`}
      </p>
      <PrimaryLink href={analyzeHref}>Continuar análise</PrimaryLink>
    </div>
  );
}

function SavedRisksNotice({
  analyzeHref,
  notice,
}: {
  analyzeHref: string;
  notice: SavedNotice;
}) {
  const count =
    notice.created === 1 ? "1 risco salvo" : `${notice.created} riscos salvos`;
  return (
    <div role="status" className="flex flex-col items-start gap-3 text-sm text-green-700">
      <p>
        {`${count} sem avaliação: ${notice.titles.join(", ")}. Avalie cada um e cadastre as medidas em `}
        <a href="#riscos" className="font-semibold underline underline-offset-2">
          Riscos deste GES
        </a>
        .
        {notice.pendingNames.length > 0
          ? ` A IA não devolveu, e seguem marcados na lista: ${notice.pendingNames.join(", ")}.`
          : ""}
      </p>
      <PrimaryLink href={analyzeHref}>Analisar agora</PrimaryLink>
    </div>
  );
}
