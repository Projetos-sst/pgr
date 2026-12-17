import { isLocalRuntimeFor, type RuntimeEnv } from "@/shared/api/dev-bypass";

/**
 * Transmissão ao eSocial (NOB-110, revisão F9, P0). Não existe certificado digital nem cliente do
 * webservice do governo: nenhum evento sai do sistema. Envio do lote e consulta do retorno ficam
 * FECHADOS por padrão (`ESOCIAL_NOT_CONTRACTED`, nada é gravado). A única exceção é a simulação
 * local, rotulada como tal, que só liga com `ESOCIAL_TRANSMISSION=simulation` (valor exato) e em
 * máquina local ou de teste, pela mesma regra do bypass dev (NOB-162): impossível em deploy.
 * O XML de rascunho (relatório e S-2220 do ASO) continua disponível nos dois casos.
 */
export type EsocialTransmissionStatus = "not_contracted" | "simulation";

export const ESOCIAL_NOT_CONTRACTED_MESSAGE =
  "A transmissão ao eSocial não está contratada; nada foi enviado.";
export const ESOCIAL_SIMULATION_PROTOCOL_PREFIX = "SIMULADO-";
export const ESOCIAL_SIMULATION_RESPONSE =
  "Simulação local: nenhum evento foi transmitido ao eSocial.";

/** Motivo curto para botões desabilitados. */
export const ESOCIAL_NOT_CONTRACTED_REASON = "Transmissão não contratada";
export const ESOCIAL_SIMULATION_LABEL = "Simulação";
/** Status pós-envio gravado pelo fluxo falso antigo (protocolo sem `SIMULADO-`). */
export const ESOCIAL_LEGACY_RECORD_LABEL = "Registro anterior: não houve transmissão";

export type EsocialTransmissionEnv = RuntimeEnv & { ESOCIAL_TRANSMISSION?: string };

export function esocialTransmissionStatusFor(
  env: EsocialTransmissionEnv,
): EsocialTransmissionStatus {
  if (env.ESOCIAL_TRANSMISSION !== "simulation") return "not_contracted";
  return isLocalRuntimeFor(env) ? "simulation" : "not_contracted";
}
