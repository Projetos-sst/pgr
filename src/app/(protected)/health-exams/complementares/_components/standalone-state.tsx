import {
  STANDALONE_STATE_LABELS,
  type StandaloneProcedureState,
} from "@/shared/domains/medicine/standalone-procedures";

import { StatusBadge, type StatusTone } from "../../../_ui/data-list";

const STATE_TONE: Record<StandaloneProcedureState, StatusTone> = {
  annulled: "neutral",
  pending_result: "blue",
  awaiting_delivery: "amber",
  physical_copy_requested: "amber",
  delivered_registered: "indigo",
  delivered_proven: "green",
};

/** Situação do complementar avulso (derivada no servidor; nunca o resultado). */
export function StandaloneStateBadge({ state }: { state: StandaloneProcedureState }) {
  return (
    <StatusBadge tone={STATE_TONE[state]}>{STANDALONE_STATE_LABELS[state]}</StatusBadge>
  );
}

export function formatDateBr(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export function formatDateTimeBrSp(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(iso));
}
