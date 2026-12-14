import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { COMMUNICATION_DESTINATION_LABELS } from "@/shared/domains/medicine/pgr-communication";
import { listPgrCommunicationsAction } from "@/shared/server/actions/medicine/pgr-communications";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader, PrimaryLink } from "../../../_ui/list";
import { SectionLoadError } from "../../../_ui/section-load-error";
import { StatusBadge } from "../../../_ui/status-badge";
import {
  COMMUNICATION_PRIVACY_NOTICE,
  COMMUNICATION_STATUS_TONES,
  formatInstant,
} from "./_components/status";

export const dynamic = "force-dynamic";

/**
 * Comunicações da Medicina ao PGR da empresa (NOB-110, F6b, lacuna 9; NR-7 7.5.5, 7.5.19.4,
 * 7.5.19.5 d). A mesma lista serve à equipe da Medicina e à do PGR (R10). "Nova comunicação" só
 * aparece para o coordenador do PCMSO em vigor (D9.1).
 */
export default async function PgrCommunicationsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const result = await listPgrCommunicationsAction(id);
  const base = `/companies/${id}/pgr-communications`;

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={`Comunicações da Medicina ao PGR — ${company.data.razaoSocial}`}
        backHref={`/companies/${id}/pcmso`}
        description="O médico coordenador do PCMSO informa os responsáveis pelo PGR sobre inconsistência no inventário de riscos, possível exposição excessiva ou necessidade de reavaliar o PGR. A equipe do PGR dá ciência e responde."
        action={
          result.ok && result.data.canCreate ? (
            <PrimaryLink href={`${base}/new`}>Nova comunicação</PrimaryLink>
          ) : undefined
        }
      />
      <p role="note" className="text-text-subtle text-xs">
        {COMMUNICATION_PRIVACY_NOTICE}
      </p>
      <section className="glass-card flex flex-col gap-4 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Comunicações</h2>
        {!result.ok ? (
          result.error.code === "FORBIDDEN" ? (
            <p role="alert">{result.error.message}</p>
          ) : (
            <SectionLoadError what="as comunicações ao PGR" retryHref={base} />
          )
        ) : result.data.items.length === 0 ? (
          <p className="text-text-subtle">
            Nenhuma comunicação da Medicina ao PGR desta empresa.
            {result.data.canCreate
              ? " Use “Nova comunicação” para informar os responsáveis pelo PGR."
              : ""}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {result.data.items.map((c) => (
              <li
                key={c.id}
                className="rounded-field flex flex-col gap-1 border border-white/60 bg-white/40 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-0.5">
                  <Link
                    href={`${base}/${c.id}`}
                    className="text-text font-semibold underline"
                  >
                    {c.subject}
                  </Link>
                  <span className="text-text-muted">
                    {c.basisLabel} · {c.scopeLabel} ·{" "}
                    {COMMUNICATION_DESTINATION_LABELS[c.destination]}
                  </span>
                  <span className="text-text-subtle text-xs">
                    Enviada em {formatInstant(c.createdAt)}
                    {c.authorName ? ` por ${c.authorName}` : ""}
                    {c.availableEvents.length ? " · há ação para você" : ""}
                  </span>
                </div>
                <StatusBadge
                  tone={COMMUNICATION_STATUS_TONES[c.status]}
                  label={c.statusLabel}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
