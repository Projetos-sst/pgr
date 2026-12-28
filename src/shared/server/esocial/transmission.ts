import "server-only";

import { currentRuntimeEnv } from "@/shared/api/dev-bypass";
import {
  esocialTransmissionStatusFor,
  type EsocialTransmissionStatus,
} from "@/shared/domains/esocial/transmission";
import { EsocialNotContractedError } from "@/shared/errors/esocial-not-contracted-error";

/** Situação da transmissão no ambiente atual (lida a cada chamada). */
export function esocialTransmissionStatus(): EsocialTransmissionStatus {
  return esocialTransmissionStatusFor({
    ...currentRuntimeEnv(),
    ESOCIAL_TRANSMISSION: process.env.ESOCIAL_TRANSMISSION,
  });
}

/** Falha fechada: sem a simulação local ligada, recusa antes de ler ou gravar qualquer coisa. */
export function assertEsocialSimulation(): "simulation" {
  if (esocialTransmissionStatus() !== "simulation") throw new EsocialNotContractedError();
  return "simulation";
}
