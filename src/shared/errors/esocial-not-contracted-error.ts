import "server-only";

import { ESOCIAL_NOT_CONTRACTED_MESSAGE } from "@/shared/domains/esocial/transmission";

import { AppError } from "./app-error";

/**
 * Transmissão ao eSocial não contratada (NOB-110, revisão F9): não há certificado nem webservice,
 * e a simulação local está desligada. 409: o pedido conflita com o estado da conta (sem
 * transmissão), não é falha transitória de infraestrutura; repetir não resolve. Nada é gravado.
 */
export class EsocialNotContractedError extends AppError {
  readonly code = "ESOCIAL_NOT_CONTRACTED" as const;
  readonly status = 409;

  constructor(message = ESOCIAL_NOT_CONTRACTED_MESSAGE) {
    super(message);
  }
}
