/**
 * Leituras do editor do PGR que, se falharem, chegam às abas como lista vazia. Devolve o texto do
 * aviso de falha ("os GES vinculados e as revisões") ou `null` quando tudo carregou. Erro ≠ vazio:
 * a página mostra o aviso acima das abas (auditoria final, P2-E).
 */
const LABELS = {
  gesLinks: "os GES vinculados",
  revisions: "as revisões",
  linkedDocuments: "os documentos vinculados",
  technicianDocuments: "os documentos do responsável técnico",
} as const;

export type PgrEditorReads = Record<keyof typeof LABELS, boolean>;

export function pgrEditorReadFailures(reads: PgrEditorReads): string | null {
  const failed = (Object.keys(LABELS) as (keyof typeof LABELS)[])
    .filter((key) => !reads[key])
    .map((key) => LABELS[key]);
  if (failed.length === 0) return null;
  if (failed.length === 1) return failed[0];
  return `${failed.slice(0, -1).join(", ")} e ${failed[failed.length - 1]}`;
}
