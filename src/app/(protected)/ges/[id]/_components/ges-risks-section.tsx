import Link from "next/link";
import type { ReactNode } from "react";

import { gesRiskLinks, type GesRiskItem } from "@/shared/domains/pgr/ges-risks";
import {
  riskClassificationLabel,
  type RiskClassification,
} from "@/shared/domains/pgr/methodology";
import {
  riskPlanState,
  riskPlanStateGuidance,
  riskPlanStateLabel,
  type RiskPlanState,
} from "@/shared/domains/pgr/plan-coverage";
import { measureReviewDate } from "@/shared/domains/pgr/control-measure-deadline";
import { riskAgentTypeLabel } from "@/shared/domains/pgr/risks";
import { PAGE_SIZE_DEFAULT } from "@/shared/pagination";
import { listGesRisksAction } from "@/shared/server/actions/pgr/ges";

import { withOnboarding } from "../../../_ui/after-save";
import { EmptyState, SecondaryLink } from "../../../_ui/list";
import { withReturnTo } from "../../../_ui/return-to";
import { EditRowAction, RowActions } from "../../../_ui/row-actions";
import { SectionLoadError } from "../../../_ui/section-load-error";
import { StatusBadge, type StatusTone } from "../../../_ui/status-badge";
import { DeleteRisk } from "../../../risks/_components/delete-risk";

const COVERAGE_TONE: Record<RiskPlanState, StatusTone> = {
  covered: "green",
  incomplete: "amber",
  no_measure: "amber",
  not_assessed: "red",
  monitoring_only: "neutral",
  no_action_required: "neutral",
};

const CLASSIFICATION_TONE: Record<RiskClassification, StatusTone> = {
  trivial: "green",
  tolerable: "green",
  moderate: "amber",
  substantial: "red",
  intolerable: "red",
};

function Shell({ total, children }: { total?: number; children: ReactNode }) {
  return (
    <section id="riscos" className="glass-card flex scroll-mt-24 flex-col gap-3 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-text text-lg font-semibold">Riscos deste GES</h2>
        {total ? (
          <span className="text-text-muted text-sm">
            {total} {total === 1 ? "risco" : "riscos"}
          </span>
        ) : null}
      </header>
      {children}
    </section>
  );
}

function pageHref(
  gesId: string,
  page: number,
  onboarding: boolean,
  returnTo: string | null,
): string {
  return withReturnTo(
    withOnboarding(`/ges/${gesId}/edit?riskPage=${page}#riscos`, onboarding),
    returnTo,
  );
}

export async function GesRisksSection({
  gesId,
  page,
  onboarding = false,
  returnTo = null,
}: {
  gesId: string;
  page: number;
  onboarding?: boolean;
  returnTo?: string | null;
}) {
  const failure = (code: string, message: string) => (
    <Shell>
      {code === "FORBIDDEN" ? (
        <p role="alert" className="text-sm text-red-700">
          {message}
        </p>
      ) : (
        <SectionLoadError
          what="os riscos deste GES"
          retryHref={pageHref(gesId, page, onboarding, returnTo)}
        />
      )}
    </Shell>
  );
  const read = (target: number) =>
    listGesRisksAction(gesId, { page: target, pageSize: PAGE_SIZE_DEFAULT });

  let current = page;
  let result = await read(current);
  if (!result.ok) return failure(result.error.code, result.error.message);

  const lastPage = Math.max(1, Math.ceil(result.data.total / PAGE_SIZE_DEFAULT));
  if (result.data.total > 0 && current > lastPage) {
    current = lastPage;
    result = await read(current);
    if (!result.ok) return failure(result.error.code, result.error.message);
  }

  const { rows, total } = result.data;

  if (total === 0) {
    return (
      <Shell>
        <EmptyState
          isFlat
          title="Riscos deste GES ainda vazios"
          message="Os riscos salvos aparecem aqui. Marque acima o que você observou e preencha com a IA, ou adicione um à mão."
          action={<SecondaryLink href="#riscos-ia">Preencher com IA pgr-e</SecondaryLink>}
        />
      </Shell>
    );
  }

  return (
    <Shell total={total}>
      <ul className="flex flex-col gap-2">
        {rows.map((risk) => (
          <RiskRow
            key={risk.id}
            risk={risk}
            backTo={pageHref(gesId, current, onboarding, returnTo)}
          />
        ))}
      </ul>
      {lastPage > 1 ? (
        <nav
          aria-label="Paginação dos riscos"
          className="flex flex-wrap items-center justify-between gap-3"
        >
          {current > 1 ? (
            <SecondaryLink
              href={pageHref(gesId, current - 1, onboarding, returnTo)}
              isCompact
            >
              Anterior
            </SecondaryLink>
          ) : (
            <span />
          )}
          <span className="text-text-muted text-sm">
            Página {current} de {lastPage}
          </span>
          {current < lastPage ? (
            <SecondaryLink
              href={pageHref(gesId, current + 1, onboarding, returnTo)}
              isCompact
            >
              Próxima
            </SecondaryLink>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </Shell>
  );
}

function RiskRow({ risk, backTo }: { risk: GesRiskItem; backTo: string }) {
  const title = risk.hazard?.trim() || risk.description;
  const links = gesRiskLinks(
    risk.id,
    backTo,
    risk.coverage,
    risk.pendingAssessment,
    risk.result,
  );
  const planState = riskPlanState(risk.coverage, risk.result);
  return (
    <li className="glass-panel rounded-card flex flex-col gap-3 p-3 lg:flex-row lg:items-start lg:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-text-subtle text-xs font-semibold">
          {riskAgentTypeLabel(risk.agentType)}
        </span>
        <Link
          href={links.detail}
          className="text-text hover:text-primary font-semibold break-words underline-offset-2 hover:underline"
        >
          {title}
        </Link>
        {risk.hazard?.trim() ? (
          <span className="text-text-muted text-sm break-words">{risk.description}</span>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {risk.result ? (
            <StatusBadge
              tone={CLASSIFICATION_TONE[risk.result]}
              label={riskClassificationLabel(risk.result)}
            />
          ) : null}
          {risk.pendingAssessment ? (
            <StatusBadge tone="amber" label="Pendente de validação" />
          ) : (
            <StatusBadge
              tone={COVERAGE_TONE[planState]}
              label={riskPlanStateLabel(planState)}
            />
          )}
        </div>
        <span className="text-text-subtle text-xs">
          {risk.pendingAssessment
            ? "Avaliação copiada, aguardando sua confirmação."
            : riskPlanStateGuidance(
                planState,
                measureReviewDate(risk.result, risk.assessedAt),
              )}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
        {links.next ? (
          <SecondaryLink
            href={links.next.href}
            label={`${links.next.label}: ${title}`}
            isCompact
          >
            {links.next.label}
          </SecondaryLink>
        ) : null}
        <RowActions>
          <EditRowAction href={links.edit} label={`Editar: ${title}`} />
          <DeleteRisk id={risk.id} redirectTo={backTo} />
        </RowActions>
      </div>
    </li>
  );
}
