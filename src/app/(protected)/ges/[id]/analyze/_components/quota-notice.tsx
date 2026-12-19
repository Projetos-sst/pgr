import type {
  AiQuotaEstimate,
  AiQuotaKindEstimate,
} from "@/shared/domains/pgr/risk-analysis-queue";
import { AI_CONTROL_MEASURE_KIND } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { AI_RISK_ASSESSMENT_FILL_KIND } from "@/shared/domains/pgr/ai-risk-assessment-fill";

const KIND_LABELS: Record<string, { singular: string; plural: string }> = {
  [AI_RISK_ASSESSMENT_FILL_KIND]: { singular: "análise", plural: "análises" },
  [AI_CONTROL_MEASURE_KIND]: {
    singular: "sugestão de medidas",
    plural: "sugestões de medidas",
  },
};

const FALLBACK_LABEL = { singular: "sugestão", plural: "sugestões" };

const NEUTRAL_CLASSES =
  "glass-card rounded-card text-text-subtle flex flex-col gap-1 p-4 text-xs sm:text-[13px]";
const ALERT_CLASSES =
  "rounded-field flex flex-col gap-1 border border-amber-300 bg-amber-50/80 px-3.5 py-2.5 text-[13px] text-amber-800";

function countPhrase(kind: string, count: number): string {
  const label = KIND_LABELS[kind] ?? FALLBACK_LABEL;
  return `${count} ${count === 1 ? label.singular : label.plural}`;
}

function findKind(quota: AiQuotaEstimate, kind: string): AiQuotaKindEstimate | undefined {
  return quota.find((item) => item.kind === kind);
}

function exhaustedSentence(item: AiQuotaKindEstimate): string | null {
  if (item.remaining !== 0) return null;
  if (item.kind === AI_CONTROL_MEASURE_KIND) {
    return "As sugestões de medidas da IA pgr-e deste mês acabaram; você preenche à mão.";
  }
  return "As análises da IA pgr-e deste mês acabaram; você preenche à mão.";
}

function balanceSentence(analysis: number, measures: number): string {
  return `Restam ${countPhrase(AI_RISK_ASSESSMENT_FILL_KIND, analysis)} e ${countPhrase(AI_CONTROL_MEASURE_KIND, measures)} da IA pgr-e no mês.`;
}

export function QuotaNotice({ quota }: { quota: AiQuotaEstimate }) {
  const analysis = findKind(quota, AI_RISK_ASSESSMENT_FILL_KIND);
  const measures = findKind(quota, AI_CONTROL_MEASURE_KIND);
  const isFree = quota.some((item) => item.remaining !== null);
  const isShort = quota.some((item) => item.remaining !== null && !item.enough);
  const exhausted = quota
    .map(exhaustedSentence)
    .filter((sentence): sentence is string => sentence !== null);

  return (
    <div className={isShort ? ALERT_CLASSES : NEUTRAL_CLASSES}>
      <p>
        {`Analisar os riscos deste GES usa até ${countPhrase(AI_RISK_ASSESSMENT_FILL_KIND, analysis?.needed ?? 0)} e ${countPhrase(AI_CONTROL_MEASURE_KIND, measures?.needed ?? 0)} da IA pgr-e.`}
      </p>
      {isFree ? (
        <>
          <p>{balanceSentence(analysis?.remaining ?? 0, measures?.remaining ?? 0)}</p>
          {exhausted.map((sentence) => (
            <p key={sentence}>{sentence}</p>
          ))}
          <p>Pedir de novo também conta.</p>
        </>
      ) : null}
    </div>
  );
}
