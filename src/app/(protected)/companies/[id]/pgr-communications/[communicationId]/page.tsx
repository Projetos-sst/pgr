import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { COMMUNICATION_DESTINATION_LABELS } from "@/shared/domains/medicine/pgr-communication";
import { getPgrCommunicationAction } from "@/shared/server/actions/medicine/pgr-communications";
import { listActionPlansAction } from "@/shared/server/actions/safety/action-plans";

import { PageHeader } from "../../../../_ui/list";
import { SectionLoadError } from "../../../../_ui/section-load-error";
import { StatusBadge } from "../../../../_ui/status-badge";
import { CommunicationEvents } from "../_components/communication-events";
import {
  COMMUNICATION_PRIVACY_NOTICE,
  COMMUNICATION_STATUS_TONES,
  formatInstant,
} from "../_components/status";

export const dynamic = "force-dynamic";

const fmtDate = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");

/**
 * Uma comunicação da Medicina ao PGR (NOB-110, F6b): texto do médico, grupo, situação e eventos.
 * Os botões só aparecem para quem pode registrar cada evento (o banco repete a regra).
 */
export default async function PgrCommunicationPage({
  params,
}: {
  params: Promise<{ id: string; communicationId: string }>;
}) {
  await requireOfficeStaffPage();
  const { id, communicationId } = await params;
  const base = `/companies/${id}/pgr-communications`;
  const result = await getPgrCommunicationAction(communicationId);
  if (!result.ok && result.error.code === "NOT_FOUND") notFound();
  if (result.ok && result.data.companyId !== id) notFound();
  if (!result.ok)
    return (
      <div className="flex flex-col gap-6 px-6 py-8">
        <PageHeader title="Comunicação ao PGR" backHref={base} />
        {result.error.code === "FORBIDDEN" ? (
          <p role="alert">{result.error.message}</p>
        ) : (
          <SectionLoadError
            what="a comunicação"
            retryHref={`${base}/${communicationId}`}
          />
        )}
      </div>
    );
  const c = result.data;
  const pgrTeamActs = c.availableEvents.includes("responded");
  const plans = pgrTeamActs
    ? await listActionPlansAction({
        originType: "medical_communication",
        originId: c.id,
        pageSize: 50,
      })
    : null;
  const planOptions =
    plans && plans.ok ? plans.data.rows.map((p) => ({ id: p.id, label: p.what })) : [];

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={c.subject}
        backHref={base}
        description={`${c.basisLabel} · ${c.scopeLabel} · ${COMMUNICATION_DESTINATION_LABELS[c.destination]}`}
      />
      <p role="note" className="text-text-subtle text-xs">
        {COMMUNICATION_PRIVACY_NOTICE}
      </p>
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-text text-base font-semibold">Comunicação</h2>
          <StatusBadge
            tone={COMMUNICATION_STATUS_TONES[c.status]}
            label={c.statusLabel}
          />
        </div>
        <p className="text-text-subtle text-xs">
          Enviada em {formatInstant(c.createdAt)}
          {c.authorName ? ` por ${c.authorName} (coordenador do PCMSO)` : ""}
        </p>
        {c.smallGroupWarning ? (
          <p role="note" className="rounded-lg bg-amber-50 p-3 text-amber-900">
            {c.smallGroupWarning}
          </p>
        ) : null}
        <p className="text-text whitespace-pre-line">{c.description}</p>
      </section>
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Histórico</h2>
        {c.events.length === 0 ? (
          <p className="text-text-subtle">Nenhum evento: aguardando a ciência.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {c.events.map((e) => (
              <li key={e.id} className="border-border rounded-lg border p-3">
                <p className="text-text font-semibold">
                  {e.label} · {formatInstant(e.recordedAt)}
                </p>
                {e.deliveredOn ? (
                  <p className="text-text-subtle">Envio em {fmtDate(e.deliveredOn)}</p>
                ) : null}
                {e.note ? <p className="whitespace-pre-line">{e.note}</p> : null}
                {e.actionPlanId ? (
                  <Link href={`/action-plans/${e.actionPlanId}`} className="underline">
                    Plano de ação vinculado
                  </Link>
                ) : null}
              </li>
            ))}
          </ol>
        )}
        {pgrTeamActs ? (
          <p>
            <Link
              href={`/action-plans/new?originType=medical_communication&originId=${c.id}`}
              className="underline"
            >
              Criar plano de ação a partir desta comunicação
            </Link>
          </p>
        ) : null}
        <CommunicationEvents
          communicationId={c.id}
          availableEvents={c.availableEvents}
          actionPlans={planOptions}
          actionPlansError={plans && !plans.ok ? plans.error.message : null}
        />
      </section>
    </div>
  );
}
