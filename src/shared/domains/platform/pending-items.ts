export type PendingItem = {
  id: string;
  primary: string;
  secondary: string;
  href: string;
};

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
};
