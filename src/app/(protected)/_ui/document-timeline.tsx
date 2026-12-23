import type { ReactNode } from "react";

import type { DocumentLifecycle } from "@/shared/domains/documents/lifecycle";

import { DocumentStatusBadge } from "./document-status-badge";

export type DocumentTimelineEvent = {
  id: string;
  /** Data já formatada para exibição. */
  when: string;
  title: ReactNode;
  /** Estado do documento nesse evento; `null` quando o evento não tem estado próprio. */
  lifecycle?: DocumentLifecycle | null;
  /** Detalhes e ações do evento (autoria, hashes, download…). */
  children?: ReactNode;
};

/**
 * Linha do tempo de um documento (F8 · P6, §7.4): só eventos já persistidos (emissões,
 * substituições, cancelamentos, versões), do mais novo para o mais antigo — a ordem vem de quem
 * chama. O estado de cada evento usa o `DocumentStatusBadge` único.
 */
export function DocumentTimeline({
  label,
  events,
}: {
  /** Nome acessível da lista ("Histórico de emissões"). */
  label: string;
  events: readonly DocumentTimelineEvent[];
}) {
  return (
    <ol aria-label={label} className="flex flex-col gap-2">
      {events.map((event) => (
        <li
          key={event.id}
          className="rounded-card flex flex-col gap-2 border border-black/5 bg-white/60 px-3 py-2.5 text-sm"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-text font-semibold">{event.title}</span>
            <time className="text-text-subtle text-xs">{event.when}</time>
            {event.lifecycle ? <DocumentStatusBadge {...event.lifecycle} /> : null}
          </div>
          {event.children}
        </li>
      ))}
    </ol>
  );
}
