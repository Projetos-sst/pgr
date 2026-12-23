import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import { getPgrAction } from "@/shared/server/actions/pgr/pgr";

import { PageHeader } from "../../_ui/list";
import { SectionLoadError } from "../../_ui/section-load-error";
import { GesCopyForm } from "./_components/ges-copy-form";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  from?: string;
  companyId?: string;
  workUnitId?: string;
  pgrId?: string;
}>;

const DESCRIPTION =
  "Cria um GES novo a partir de outro, com funções, riscos e medidas. Os dois ficam independentes.";

export default async function CopyGesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;

  if (!sp.pgrId) {
    return (
      <div className="flex flex-col gap-6 px-6 py-8">
        <PageHeader title="Copiar GES" description={DESCRIPTION} backHref="/ges" />
        <GesCopyForm
          initialSourceId={sp.from}
          initialCompanyId={sp.companyId}
          initialWorkUnitId={sp.workUnitId}
        />
      </div>
    );
  }

  const backHref = `/pgr/${encodeURIComponent(sp.pgrId)}?tab=ges`;
  const pgr = await getPgrAction(sp.pgrId);
  const company = pgr.ok ? await getCompanyAction(pgr.data.companyId) : null;

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Copiar GES"
        description={`${DESCRIPTION} O GES copiado já entra neste PGR.`}
        backHref={backHref}
      />
      {pgr.ok && company?.ok ? (
        <GesCopyForm
          initialSourceId={sp.from}
          initialCompanyId={pgr.data.companyId}
          initialWorkUnitId={pgr.data.workUnitId ?? undefined}
          lockedCompanyName={company.data.razaoSocial}
          pgrId={sp.pgrId}
        />
      ) : (
        <SectionLoadError
          what="a empresa do PGR"
          retryHref={`/ges/copy?pgrId=${encodeURIComponent(sp.pgrId)}`}
        />
      )}
    </div>
  );
}
