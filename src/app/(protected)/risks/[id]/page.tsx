import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import { getGesAction } from "@/shared/server/actions/pgr/ges";
import { listRiskAssessmentsAction } from "@/shared/server/actions/pgr/risk-assessments";
import {
  riskAgentTypeLabel,
  exposureTimeLabel,
  measurementUnitLabel,
} from "@/shared/domains/pgr/risks";
import { formatDecimalInput } from "@/shared/domains/pgr/decimal";

import { PageHeader } from "../../_ui/list";
import { StatusBadge } from "../../_ui/status-badge";
import { pgrIdFromReturnTo, returnLabel, withReturnTo } from "../../_ui/return-to";
import { safeReturnTo } from "../../_ui/safe-return-to";
import { SectionLoadError } from "../../_ui/section-load-error";
import { DeleteRisk } from "../_components/delete-risk";
import { DocumentAttachmentsSection } from "../../documents/_components/document-attachments-section";
import { ErgonomicEvaluationSection } from "./_components/ergonomic-evaluation-section";
import { riskShortLabel } from "./_components/risk-short-label";

export const dynamic = "force-dynamic";

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex flex-col">
      <span className="text-text-subtle text-xs tracking-wide uppercase">{label}</span>
      <span className="text-text text-sm">{value && value !== "" ? value : "—"}</span>
    </div>
  );
}

export default async function RiskDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ returnTo?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const returnTo = safeReturnTo((await searchParams).returnTo);
  const riskResult = await getRiskAction(id);
  if (!riskResult.ok) notFound();
  const risk = riskResult.data;

  const gesResult = await getGesAction(risk.gesId);
  const gesName = gesResult.ok ? gesResult.data.ges.name : risk.gesId;
  const assessments = await listRiskAssessmentsAction(id, { page: 1 });
  // P2-E (auditoria final): falha na leitura das avaliações ≠ "sem avaliação pendente". O selo
  // "Pendente de validação" não some calado: a página diz que não conseguiu conferir.
  const assessmentRows = assessments.ok ? assessments.data.rows : [];
  const assessmentPending =
    assessmentRows.some((row) => row.pendingValidation) &&
    assessmentRows.every((row) => row.pendingValidation);

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        backHref={returnTo ?? undefined}
        backLabel={returnLabel(returnTo, "Voltar")}
        title="Risco"
        description={`GES: ${gesName}`}
        action={
          // `flex-wrap`: com seis ações a barra estourava a largura em 375px (a
          // NR-17 entrou aqui no Lote 3, mas as cinco anteriores já não cabiam).
          <div className="flex flex-wrap gap-2">
            <Link
              href={withReturnTo(`/risks/${risk.id}/assessments`, returnTo)}
              className="glass-panel text-text-muted rounded-card hover:text-text inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold transition-colors"
            >
              Avaliações
              {assessmentPending ? (
                <StatusBadge tone="amber">Pendente de validação</StatusBadge>
              ) : null}
            </Link>
            <Link
              href={`/risks/${risk.id}/ergonomic-evaluations`}
              className="glass-panel text-text-muted rounded-card hover:text-text px-4 py-2 text-sm font-semibold transition-colors"
            >
              NR-17
            </Link>
            <Link
              href={withReturnTo(`/risks/${risk.id}/control-measures`, returnTo)}
              className="glass-panel text-text-muted rounded-card hover:text-text px-4 py-2 text-sm font-semibold transition-colors"
            >
              Medidas de controle
            </Link>
            <Link
              href={`/risks/new?from=${risk.id}`}
              className="glass-panel text-text-muted rounded-card hover:text-text px-4 py-2 text-sm font-semibold transition-colors"
            >
              Reutilizar
            </Link>
            <Link
              href={withReturnTo(`/risks/${risk.id}/edit`, returnTo)}
              className="glass-panel text-text-muted rounded-card hover:text-text px-4 py-2 text-sm font-semibold transition-colors"
            >
              Editar
            </Link>
            <DeleteRisk
              id={risk.id}
              redirectTo={returnTo ?? "/risks"}
              hasLabel
              pgrId={pgrIdFromReturnTo(returnTo)}
              buttonLabel="Excluir risco"
            />
          </div>
        }
      />

      {assessments.ok ? null : (
        <SectionLoadError
          what="as avaliações deste risco (não foi possível conferir se há avaliação pendente de validação)"
          retryHref={withReturnTo(`/risks/${risk.id}`, returnTo)}
        />
      )}

      <section className="glass-card grid gap-4 p-4 sm:grid-cols-3">
        <Field label="GES" value={gesName} />
        <Field label="Grupo do agente" value={riskAgentTypeLabel(risk.agentType)} />
        <Field label="Perigo" value={risk.hazard} />
        <Field label="Descrição" value={risk.description} />
        <Field label="Fontes geradoras" value={risk.sources} />
        <Field label="Meios de propagação" value={risk.propagation} />
        <Field
          label="Tempo de exposição"
          value={risk.exposureTime ? exposureTimeLabel(risk.exposureTime) : null}
        />
        <Field label="Possíveis lesões" value={risk.possibleInjuries} />
        <Field label="Código do agente (S-2240)" value={risk.noxiousAgentCode} />
        <Field
          label="Unidade de medida"
          value={risk.measurementUnit ? measurementUnitLabel(risk.measurementUnit) : null}
        />
        <Field
          label="Concentração/intensidade"
          value={formatDecimalInput(risk.concentrationIntensity)}
        />
      </section>

      <ErgonomicEvaluationSection
        riskId={risk.id}
        riskLabel={riskShortLabel(risk.description)}
      />

      <DocumentAttachmentsSection
        relatedEntityType="risk"
        relatedEntityId={risk.id}
        attachHref={
          `/documents/new?relatedEntityType=risk&relatedEntityId=${risk.id}` +
          `&returnTo=${encodeURIComponent(`/risks/${risk.id}`)}` +
          `&returnLabel=${encodeURIComponent(riskShortLabel(risk.description))}`
        }
        description="Documentos vinculados a este risco — laudos técnicos, evidências, ARTs."
      />
    </div>
  );
}
