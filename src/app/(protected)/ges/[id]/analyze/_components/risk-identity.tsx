import type { Risk } from "@/shared/domains/pgr/control-measure";
import type { RiskAnalysisStep } from "@/shared/domains/pgr/risk-analysis-queue";
import { exposureTimeLabel, riskAgentTypeLabel } from "@/shared/domains/pgr/risks";

import { riskTitle } from "./queue-navigation";

const STEP_LABELS: Record<RiskAnalysisStep, string> = {
  analysis: "Etapa 1 de 2: análise",
  measures: "Etapa 2 de 2: medidas",
};

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex flex-col">
      <span className="text-text-subtle text-xs tracking-wide uppercase">{label}</span>
      <span className="text-text text-sm">{value || "—"}</span>
    </div>
  );
}

export function RiskIdentityStrip({
  risk,
  step,
}: {
  risk: Risk;
  step: RiskAnalysisStep;
}) {
  return (
    <div className="glass-card flex flex-wrap items-center justify-between gap-2 p-4">
      <p className="text-text text-base font-semibold">
        {`${riskTitle(risk.hazard, risk.description)} · ${riskAgentTypeLabel(risk.agentType)}`}
      </p>
      <p className="text-text-subtle font-mono text-xs tracking-wide uppercase">
        {STEP_LABELS[step]}
      </p>
    </div>
  );
}

export function RiskAnalysisContext({ risk }: { risk: Risk }) {
  return (
    <div className="glass-card grid gap-4 p-4 sm:grid-cols-3">
      <Field label="Descrição" value={risk.description} />
      <Field label="Fontes geradoras" value={risk.sources} />
      <Field
        label="Tempo de exposição"
        value={risk.exposureTime ? exposureTimeLabel(risk.exposureTime) : null}
      />
    </div>
  );
}
