import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  esocialEventStatusView,
  esocialSystemRecordText,
  eventTypeLabel,
} from "@/shared/domains/esocial/events";
import { getEventAction } from "@/shared/server/actions/esocial/events";

import { PageHeader } from "../../../_ui/list";

export const dynamic = "force-dynamic";

export default async function EsocialDetalhePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const result = await getEventAction(id);
  if (!result.ok) notFound();
  const event = result.data;
  // Revisão F12R: nada foi transmitido; o rótulo vem da regra única (status + protocolo do lote).
  const status = esocialEventStatusView(event);
  const systemRecord = esocialSystemRecordText(event);

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={eventTypeLabel(event.eventType)}
        description={`Status: ${status.label}`}
      />

      {event.stale ? (
        <div role="alert" className="glass-card border border-amber-500/40 p-4 text-sm">
          <p className="font-medium">
            Rascunho desatualizado — gere o S-2220 novamente a partir do ASO assinado.
          </p>
          <ul className="mt-2 list-disc pl-5">
            {event.staleReasons.map((r) => (
              <li key={r.code}>{r.message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {systemRecord ? (
        <div className="glass-card p-4 text-sm">
          <span className="font-medium">Registro do sistema: </span>
          {systemRecord}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">Payload (XML)</h2>
        <pre className="glass-card max-h-[28rem] overflow-auto p-3 text-xs">
          {event.payload}
        </pre>
      </div>

      <Link href="/esocial" className="text-text-subtle text-sm hover:underline">
        ← Voltar
      </Link>
    </div>
  );
}
