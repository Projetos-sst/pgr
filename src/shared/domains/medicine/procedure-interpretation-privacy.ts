import type { ExternalAsoDivergence } from "./aso-external-conference";

/**
 * Sigilo da interpretação individual (normal/alterado) do exame complementar (NOB-110, auditoria
 * final 29/12, P2-01 reclassificado P1). Decisão do tech lead, conservadora até a definição formal
 * do Dr. Alcides: a equipe administrativa do escritório (owner/colaborador sem papel clínico) recebe
 * só o operacional — exame realizado, data, situação do resultado (disponível/pendente), pendência
 * clínica e recibo de entrega — e nunca a interpretação. Recebem a interpretação só o médico
 * examinador do exame e o coordenador do PCMSO em vigor, pela conta vinculada e com identidade
 * verificada (a mesma regra de quem a registra: `canInterpretResults` e o gatilho da 0101).
 *
 * Aplicado no servidor, no núcleo comum à Server Action e ao REST, antes de qualquer resposta: a
 * tela só reflete o que chega. As contas internas (conferência, carimbo, pendência clínica) seguem
 * com o dado completo, no servidor.
 */
export const INTERPRETATION_RESTRICTED_LABEL = "interpretação restrita à equipe clínica";

export type InterpretationRestricted = { interpretationRestricted?: true };

/** Linha de complementar sem a interpretação, marcada como restrita (não "não informada"). */
export function withoutInterpretation<T extends { resultInterpretation?: string | null }>(
  row: T,
): T & InterpretationRestricted {
  return { ...row, resultInterpretation: null, interpretationRestricted: true };
}

export function procedureRowsForViewer<
  T extends { resultInterpretation?: string | null },
>(rows: readonly T[], clinicalViewer: boolean): (T & InterpretationRestricted)[] {
  return clinicalViewer ? [...rows] : rows.map(withoutInterpretation);
}

/**
 * Pendência clínica do ASO externo ("complementar a revisar pelo coordenador"): para quem não é
 * clínico, continua a pendência, sem dizer se o resultado está alterado ou sem interpretação.
 */
export function clinicalPendenciesForViewer<T extends ExternalAsoDivergence>(
  list: readonly T[],
  clinicalViewer: boolean,
): T[] {
  if (clinicalViewer) return [...list];
  return list.map((d) =>
    d.field === "alteredResult" ? { ...d, found: INTERPRETATION_RESTRICTED_LABEL } : d,
  );
}
