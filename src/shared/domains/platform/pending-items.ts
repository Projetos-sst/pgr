import type { PendingProviderView } from "./pending-providers";

export type PendingItem = {
  id: string;
  primary: string;
  secondary: string;
  href: string;
  /** Já passou do prazo (quando o grupo distingue). */
  overdue?: boolean;
};

/** Grupos legados (top 5 de cada um, com link à origem). Mantidos na REST por compatibilidade. */
export type PendingItemGroups = {
  pgrsExpired: PendingItem[];
  controlsOverdue: PendingItem[];
  episLowStock: PendingItem[];
  /**
   * NOB-110 (F6a, lacuna 5): exames de mudança de riscos pendentes (a avaliar, exigido ou atrasado;
   * NR-7 7.5.10). Só nome, prazo e situação; nada clínico. Lista curta + total.
   */
  riskChangeExamsPending: PendingItem[];
  riskChangeExamsPendingTotal: number;
  /** Dos pendentes, quantos já passaram do prazo (data da mudança). */
  riskChangeExamsOverdueTotal: number;
  /**
   * NOB-110 (F6b, lacuna 9): comunicações da Medicina ao PGR em aberto (NR-7 7.5.5, 7.5.19.4,
   * 7.5.19.5 d). Empresa, assunto e situação; sem trabalhador e sem dado clínico.
   */
  medicalCommunicationsOpen: PendingItem[];
  medicalCommunicationsOpenTotal: number;
  /**
   * NOB-110 (F6b, lacuna 10): CAT indicada pelo médico, sem desfecho da organização (NR-7
   * 7.5.19.5). Nome, natureza e data do evento; sem CID nem diagnóstico.
   */
  catNoticesPending: PendingItem[];
  catNoticesPendingTotal: number;
  /**
   * NOB-110 (F6b, lacuna 3; NR-7 7.6.1.2): termo de transferência de prontuários aguardando o
   * aceite do sucessor, a declaração de guarda ou com prontuários não recebidos. Só contagens.
   */
  custodyTransfersPending: PendingItem[];
  custodyTransfersPendingTotal: number;
  /**
   * NOB-110 (F6c2, lacuna 8; NR-7 7.3.2 l): GES com trabalhadores de imunização pendente ou
   * atrasada (requisito do coordenador do PCMSO). Empresa, GES e contagens; nunca o nome da
   * pessoa nem a vacina de alguém (o RH vê só a situação).
   */
  immunizationPending: PendingItem[];
  immunizationPendingTotal: number;
  /** Dos GES pendentes, quantos têm reforço atrasado. */
  immunizationOverdueTotal: number;
};

/** F8 · P9: as Pendências da sessão, um item por provedor visível (`pending-providers.ts`). */
export type PendingOverview = { providers: PendingProviderView[] };

/** Resposta de `GET /api/v1/pending-items`: os grupos de antes + `providers[]` (só acréscimo). */
export type PendingItemsView = PendingItemGroups & PendingOverview;
