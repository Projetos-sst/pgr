import type {
  AiQuotaEstimate,
  AiQuotaKindEstimate,
} from "@/shared/domains/pgr/risk-analysis-queue";

const NEUTRAL_CLASSES =
  "glass-card rounded-card text-text-subtle flex flex-col gap-1 p-4 text-xs sm:text-[13px]";
const ALERT_CLASSES =
  "rounded-field flex flex-col gap-1 border border-amber-300 bg-amber-50/80 px-3.5 py-2.5 text-[13px] text-amber-800";

function analyses(count: number): string {
  return `${count} ${count === 1 ? "análise" : "análises"}`;
}

function measureSuggestions(count: number): string {
  return `${count} ${count === 1 ? "sugestão de medidas" : "sugestões de medidas"}`;
}

function isExhausted(item: AiQuotaKindEstimate): boolean {
  return item.remaining === 0 && item.needed > 0;
}

export function QuotaNotice({ quota }: { quota: AiQuotaEstimate }) {
  const [analysis, measures] = quota;
  const isFree = analysis.remaining !== null || measures.remaining !== null;
  const isShort = quota.some((item) => item.remaining !== null && !item.enough);

  return (
    <div className={isShort ? ALERT_CLASSES : NEUTRAL_CLASSES}>
      <p>
        {`Analisar os riscos deste GES usa até ${analyses(analysis.needed)} e ${measureSuggestions(measures.needed)} da IA pgr-e.`}
      </p>
      {isFree ? (
        <>
          <p>
            {`Restam ${analyses(analysis.remaining ?? 0)} e ${measureSuggestions(measures.remaining ?? 0)} da IA pgr-e no mês.`}
          </p>
          {isExhausted(analysis) ? (
            <p>As análises da IA pgr-e deste mês acabaram; você preenche à mão.</p>
          ) : null}
          {isExhausted(measures) ? (
            <p>
              As sugestões de medidas da IA pgr-e deste mês acabaram; você preenche à mão.
            </p>
          ) : null}
          <p>Pedir de novo também conta.</p>
        </>
      ) : null}
    </div>
  );
}
