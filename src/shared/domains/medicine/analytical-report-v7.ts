import type { AnalyticalScheduleAnnex } from "./action-schedule-documents";
import { inscriptionKey } from "./aso-external-conference";
import type { AnalyticalReportV5Input } from "./analytical-report-v5";
import { composeAnalyticalReportV6 } from "./analytical-report-v6";
import { CUSTODY_STATUS_LABELS, type CustodyStatus } from "./custody-transfer";

/**
 * Relatório analítico do PCMSO, conteúdo v7 (NOB-110, §13 resíduos 9 e 12): o conteúdo v6 inteiro,
 * pela mesma composição (mesmas contagens e a mesma proteção estatística hierárquica, NOB-154),
 * mais:
 * - `registration`: a inscrição da empresa (CNPJ, ou CAEPF quando é a escolhida, F6c1). A v6 só
 *   trazia `company.cnpj`, vazio para o empregador CAEPF;
 * - `custodyTransfers`: a referência aos termos de transferência de prontuários (F6b, NR-7
 *   7.6.1.2) com data no período: só existência, data e situação na geração. Nenhum nome, id,
 *   contagem, nota ou grupo; a lista nominal e o inventário ficam no termo.
 * Versões v1 a v6 arquivadas não mudam (nem o conteúdo nem a renderização).
 */
export const ANALYTICAL_REPORT_V7_SCHEMA_VERSION = 7;

export const CUSTODY_TRANSFERS_REFERENCE = "NR-7 7.6.1.2";
export const CUSTODY_TRANSFERS_INCLUDED_NOTE =
  "Termos de transferência de prontuários com data no período, com a situação na data de geração. Partes, inventário e lista nominal ficam no termo, com acesso restrito.";
export const CUSTODY_TRANSFERS_NONE_NOTE =
  "Nenhum termo de transferência de prontuários com data no período.";

export type AnalyticalRegistration = {
  type: "cnpj" | "caepf";
  label: "CNPJ" | "CAEPF";
  number: string | null;
};

/** CAEPF só com os dígitos (máscara a conferir, D2.1); CNPJ normalizado (aceita o alfanumérico). */
export function analyticalRegistration(company: {
  registrationType: string | null;
  cnpj: string | null;
  caepf: string | null;
}): AnalyticalRegistration {
  if (company.registrationType === "caepf")
    return {
      type: "caepf",
      label: "CAEPF",
      number: (company.caepf ?? "").replace(/\D/g, "") || null,
    };
  return { type: "cnpj", label: "CNPJ", number: inscriptionKey(company.cnpj) || null };
}

export type AnalyticalCustodyTransfers = {
  status: "included" | "none";
  items: { transferOn: string; status: CustodyStatus; statusLabel: string }[];
  note: string;
  reference: typeof CUSTODY_TRANSFERS_REFERENCE;
};

/** Termos com data dentro do período (inclusivo), em ordem de data; só data e situação. */
export function analyticalCustodyTransfers(
  period: { periodStart: string; periodEnd: string },
  terms: readonly { transferOn: string; status: CustodyStatus }[],
): AnalyticalCustodyTransfers {
  const items = terms
    .filter((t) => t.transferOn >= period.periodStart && t.transferOn <= period.periodEnd)
    .map((t) => ({
      transferOn: t.transferOn,
      status: t.status,
      statusLabel: CUSTODY_STATUS_LABELS[t.status],
    }))
    .sort((a, b) =>
      a.transferOn < b.transferOn ? -1 : a.transferOn > b.transferOn ? 1 : 0,
    );
  return {
    status: items.length ? "included" : "none",
    items,
    note: items.length ? CUSTODY_TRANSFERS_INCLUDED_NOTE : CUSTODY_TRANSFERS_NONE_NOTE,
    reference: CUSTODY_TRANSFERS_REFERENCE,
  };
}

export function composeAnalyticalReportV7(
  input: AnalyticalReportV5Input,
  schedule: AnalyticalScheduleAnnex,
  extra: {
    registration: AnalyticalRegistration;
    custodyTransfers: AnalyticalCustodyTransfers;
  },
) {
  return {
    ...composeAnalyticalReportV6(input, schedule),
    schemaVersion: ANALYTICAL_REPORT_V7_SCHEMA_VERSION,
    registration: extra.registration,
    custodyTransfers: extra.custodyTransfers,
  };
}
export type AnalyticalReportV7Content = ReturnType<typeof composeAnalyticalReportV7>;
