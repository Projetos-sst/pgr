import type {
  AiQuotaEstimate,
  AiQuotaKindEstimate,
} from "@/shared/domains/pgr/risk-analysis-queue";
import { AI_CONTROL_MEASURE_KIND } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { AI_RISK_ASSESSMENT_FILL_KIND } from "@/shared/domains/pgr/ai-risk-assessment-fill";

import { EmptyState, PrimaryLink, SecondaryLink } from "@/app/(protected)/_ui/list";

const KIND_LABELS: Record<string, { singular: string; plural: string }> = {
  [AI_RISK_ASSESSMENT_FILL_KIND]: { singular: "análise", plural: "análises" },
  [AI_CONTROL_MEASURE_KIND]: {
    singular: "sugestão de medidas",
    plural: "sugestões de medidas",
  },
};

function countPhrase(kind: string, count: number): string {
  const label = KIND_LABELS[kind] ?? { singular: "sugestão", plural: "sugestões" };
  return `${count} ${count === 1 ? label.singular : label.plural}`;
}

function findKind(quota: AiQuotaEstimate, kind: string): AiQuotaKindEstimate | undefined {
  return quota.find((item) => item.kind === kind);
}

function shortfallSentence(item: AiQuotaKindEstimate): string | null {
  if (item.enough || item.remaining === null) return null;
  const label = KIND_LABELS[item.kind] ?? { singular: "sugestão", plural: "sugestões" };
  if (item.remaining === 1) return `Resta 1 ${label.singular} no mês.`;
  return `Restam ${item.remaining} ${label.plural} no mês.`;
}

export function QuotaNotice({ quota }: { quota: AiQuotaEstimate }) {
  const analysis = findKind(quota, AI_RISK_ASSESSMENT_FILL_KIND);
  const measures = findKind(quota, AI_CONTROL_MEASURE_KIND);
  const shortfalls = quota
    .map(shortfallSentence)
    .filter((sentence): sentence is string => sentence !== null);

  return (
    <div className="glass-card rounded-card text-text-subtle flex flex-col gap-1 p-4 text-xs sm:text-[13px]">
      <p>
        Esta sequência usa até{" "}
        {countPhrase(AI_RISK_ASSESSMENT_FILL_KIND, analysis?.needed ?? 0)} e{" "}
        {countPhrase(AI_CONTROL_MEASURE_KIND, measures?.needed ?? 0)} da IA.
      </p>
      {shortfalls.length > 0 ? (
        <>
          {shortfalls.map((sentence) => (
            <p key={sentence}>{sentence}</p>
          ))}
          <p>Quando acabar, você segue preenchendo à mão.</p>
        </>
      ) : null}
    </div>
  );
}

export function QueueEmptyState({ gesId, done }: { gesId: string; done: boolean }) {
  if (done) {
    return (
      <EmptyState
        title="Análise concluída"
        message="Pronto. Os riscos deste GES têm análise e medidas."
        action={<QueueLinks gesId={gesId} />}
      />
    );
  }
  return (
    <EmptyState
      message="Todos os riscos deste GES já têm análise e medidas"
      action={<QueueLinks gesId={gesId} />}
    />
  );
}

function QueueLinks({ gesId }: { gesId: string }) {
  return (
    <div className="flex flex-wrap justify-center gap-3">
      <PrimaryLink href={`/ges/${gesId}/edit`}>Voltar ao GES</PrimaryLink>
      <SecondaryLink href={`/ges/${gesId}/edit#riscos`}>Ver riscos do GES</SecondaryLink>
    </div>
  );
}
