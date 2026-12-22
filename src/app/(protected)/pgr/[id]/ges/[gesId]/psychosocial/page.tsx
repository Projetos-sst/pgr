import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getPsychosocialScreenAction } from "@/shared/server/actions/pgr/psychosocial-evaluation";

import { PageHeader, SecondaryLink } from "../../../../../_ui/list";
import { withReturnTo } from "../../../../../_ui/return-to";
import { safeReturnTo } from "../../../../../_ui/safe-return-to";
import { SectionLoadError } from "../../../../../_ui/section-load-error";
import { StatusBadge } from "../../../../../_ui/status-badge";
import {
  PsychosocialEvaluationForm,
  PsychosocialRecordSummary,
  RemovePsychosocialRecordButton,
} from "./psychosocial-evaluation-form";

export const dynamic = "force-dynamic";

const PAGE_DESCRIPTION =
  "Registre os fatores psicossociais no inventário de riscos ou confirme que não foram identificados neste GES.";

export default async function PsychosocialEvaluationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; gesId: string }>;
  searchParams: Promise<{ returnTo?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id, gesId } = await params;
  const sp = await searchParams;
  const returnTo = safeReturnTo(sp.returnTo) ?? `/pgr/${id}?tab=ges`;
  const here = withReturnTo(`/pgr/${id}/ges/${gesId}/psychosocial`, returnTo);
  const screen = await getPsychosocialScreenAction(id, gesId);
  if (!screen.ok) {
    if (screen.error.code === "NOT_FOUND" || screen.error.code === "VALIDATION")
      notFound();
    return (
      <div className="mx-auto flex w-full max-w-[940px] flex-col gap-6 px-6 py-8">
        <PageHeader
          backHref={returnTo}
          title="Avaliação psicossocial"
          description={PAGE_DESCRIPTION}
        />
        <SectionLoadError what="a avaliação psicossocial deste GES" retryHref={here} />
      </div>
    );
  }
  const { gesName, risks, record, campaigns, locked, recordedByName } = screen.data;
  const hasRisks = risks.length > 0;
  const asking = !hasRisks && !locked && !record;
  const newRiskHref = withReturnTo(`/ges/${gesId}/edit#riscos`, here);

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-6 px-6 py-8">
      <PageHeader
        backHref={returnTo}
        title={`Avaliação psicossocial — ${gesName}`}
        description={PAGE_DESCRIPTION}
      />
      {locked ? (
        <div
          role="status"
          className="glass-card flex flex-wrap items-center gap-3 rounded-[20px] p-4"
        >
          <StatusBadge tone="neutral" label="Somente leitura" />
          <p className="text-text text-sm">
            PGR assinado ou publicado: a avaliação psicossocial deste GES não pode ser
            alterada.
          </p>
        </div>
      ) : null}
      <section className="glass-card flex flex-col gap-3 rounded-[20px] p-5 sm:p-6">
        <h2 className="text-text text-base font-extrabold tracking-tight">
          {asking
            ? "Os trabalhadores relataram fatores psicossociais?"
            : "Fatores psicossociais no inventário"}
        </h2>
        {hasRisks ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone="green" label="Identificados no inventário" />
              <p role="status" className="text-text-muted text-sm">
                {locked
                  ? "Fatores psicossociais identificados no inventário."
                  : "Fatores psicossociais identificados no inventário. Nada a registrar aqui."}
              </p>
            </div>
            <ul className="flex flex-col gap-2">
              {risks.map((risk) => (
                <li
                  key={risk.id}
                  className="rounded-lg border border-white/50 p-3 text-sm"
                >
                  <Link
                    href={withReturnTo(`/risks/${risk.id}/edit`, here)}
                    className="text-primary underline"
                  >
                    {risk.description}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {!hasRisks && !asking ? (
          <p role="status" className="text-text-muted text-sm">
            Nenhum risco psicossocial no inventário deste GES.
          </p>
        ) : null}
        {asking ? (
          <>
            <p className="text-text-muted max-w-prose text-sm">
              Se houve relato, cadastre o risco no inventário. Se não houve, registre
              abaixo como a escuta foi feita.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <SecondaryLink href={newRiskHref}>
                Sim: cadastrar risco no inventário
              </SecondaryLink>
              <Link href="#nao-identificados" className="text-primary text-sm underline">
                Não: registrar abaixo
              </Link>
            </div>
          </>
        ) : null}
        {!asking && !locked ? (
          <Link href={newRiskHref} className="text-primary text-sm underline">
            {hasRisks
              ? "Cadastrar outro risco psicossocial neste GES"
              : "Cadastrar risco psicossocial neste GES"}
          </Link>
        ) : null}
      </section>
      {locked ? (
        record ? (
          <PsychosocialRecordSummary record={record} recordedByName={recordedByName} />
        ) : (
          <p role="status" className="text-text-muted text-sm">
            Nenhuma avaliação registrada antes da assinatura.
          </p>
        )
      ) : null}
      {!locked && hasRisks && record ? (
        <div className="flex flex-col gap-3">
          <PsychosocialRecordSummary record={record} recordedByName={recordedByName} />
          <p className="text-text-muted max-w-prose text-sm">
            Este registro contradiz os riscos do inventário. Exclua o registro para manter
            o PGR coerente.
          </p>
          <div>
            <RemovePsychosocialRecordButton pgrId={id} gesId={gesId} />
          </div>
        </div>
      ) : null}
      {!locked && !hasRisks ? (
        <PsychosocialEvaluationForm
          key={record?.recordedAt ?? "new"}
          pgrId={id}
          gesId={gesId}
          returnTo={returnTo}
          record={record}
          recordedByName={recordedByName}
          campaigns={campaigns}
          newCampaignHref="/psychosocial/campaigns/new"
        />
      ) : null}
    </div>
  );
}
