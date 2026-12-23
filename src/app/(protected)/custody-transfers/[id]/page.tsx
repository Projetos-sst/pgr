import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { formatInstantDate } from "@/shared/dates";
import { getCustodyTransferAction } from "@/shared/server/actions/medicine/custody-transfers";

import { PageHeader } from "../../_ui/list";
import { CustodyEvents } from "./custody-events";

export const dynamic = "force-dynamic";

const fmt = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Termo de transferência de prontuários (NOB-110, F6b; NR-7 7.6.1.2). Contagens para quem tem
 * Medicina na empresa; lista nominal só para o owner e os médicos anterior e sucessor (D3.4).
 * Nada é copiado nem movido: o acesso clínico já segue o coordenador em vigor.
 */
export default async function CustodyTransferPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const result = await getCustodyTransferAction(id);
  if (!result.ok && result.error.code === "NOT_FOUND") notFound();
  const header = (
    <PageHeader
      title="Termo de transferência de prontuários"
      backHref={result.ok ? `/companies/${result.data.companyId}/pcmso-coordinator` : "/"}
      description="Substituído o médico responsável pelo PCMSO, os prontuários são formalmente transferidos ao sucessor (NR-7 7.6.1.2)."
    />
  );
  if (!result.ok)
    return (
      <div className="mx-auto flex w-full max-w-[940px] flex-col gap-6 px-6 py-8">
        {header}
        <p role="alert" className="glass-card rounded-xl p-5 text-sm text-amber-900">
          {result.error.message}
        </p>
      </div>
    );
  const t = result.data;
  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-6 px-6 py-8">
      {header}
      <section className="glass-card flex flex-col gap-2 rounded-xl p-5 text-sm">
        <p>
          <strong>{t.statusLabel}</strong> · termo de {fmt(t.transferOn)}
        </p>
        <p>
          De <strong>{t.fromMedicoName}</strong> para{" "}
          <strong>{t.toMedicoName ?? "— sem sucessor (guarda pela organização)"}</strong>
        </p>
        <p>
          {t.counts.employees} trabalhador(es) · {t.counts.exams} exame(s) com prontuário
          nesta empresa
        </p>
        {t.physicalArchiveNote ? <p>Acervo físico: {t.physicalArchiveNote}</p> : null}
        {t.custodianNote ? <p>Guarda: {t.custodianNote}</p> : null}
        <p className="text-text-subtle font-mono text-xs break-all">
          SHA-256 do inventário: {t.inventorySha256}
        </p>
        {/* §13, resíduo 8: PDF do termo (binário do REST), sem lista nominal nem dado clínico. */}
        <p>
          <a
            href={`/api/v1/custody-transfers/${t.id}/pdf`}
            className="text-text font-semibold underline"
          >
            Baixar PDF do termo
          </a>
        </p>
      </section>
      <section className="glass-card flex flex-col gap-2 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Trabalhadores do termo</h2>
        {t.items === null ? (
          <p className="text-text-subtle">
            A lista nominal é visível só ao responsável pelo escritório e aos médicos
            anterior e sucessor.
          </p>
        ) : t.items.length === 0 ? (
          <p className="text-text-subtle">Nenhum exame registrado nesta empresa.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {t.items.map((i) => (
              <li key={i.employeeId}>
                {i.employeeName} · {i.examCount} exame(s)
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="glass-card flex flex-col gap-2 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Registro</h2>
        {t.events.length === 0 ? (
          <p className="text-text-subtle">Nenhum evento registrado.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {t.events.map((e, idx) => (
              <li key={idx}>
                {e.label} · {formatInstantDate(e.recordedAt)}
                {e.note ? `: ${e.note}` : ""}
              </li>
            ))}
          </ul>
        )}
        <CustodyEvents transferId={t.id} availableEvents={t.availableEvents} />
      </section>
    </div>
  );
}
