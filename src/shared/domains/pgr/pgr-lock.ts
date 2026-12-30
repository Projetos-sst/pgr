import type { PgrSignatureState } from "./pgr-signature";

/**
 * Regra de trava do PGR. Mora em módulo próprio (e não em `pgr-signature.ts`) porque a UI a
 * consome: aquele módulo alcança `node:crypto` pela cadeia de import do token de assinatura,
 * e puxá-lo para um componente cliente quebraria o bundle.
 *
 * Um PGR assinado ou publicado é documento fechado — o que está assinado precisa continuar
 * correspondendo ao que o responsável técnico assinou; mudança posterior entra como nova
 * revisão, não como edição da versão assinada. Publicação é irreversível: uma solicitação de
 * assinatura posterior expirar ou ser cancelada não reabre um documento já publicado.
 *
 * Regra única das duas superfícies de escrita (Server Action e REST) e da UI — o cliente
 * apenas *reflete* este predicado; quem o **impõe** é o servidor (`assertPgrEditable`).
 */
export function isPgrEditLocked(input: {
  signatureState: PgrSignatureState;
  publishedAt: Date | string | null;
}): boolean {
  return input.signatureState === "signed" || input.publishedAt !== null;
}

/**
 * Trava do conteúdo do PGR assinado ou publicado no banco (migration 0137, gatilho
 * `pgr_issued_content_guard`): risco, avaliação, medida, NR-17, vínculo de GES, avaliação
 * psicossocial, textos e dados do próprio PGR. O texto é o mesmo do `RAISE` do gatilho; o servidor
 * o devolve como `VALIDATION` (`toActionError`).
 */
export const PGR_ISSUED_CONTENT_LOCK_CONSTRAINT = "pgr_issued_content_lock";
export const PGR_ISSUED_CONTENT_LOCK_MESSAGE =
  "PGR assinado ou publicado não pode ser alterado: o documento emitido fica congelado. Para mudar riscos, avaliações ou medidas, crie uma nova versão do GES.";

/** NOB-130: assinar, publicar ou reabrir exige enxergar todos os GES do PGR. */
export const PGR_PARTIAL_SCOPE_EMISSION_MESSAGE =
  "Seu acesso não cobre todas as unidades deste PGR. A assinatura, a publicação ou a reabertura precisam ser feitas por quem acessa todos os GES do documento, para que a versão emitida saia completa.";
