import type { PgrInput } from "./pgr";

/**
 * Responsável técnico sugerido para um PGR novo (F8 · P7, U-14, decisão D-12). Não há cadastro
 * de responsáveis técnicos: o dado vive só nas colunas do próprio PGR (`responsible`,
 * `registration_type`, `registration_number`). A sugestão vem, então, dos PGRs já cadastrados
 * da mesma empresa — leitura, sem tabela nova — e só quando há um ÚNICO responsável elegível
 * entre eles (mesmo nome, tipo e número de registro). Dois ou mais responsáveis diferentes é
 * ambíguo: nada é pré-preenchido. A sugestão é editável; nada é gravado por ela.
 */
export type ResponsibleSuggestion = {
  responsible: string;
  registrationType: PgrInput["registrationType"];
  registrationNumber: string;
};

type PgrResponsibleRow = {
  responsible: string | null;
  registrationType: PgrInput["registrationType"];
  registrationNumber: string | null;
};

const keyOf = (row: ResponsibleSuggestion) =>
  [
    row.responsible.toLocaleLowerCase("pt-BR"),
    row.registrationType,
    row.registrationNumber.toLocaleUpperCase("pt-BR"),
  ].join("\u0000");

/** Responsáveis distintos entre os PGRs (sem os PGRs sem responsável), na ordem recebida. */
export function distinctResponsibles(
  rows: readonly PgrResponsibleRow[],
): ResponsibleSuggestion[] {
  const candidates = new Map<string, ResponsibleSuggestion>();
  for (const row of rows) {
    const responsible = row.responsible?.trim() ?? "";
    if (!responsible) continue; // PGR sem responsável não é candidato
    const candidate = {
      responsible,
      registrationType: row.registrationType,
      registrationNumber: row.registrationNumber?.trim() ?? "",
    };
    const key = keyOf(candidate);
    if (!candidates.has(key)) candidates.set(key, candidate);
  }
  return [...candidates.values()];
}

export function soleResponsibleSuggestion(
  rows: readonly PgrResponsibleRow[],
): ResponsibleSuggestion | null {
  const candidates = distinctResponsibles(rows);
  return candidates.length === 1 ? candidates[0] : null;
}
