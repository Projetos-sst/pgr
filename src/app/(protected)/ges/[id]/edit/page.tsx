import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { resolvePageParams } from "@/shared/pagination";
import { getGesAction, listGesJobRolesAction } from "@/shared/server/actions/pgr/ges";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { listGesKnownRisksAction } from "@/shared/server/actions/pgr/ai-risk-suggestion";
import { getGesAnalysisQueueAction } from "@/shared/server/actions/pgr/risk-analysis-queue";

import { PageHeader } from "../../../_ui/list";
import { returnLabel, withReturnTo } from "../../../_ui/return-to";
import { safeReturnTo } from "../../../_ui/safe-return-to";
import { OnboardingTip } from "../../../_components/onboarding-tip";
import { DeleteGes } from "../../_components/delete-ges";
import { GesCopiedNotice } from "../../_components/ges-copied-notice";
import { GesVersionNotice } from "../../_components/ges-version-notice";
import { ExposedWorkersAdjustment } from "../../_components/exposed-workers-adjustment";
import { GesEditDirtyProvider, GesFormWithDirty } from "../_components/ges-edit-dirty";
import { ManageFunctions } from "../_components/manage-functions";
import {
  SuggestRisksSection,
  type GesContextSummary,
} from "../_components/suggest-risks-section";
import { GesRisksSection } from "../_components/ges-risks-section";
import { ExposedEmployeesSection } from "../_components/exposed-employees-section";
import { GesDocumentsSection } from "../_components/ges-documents-section";
import { OptionsLoadError } from "../../../_ui/options-load-error";
import { SectionLoadError } from "../../../_ui/section-load-error";

export const dynamic = "force-dynamic";

/** Página dos funcionários expostos (`?page=`); inválida → 1. */
function pageFrom(value: string | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export default async function EditGesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    onboarding?: string;
    page?: string;
    riskPage?: string | string[];
    copied?: string;
    skippedEpis?: string;
    version?: string;
    replacedInPgrs?: string;
    returnTo?: string;
  }>;
}) {
  const viewer = await requireOfficeStaffPage();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const returnTo = safeReturnTo(sp.returnTo);
  const [gesResult, companiesResult, knownRisksResult, rolesResult, queueResult] =
    await Promise.all([
      getGesAction(id),
      listCompanyOptionsAction(),
      listGesKnownRisksAction(id),
      listGesJobRolesAction(id),
      getGesAnalysisQueueAction(id),
    ]);
  if (!gesResult.ok) notFound();
  const { ges: gesRow, exposed: adjustment } = gesResult.data;
  const companies = companiesResult.ok ? companiesResult.data : [];
  // P2-E (auditoria final): falha de leitura ≠ vazio. Sem os riscos já cadastrados, a sugestão
  // por IA não sabe o que já existe (deixaria duplicar riscos marcados): a seção não abre e diz
  // que a leitura falhou. Sem a fila de análise, "Analisar agora" não some calado.
  const retryHref = withReturnTo(`/ges/${gesRow.id}/edit`, returnTo);
  const context: GesContextSummary = {
    hasProcessDescription: (gesRow.processDescription ?? "").trim() !== "",
    environmentFilled: [
      gesRow.constructionType,
      gesRow.ceilingHeight,
      gesRow.floor,
      gesRow.roof,
      gesRow.lighting,
      gesRow.ventilation,
      gesRow.otherCharacteristics,
    ].filter((value) => (value ?? "").trim() !== "").length,
    roleCount: rolesResult.ok ? rolesResult.data.length : undefined,
  };

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={gesRow.name}
        description="Detalhe, edição e gestão das funções vinculadas."
        backHref={returnTo ?? "/ges"}
        backLabel={returnLabel(returnTo, "Voltar")}
        action={<DeleteGes id={gesRow.id} redirectTo={returnTo ?? "/ges"} hasLabel />}
      />
      {sp.copied === "1" ? <GesCopiedNotice skippedEpis={sp.skippedEpis} /> : null}
      {sp.version === "1" ? (
        <GesVersionNotice replacedInPgrs={sp.replacedInPgrs} />
      ) : null}
      {/* GES recém-criado pela Trilha: a próxima etapa é associar as funções, logo abaixo. */}
      <OnboardingTip stepKey="ges" show={sp.onboarding === "1"} />
      <OptionsLoadError results={[["as empresas", companiesResult]]} />
      <GesEditDirtyProvider>
        <div id="ges-form" className="scroll-mt-24">
          <GesFormWithDirty
            companies={companies}
            ges={gesRow}
            exposedWorkers={adjustment.effective}
            exposedComputed={adjustment.adjusted ? adjustment.computed : undefined}
            returnTo={returnTo ?? undefined}
          />
        </div>
        <ManageFunctions
          gesId={gesRow.id}
          companyId={gesRow.companyId}
          informedExposed={adjustment.informed}
        />
        <ExposedWorkersAdjustment
          gesId={gesRow.id}
          adjustment={adjustment}
          viewerId={viewer.userId}
        />
        {knownRisksResult.ok ? (
          <SuggestRisksSection
            gesId={gesRow.id}
            knownRisks={knownRisksResult.data}
            context={context}
            pendingAnalysis={queueResult.ok ? queueResult.data.queue.length : 0}
            returnTo={returnTo ?? undefined}
          />
        ) : (
          <SectionLoadError
            what="os riscos já cadastrados neste GES (a sugestão de riscos fica indisponível para não duplicar riscos)"
            retryHref={retryHref}
          />
        )}
        {queueResult.ok ? null : (
          <SectionLoadError
            what="os riscos que aguardam análise neste GES"
            retryHref={retryHref}
          />
        )}
      </GesEditDirtyProvider>
      <GesRisksSection
        gesId={gesRow.id}
        page={resolvePageParams({ page: Number(sp.riskPage) }).page}
        onboarding={sp.onboarding === "1"}
        returnTo={returnTo}
      />
      <ExposedEmployeesSection
        gesId={gesRow.id}
        retryHref={retryHref}
        page={pageFrom(sp.page)}
        params={{ onboarding: sp.onboarding }}
      />
      <GesDocumentsSection gesId={gesRow.id} gesName={gesRow.name} returnTo={returnTo} />
    </div>
  );
}
