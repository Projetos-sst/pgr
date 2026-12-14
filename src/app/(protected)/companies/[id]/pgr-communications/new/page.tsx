import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  listPgrCommunicationScopesAction,
  listPgrCommunicationsAction,
} from "@/shared/server/actions/medicine/pgr-communications";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader } from "../../../../_ui/list";
import { SectionLoadError } from "../../../../_ui/section-load-error";
import { CommunicationForm } from "../_components/communication-form";
import { COMMUNICATION_PRIVACY_NOTICE } from "../_components/status";

export const dynamic = "force-dynamic";

/** Nova comunicação ao PGR (NOB-110, F6b): só o coordenador do PCMSO em vigor (D9.1). */
export default async function NewPgrCommunicationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const base = `/companies/${id}/pgr-communications`;
  const [list, scopes] = await Promise.all([
    listPgrCommunicationsAction(id),
    listPgrCommunicationScopesAction(id),
  ]);

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={`Nova comunicação ao PGR — ${company.data.razaoSocial}`}
        backHref={base}
        description="Ato do médico coordenador do PCMSO em vigor. Nada é enviado por e-mail: no PGR externo, o envio é registrado depois."
      />
      <p role="note" className="text-text-subtle text-xs">
        {COMMUNICATION_PRIVACY_NOTICE}
      </p>
      {!list.ok || !scopes.ok ? (
        <SectionLoadError what="os dados da comunicação" retryHref={`${base}/new`} />
      ) : !list.data.canCreate ? (
        <p role="alert" className="text-sm">
          Somente o médico coordenador do PCMSO em vigor desta empresa, com acesso
          vinculado e identidade verificada, envia comunicação ao PGR.
        </p>
      ) : (
        <CommunicationForm
          companyId={id}
          scopes={scopes.data}
          hasPgrModule={list.data.pgr}
        />
      )}
    </div>
  );
}
