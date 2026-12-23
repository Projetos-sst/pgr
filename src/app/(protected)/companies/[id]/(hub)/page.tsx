import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { createInArea } from "@/shared/domains/platform/capabilities";
import { loadEffectiveCapabilities } from "@/shared/server/platform/capabilities";
import { getPgrExemptionScreenAction } from "@/shared/server/actions/pgr/pgr-exemption";
import { loadCompanyTrail } from "@/shared/server/platform/onboarding-progress";

import { PageHeader } from "../../../_ui/list";
import { ListErrorState } from "../../../_ui/list-error-state";
import { CompanyIcon } from "../../_components/company-icon";
import { PgrExemptionSection } from "../pgr-exemption/exemption-section";
import { CompanyHub } from "./_components/company-hub";

export const dynamic = "force-dynamic";

/**
 * Hub da empresa (F8 · P5, §5.5): a porta de entrada única de uma empresa — serviços, trilha
 * de cada serviço com o próximo passo, estado do PGR e do PCMSO e as páginas da empresa
 * agrupadas (`companyHubSections`).
 *
 * Uma leitura (a trilha completa da empresa, `getCompanyTrailAction`: uma transação `withOrg`,
 * um savepoint por grupo de fatos, sem N+1). O id da URL é só um filtro: outro tenant ou fora do
 * escopo do colaborador → `notFound()`. A página fica no grupo `(hub)` para que o `loading.tsx`
 * dela valha só aqui, e não nas subpáginas de `/companies/[id]/*`.
 */
export default async function CompanyHubPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireOfficeStaffPage();
  const { id } = await params;
  // A seção da Medicina já depende do serviço e da área Saúde desta empresa (trilha); os links de
  // cadastro dependem, além disso, da escrita confirmada na área (§10, F8 · M2).
  const writeHealth = createInArea("health");
  const [trail, caps, pgrExemption] = await Promise.all([
    loadCompanyTrail(id),
    loadEffectiveCapabilities(session, [writeHealth]),
    getPgrExemptionScreenAction(id),
  ]);
  if (
    !trail.ok &&
    (trail.error.code === "NOT_FOUND" || trail.error.code === "VALIDATION")
  )
    notFound();

  if (!trail.ok)
    return (
      <div className="flex flex-col gap-6 px-4 pt-8 pb-10 sm:px-[30px]">
        <PageHeader icon={<CompanyIcon />} title="Empresa" backHref="/companies" />
        <ListErrorState
          code={trail.error.code}
          title="Não foi possível carregar a empresa"
          description="Isso não significa que a empresa não tem serviços nem documentos. Tente novamente."
          retryHref={`/companies/${encodeURIComponent(id)}`}
        />
      </div>
    );

  return (
    <div className="flex flex-col gap-6 px-4 pt-8 pb-10 sm:px-[30px]">
      <div className="flex flex-col gap-1">
        <p className="text-primary font-mono text-[11px] font-semibold tracking-[0.18em] uppercase">
          Empresa
        </p>
        <PageHeader
          icon={<CompanyIcon />}
          title={trail.data.name}
          backHref="/companies"
          description="Serviços, documentos, próximo passo e as páginas desta empresa."
          action={
            <Link
              href={`/companies/${encodeURIComponent(trail.data.companyId)}/edit`}
              className="glass-input text-text flex h-11 items-center rounded-xl px-[18px] text-[13px] font-bold"
            >
              Editar dados
            </Link>
          }
        />
      </div>
      <CompanyHub trail={trail.data} canWriteHealth={caps.can(writeHealth)} />
      {pgrExemption.ok || pgrExemption.error.code !== "FORBIDDEN" ? (
        <PgrExemptionSection
          companyId={id}
          result={pgrExemption}
          canManage={session.role === "owner"}
        />
      ) : null}
    </div>
  );
}
