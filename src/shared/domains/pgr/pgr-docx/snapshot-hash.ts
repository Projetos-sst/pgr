import { createHash } from "node:crypto";

import type { PgrDocxExtras } from "./from-consolidated";
import type { PgrDocxStoredOverrides } from "./text-overrides";
import { pgrDocxTextsSha256 } from "./texts-hash";

/** O que entra na identidade da versão do documento do PGR (sem dependência de banco). */
export type PgrSnapshotHashInput = {
  consolidated: unknown;
  extras: PgrDocxExtras | unknown;
  methodology: { classificationBands: unknown };
  textVersion?: { overrides: PgrDocxStoredOverrides } | null;
};

/**
 * Identidade da versão do documento: o que muda o conteúdo (consolidada, extras, faixas da
 * metodologia e textos salvos). É o mesmo hash da conferência, da aprovação e da versão
 * congelada (NOB-130). A ordem das chaves importa: a versão congelada guarda o JSON como texto.
 */
export function pgrSnapshotHash(snapshot: PgrSnapshotHashInput): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        consolidated: snapshot.consolidated,
        extras: snapshot.extras,
        classificationBands: snapshot.methodology.classificationBands,
        textsSha256: pgrDocxTextsSha256(snapshot.textVersion?.overrides ?? {}),
      }),
    )
    .digest("hex");
}
