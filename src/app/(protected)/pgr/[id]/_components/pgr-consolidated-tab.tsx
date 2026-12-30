"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  riskAgentTypeLabel,
  riskPlanState,
  riskPlanStateLabel,
  summarizePlanCoverage,
  RISK_PLAN_STATES,
  type ConsolidatedGes,
  type ConsolidatedRisk,
  type PgrConsolidated,
} from "@/shared/domains/pgr/pgr-consolidated";
import {
  riskClassificationLabel,
  type RiskClassification,
} from "@/shared/domains/pgr/methodology";
import { parseRiskClassification } from "@/shared/domains/pgr/risk-classification-summary";

import { COVERAGE_CLASS, PlanCoverageBadge } from "./plan-coverage-badge";
import { RemoveGesButton } from "./remove-ges-button";
import { formatProbability, formatSeverity, RiskDetailPanel } from "./risk-detail-panel";

const AGENT_TYPE_COLOR: Record<string, string> = {
  physical: "text-[#7c3aed]",
  chemical: "text-[#0891b2]",
  biological: "text-[#059669]",
  ergonomic: "text-[#c026d3]",
  accident: "text-[#dc2626]",
  mechanical: "text-[#dc2626]",
  psychosocial: "text-[#7c3aed]",
};

const CLASSIFICATION_BADGE: Record<RiskClassification, string> = {
  intolerable: "bg-[#e5484d]/15 text-[#d33a3f]",
  substantial: "bg-orange-500/15 text-[#c2410c]",
  moderate: "bg-[#f5a524]/16 text-[#c9820a]",
  tolerable: "bg-lime-500/15 text-[#4d7c0f]",
  trivial: "bg-[#0e9f6e]/16 text-[#0e9f6e]",
};

/**
 * Selo da classe do risco: a classe gravada na avaliação vigente (faixas da metodologia da
 * organização), com o rótulo oficial — o mesmo da tela do risco e do documento. Sem classe
 * reconhecida, traço; nunca uma classe deduzida por limite fixo de nível (auditoria final).
 */
function getRiskBadge(result: string | null) {
  const classification = parseRiskClassification(result);
  if (!classification) return <span className="text-text-subtle text-xs">—</span>;
  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-0.5 text-xs font-bold ${CLASSIFICATION_BADGE[classification]}`}
    >
      {riskClassificationLabel(classification)}
    </span>
  );
}

export const RISK_GRID_COLUMNS =
  "@4xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1.7fr)_minmax(0,1.4fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,0.95fr)_minmax(0,1.7fr)_5.5rem]";

function RiskCell({
  label,
  className = "flex",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`min-w-0 flex-col gap-0.5 ${className}`}>
      <span className="text-text-subtle font-mono text-[10px] font-bold tracking-wider uppercase @4xl:hidden">
        {label}
      </span>
      {children}
    </div>
  );
}

function RiskRow({
  risk,
  pgrId,
  isEven,
  expanded,
  readOnly,
  onToggle,
  onNotice,
}: {
  risk: ConsolidatedRisk;
  pgrId: string;
  isEven: boolean;
  expanded: boolean;
  readOnly: boolean;
  onToggle: () => void;
  onNotice: (message: string) => void;
}) {
  const agentColor = AGENT_TYPE_COLOR[risk.agentType] ?? "text-primary";
  const sevText = risk.assessment ? formatSeverity(risk.assessment.severity) : "—";
  const probText = risk.assessment ? formatProbability(risk.assessment.probability) : "—";
  const sourceText = risk.sources ?? "—";

  return (
    <div
      id={`risk-${risk.id}`}
      className="scroll-mt-24 border-t border-black/5 transition-colors"
    >
      <div
        onClick={onToggle}
        className={`grid cursor-pointer grid-cols-2 gap-x-3 gap-y-3 px-6 py-3.5 hover:bg-white/40 @4xl:items-center ${RISK_GRID_COLUMNS} ${
          isEven ? "bg-white/20" : ""
        }`}
      >
        <RiskCell label="Tipo">
          <span className={`text-xs font-bold break-words ${agentColor}`}>
            {riskAgentTypeLabel(risk.agentType)}
          </span>
        </RiskCell>
        <RiskCell label="Agente / Fator" className="col-span-2 flex @4xl:col-span-1">
          <span className="text-text text-xs font-bold break-words">
            {risk.description}
          </span>
        </RiskCell>
        <RiskCell label="Fonte" className="hidden @4xl:flex">
          <span
            title={sourceText}
            className="text-text-subtle text-xs font-medium break-words @4xl:line-clamp-2"
          >
            {sourceText}
          </span>
        </RiskCell>
        <RiskCell label="Severidade" className="hidden @4xl:flex">
          <span className="text-text text-xs font-medium break-words">{sevText}</span>
        </RiskCell>
        <RiskCell label="Probabilidade" className="hidden @4xl:flex">
          <span className="text-text text-xs font-medium break-words">{probText}</span>
        </RiskCell>
        <RiskCell label="Nível">
          <div>{getRiskBadge(risk.result)}</div>
        </RiskCell>
        <RiskCell label="Plano">
          <div>
            <PlanCoverageBadge
              state={riskPlanState(risk.planCoverage, risk.result)}
              pending={risk.pendingAssessment}
            />
          </div>
        </RiskCell>
        <div className="col-span-2 flex justify-end @4xl:col-span-1">
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={`${expanded ? "Ocultar" : "Ver"} detalhes do risco: ${risk.description}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            className="text-text-subtle hover:text-text flex items-center gap-1 text-xs font-bold transition-colors"
          >
            <span>{expanded ? "Ocultar" : "Detalhes"}</span>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              className={`transition-transform duration-200 ${
                expanded ? "rotate-180" : ""
              }`}
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </div>
      </div>

      {expanded ? (
        <div className="px-6 pb-4">
          <RiskDetailPanel
            risk={risk}
            pgrId={pgrId}
            readOnly={readOnly}
            onNotice={onNotice}
          />
        </div>
      ) : null}
    </div>
  );
}

function GesBlock({
  ges,
  pgrId,
  readOnly,
  expandedMap,
  toggleExpand,
  onNotice,
}: {
  ges: ConsolidatedGes;
  pgrId: string;
  readOnly: boolean;
  expandedMap: Record<string, boolean>;
  toggleExpand: (id: string) => void;
  onNotice: (message: string) => void;
}) {
  return (
    <section className="glass-card @container flex flex-col overflow-hidden rounded-[20px]">
      <div className="flex flex-wrap items-center gap-3 border-b border-black/5 bg-white/20 px-6 py-4">
        <span className="text-primary bg-primary/10 rounded-[8px] px-2.5 py-1 font-mono text-xs font-bold">
          GES
        </span>
        <h3 className="text-text text-sm font-bold">{ges.name}</h3>
        <span className="text-text-subtle text-xs">
          <span aria-hidden="true" className="hidden sm:inline">
            ·{" "}
          </span>
          {ges.risks.length}{" "}
          {ges.risks.length === 1 ? "risco mapeado" : "riscos mapeados"}
        </span>
        {readOnly ? null : (
          <div className="ml-auto">
            <RemoveGesButton
              pgrId={pgrId}
              gesId={ges.id}
              gesName={ges.name}
              riskCount={ges.risks.length}
              onRemoved={() => onNotice(`${ges.name} foi retirado deste PGR.`)}
            />
          </div>
        )}
      </div>

      {ges.risks.length === 0 ? (
        <div className="text-text-subtle p-6 text-center text-xs">
          Nenhum risco cadastrado neste GES.
        </div>
      ) : (
        <div>
          <div
            className={`text-text-subtle hidden gap-3 bg-black/5 px-6 py-2.5 font-mono text-[10px] font-bold tracking-wider uppercase @4xl:grid ${RISK_GRID_COLUMNS}`}
          >
            <span>Tipo</span>
            <span>Agente / Fator</span>
            <span>Fonte</span>
            <span>Severidade</span>
            <span>Probab.</span>
            <span>Nível</span>
            <span>Plano</span>
            <span className="text-right">Ação</span>
          </div>
          <div>
            {ges.risks.map((r, idx) => (
              <RiskRow
                key={r.id}
                risk={r}
                pgrId={pgrId}
                isEven={idx % 2 === 1}
                expanded={Boolean(expandedMap[r.id])}
                readOnly={readOnly}
                onToggle={() => toggleExpand(r.id)}
                onNotice={onNotice}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function PgrConsolidatedTab({
  consolidated,
  readOnly,
  openRiskId = null,
}: {
  consolidated: PgrConsolidated | null;
  readOnly: boolean;
  openRiskId?: string | null;
}) {
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>(() =>
    openRiskId ? { [openRiskId]: true } : {},
  );
  const [notice, setNotice] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!openRiskId) return;
    document.getElementById(`risk-${openRiskId}`)?.scrollIntoView({ block: "start" });
  }, [openRiskId]);

  function announce(message: string) {
    setNotice(message);
    headingRef.current?.focus();
  }

  if (!consolidated) {
    return (
      <div className="glass-card text-text-subtle p-6 text-center text-sm">
        Não foi possível carregar a visão consolidada do documento.
      </div>
    );
  }
  const { ges } = consolidated;

  const allRisks = ges.flatMap((g) => g.risks);
  const totalRisksCount = allRisks.length;
  const coverageSummary = summarizePlanCoverage(allRisks);
  const allExpanded =
    totalRisksCount > 0 && allRisks.every((risk) => expandedMap[risk.id]);

  function toggleExpand(id: string) {
    setExpandedMap((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function toggleAll() {
    const next = !allExpanded;
    const newMap: Record<string, boolean> = {};
    for (const g of ges) {
      for (const r of g.risks) {
        newMap[r.id] = next;
      }
    }
    setExpandedMap(newMap);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="glass-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-text text-base font-bold outline-none sm:text-lg"
          >
            Inventário de Riscos
          </h2>
          <p className="text-text-subtle mt-0.5 text-xs">
            Identificação e avaliação por Grupo de Exposição Similar (GES)
          </p>
          <p
            role="status"
            aria-live="polite"
            className="mt-2 text-xs font-semibold text-emerald-700 empty:hidden"
          >
            {notice}
          </p>
          {totalRisksCount > 0 ? (
            <div
              className="mt-3 flex flex-wrap items-center gap-2"
              aria-label="Cobertura do plano de ação"
            >
              <span className="text-text-subtle text-xs font-medium">Plano de ação:</span>
              {RISK_PLAN_STATES.map((state) => (
                <span
                  key={state}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${COVERAGE_CLASS[state]}`}
                >
                  {riskPlanStateLabel(state)}
                  <span className="font-mono">{coverageSummary[state]}</span>
                </span>
              ))}
            </div>
          ) : null}
        </div>
        {totalRisksCount > 0 ? (
          <button
            type="button"
            onClick={toggleAll}
            className="glass-panel text-text-muted hover:text-text rounded-card flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold whitespace-nowrap transition-all sm:text-sm"
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M8 3v3a2 2 0 0 1-2 2H3" />
              <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
              <path d="M3 16h3a2 2 0 0 1 2 2v3" />
              <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
            </svg>
            {allExpanded ? "Recolher todos os detalhes" : "Expandir todos os detalhes"}
          </button>
        ) : null}
      </div>

      {ges.length === 0 ? (
        <div className="glass-card rounded-[20px] border border-amber-300/50 bg-amber-500/10 p-6 text-center text-sm text-amber-800">
          Nenhum GES vinculado a este PGR. Vincule um GES na aba{" "}
          <strong>Vínculos de GES</strong> para compor o inventário.
        </div>
      ) : (
        ges.map((g) => (
          <GesBlock
            key={g.id}
            ges={g}
            pgrId={consolidated.pgr.id}
            readOnly={readOnly}
            expandedMap={expandedMap}
            toggleExpand={toggleExpand}
            onNotice={announce}
          />
        ))
      )}

      {totalRisksCount > 0 ? (
        <div className="glass-card px-6 py-4 text-xs">
          <span className="text-text-subtle">
            <strong className="text-text font-bold">{totalRisksCount}</strong>{" "}
            {totalRisksCount === 1 ? "risco mapeado" : "riscos mapeados"} em{" "}
            <strong className="text-text font-bold">{ges.length} GES</strong>
          </span>
        </div>
      ) : null}
    </div>
  );
}
