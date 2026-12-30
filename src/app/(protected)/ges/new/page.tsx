import { z } from "zod";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { getPgrAction } from "@/shared/server/actions/pgr/pgr";

import { PageHeader } from "../../_ui/list";
import { OnboardingTip } from "../../_components/onboarding-tip";
import { GesForm } from "../_components/ges-form";
import { scopeCompaniesToPgr } from "../_components/pgr-scope";
import { OptionsLoadError } from "../../_ui/options-load-error";
import { hrefWithParams, ListErrorState } from "../../_ui/list-error-state";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  companyId?: string;
  onboarding?: string;
  pgrId?: string;
}>;

export default async function NewGesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const requestedPgrId = z.guid().safeParse(sp.pgrId).data;
  const [result, pgrResult] = await Promise.all([
    listCompanyOptionsAction(),
    requestedPgrId ? getPgrAction(requestedPgrId) : null,
  ]);
  const pgr = pgrResult?.ok ? pgrResult.data : null;
  const companies = scopeCompaniesToPgr(
    result.ok ? result.data : [],
    pgr?.companyId ?? null,
  );
  const pgrId = pgr?.id;
  // `?companyId=` (de volta da nova unidade de obra) só pré-seleciona empresa que a sessão
  // já enxerga.
  const initialCompanyId =
    pgr?.companyId ??
    (companies.some((c) => c.id === sp.companyId) ? sp.companyId : undefined);
  const onboarding = sp.onboarding === "1";
  // P2-E (auditoria final): o PGR de origem pedido (`?pgrId=`) não foi lido. Abrir o formulário
  // sem ele descartaria o vínculo em silêncio (o GES nasceria solto, fora do PGR). A página diz
  // que a leitura falhou e oferece tentar de novo; não abre o formulário sem o contexto.
  if (requestedPgrId && pgrResult && !pgrResult.ok) {
    return (
      <div className="flex flex-col gap-6 px-6 py-8">
        <PageHeader
          title="Novo GES"
          description="Empresa → unidade de obra (cascata)."
          backHref={`/pgr/${requestedPgrId}?tab=ges`}
          backLabel="Voltar ao PGR"
        />
        <ListErrorState
          title="Não foi possível carregar o PGR deste GES"
          description="O GES seria criado fora do PGR de origem. Tente de novo; se o PGR não existir mais ou estiver fora do seu acesso, cadastre o GES pela lista de GES."
          code={pgrResult.error.code}
          retryHref={hrefWithParams("/ges/new", {
            pgrId: requestedPgrId,
            companyId: sp.companyId,
            onboarding: sp.onboarding,
          })}
        />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Novo GES"
        description="Empresa → unidade de obra (cascata)."
        backHref={pgrId ? `/pgr/${pgrId}?tab=ges` : "/ges"}
        backLabel={pgrId ? "Voltar ao PGR" : undefined}
      />
      <OnboardingTip stepKey="ges" show={onboarding} />
      <OptionsLoadError results={[["as empresas", result]]} />
      <GesForm
        companies={companies}
        initialCompanyId={initialCompanyId}
        onboarding={onboarding}
        pgrId={pgrId}
      />
    </div>
  );
}
