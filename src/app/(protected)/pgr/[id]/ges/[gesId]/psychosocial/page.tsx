import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { todayInSaoPaulo } from "@/shared/dates";
import { getPsychosocialScreenAction } from "@/shared/server/actions/pgr/psychosocial-evaluation";

import { PageHeader } from "../../../../../_ui/list";
import { withReturnTo } from "../../../../../_ui/return-to";
import { safeReturnTo } from "../../../../../_ui/safe-return-to";
import {
  LockedPsychosocialEvaluation,
  PsychosocialEvaluationForm,
} from "./psychosocial-evaluation-form";

export const dynamic = "force-dynamic";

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
  const screen = await getPsychosocialScreenAction(id, gesId);
  if (!screen.ok) {
    if (screen.error.code === "NOT_FOUND" || screen.error.code === "VALIDATION")
      notFound();
    return (
      <div className="flex flex-col gap-3 p-6">
        <p role="alert">{screen.error.message}</p>
        <Link href={returnTo} className="text-primary underline">
          Voltar
        </Link>
      </div>
    );
  }
  const { gesName, risks, record, campaigns, locked, recordedByName } = screen.data;
  const here = withReturnTo(`/pgr/${id}/ges/${gesId}/psychosocial`, returnTo);

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-6 px-6 py-8">
      <PageHeader
        backHref={returnTo}
        title={`Avaliação psicossocial — ${gesName}`}
        description="Registre os fatores psicossociais no inventário de riscos ou confirme que não foram identificados neste GES."
      />
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5">
        <h2 className="text-text text-base font-semibold">
          Fatores psicossociais no inventário
        </h2>
        {risks.length === 0 ? (
          <p role="status" className="text-text-subtle text-sm">
            Nenhum risco psicossocial cadastrado neste GES.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {risks.map((risk) => (
              <li key={risk.id} className="rounded-lg border border-white/50 p-3 text-sm">
                <Link
                  href={withReturnTo(`/risks/${risk.id}/edit`, here)}
                  className="text-primary underline"
                >
                  {risk.description}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link
          href={withReturnTo(`/ges/${gesId}/edit#riscos`, here)}
          className="text-primary text-sm underline"
        >
          Cadastrar risco psicossocial neste GES
        </Link>
      </section>
      {locked ? (
        <LockedPsychosocialEvaluation record={record} recordedByName={recordedByName} />
      ) : (
        <PsychosocialEvaluationForm
          key={record?.recordedAt ?? "new"}
          pgrId={id}
          gesId={gesId}
          returnTo={returnTo}
          record={record}
          recordedByName={recordedByName}
          campaigns={campaigns}
          today={todayInSaoPaulo()}
        />
      )}
    </div>
  );
}
