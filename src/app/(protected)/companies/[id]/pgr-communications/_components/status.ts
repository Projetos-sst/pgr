import type { CommunicationStatus } from "@/shared/domains/medicine/pgr-communication";

import type { StatusTone } from "../../../../_ui/status-badge";

export const COMMUNICATION_STATUS_TONES: Record<CommunicationStatus, StatusTone> = {
  sent: "amber",
  acknowledged: "amber",
  responded: "green",
  delivered: "green",
  closed: "neutral",
  cancelled: "neutral",
};

/** Aviso fixo de privacidade (desenho 08 §10, R6). */
export const COMMUNICATION_PRIVACY_NOTICE =
  "A comunicação fala de grupo (GES, função ou unidade) e de risco, nunca de um trabalhador: sem nome, CPF, diagnóstico, CID ou resultado individual. A equipe do PGR lê o texto.";

export const formatInstant = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
