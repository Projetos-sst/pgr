import type { PendingProviderView } from "./pending-providers";

export type PendingItem = {
  id: string;
  primary: string;
  secondary: string;
  href: string;
};

/** Grupos legados (top 5 de cada um, com link à origem). Mantidos na REST por compatibilidade. */
export type PendingItemGroups = {
  pgrsExpired: PendingItem[];
  controlsOverdue: PendingItem[];
  episLowStock: PendingItem[];
};

/** F8 · P9: as Pendências da sessão, um item por provedor visível (`pending-providers.ts`). */
export type PendingOverview = { providers: PendingProviderView[] };

/** Resposta de `GET /api/v1/pending-items`: os grupos de antes + `providers[]` (só acréscimo). */
export type PendingItemsView = PendingItemGroups & PendingOverview;
