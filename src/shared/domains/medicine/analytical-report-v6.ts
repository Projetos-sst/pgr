import type { AnalyticalScheduleAnnex } from "./action-schedule-documents";
import {
  composeAnalyticalReportV5,
  type AnalyticalReportV5Input,
} from "./analytical-report-v5";

/**
 * Relatório analítico do PCMSO, conteúdo v6 (NOB-110, F5b §8.2): o conteúdo v5 inteiro, pela mesma
 * composição (mesmas regras de contagem e a mesma proteção estatística hierárquica), mais o anexo
 * programado × realizado do cronograma anual de ações no campo `schedule` (que a v5 reservava como
 * `not_included`). O anexo é só agregado: nenhum nome, id de pessoa ou meta individual, e nada é
 * publicado por grupo. Versões v1 a v5 arquivadas não mudam (nem o conteúdo nem a renderização).
 */
export const ANALYTICAL_REPORT_SCHEMA_VERSION = 6;

export function composeAnalyticalReportV6(
  input: AnalyticalReportV5Input,
  schedule: AnalyticalScheduleAnnex,
) {
  return {
    ...composeAnalyticalReportV5(input),
    schemaVersion: ANALYTICAL_REPORT_SCHEMA_VERSION,
    schedule,
  };
}
export type AnalyticalReportV6Content = ReturnType<typeof composeAnalyticalReportV6>;
