import { SectionLoadError } from "./section-load-error";

/**
 * Seletores que vêm da página (F8 · P11, §6 "Erro de leitura"): quando a leitura de uma lista
 * de opções falha, o formulário ainda abre, mas o seletor ficaria vazio sem dizer por quê.
 * Este aviso diz quais listas falharam — erro ≠ vazio — e pede para recarregar.
 * `results`: pares [o que é ("as empresas"), resultado da Action].
 */
export function OptionsLoadError({
  results,
}: {
  results: readonly (readonly [string, { ok: boolean }])[];
}) {
  const failed = results.filter(([, result]) => !result.ok).map(([what]) => what);
  if (failed.length === 0) return null;
  const list =
    failed.length === 1
      ? failed[0]
      : `${failed.slice(0, -1).join(", ")} e ${failed[failed.length - 1]}`;
  return <SectionLoadError what={`${list} dos seletores deste formulário`} />;
}
