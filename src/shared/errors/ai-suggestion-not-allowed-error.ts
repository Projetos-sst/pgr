import "server-only";

import { AppError } from "./app-error";

/**
 * Sugestão por IA recusada pela origem do plano (revisão F12R, P2): incidente/acidente é dado de
 * saúde P0 e nunca vai à IA; só o risco é aceito (`aiSuggestionBlockedReason`). 422: o pedido é
 * bem formado, mas a regra de domínio não o aceita para essa origem; repetir não resolve.
 * Lançado antes da cota e do provedor: nada é enviado e nenhuma cota é consumida.
 */
export class AiSuggestionNotAllowedError extends AppError {
  readonly code = "AI_SUGGESTION_NOT_ALLOWED" as const;
  readonly status = 422;

  constructor(message: string) {
    super(message);
  }
}
