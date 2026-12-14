import { createHash } from "node:crypto";

import {
  companyAsoDocument,
  type CompanyRegistrationType,
} from "@/shared/domains/pgr/company-registration";

import { procedureLabel } from "./aso";
import { stableStringify } from "./pcmso-composition";
import {
  RESULT_RECEIPT_DELIVERED_BY_LABELS,
  RESULT_RECEIPT_METHOD_LABELS,
  type ResultReceiptDeliveredByKindValue,
  type ResultReceiptMethodValue,
} from "./standalone-procedures";

/**
 * Retrato congelado do recibo de entrega do resultado (NOB-110, F2d; NR-7 7.5.19.3), gravado na
 * entrega com SHA-256. LISTA FECHADA: trabalhador (nome e CPF), empresa (razão social e CNPJ),
 * procedimento (código e nome da Tabela 27) e data de realização, data e hora da entrega, meio (e
 * canal, na cópia digital), quem entregou, a declaração de recebimento e a referência normativa.
 * Nunca resultado, interpretação, aptidão ou CID (CEM art. 73 e 76).
 */
// v2 (NOB-110, F6c1): a empresa sai com o tipo e o número da inscrição escolhida no cadastro (CNPJ
// ou CAEPF), no lugar de `cnpj`. Recibos v1 arquivados não mudam (mesmo hash e mesmo PDF).
export const RESULT_RECEIPT_CONTENT_SCHEMA_VERSION = 2;
export const RESULT_RECEIPT_STATEMENT = "Recebi o resultado do exame acima.";
export const RESULT_RECEIPT_REFERENCE = "NR-7, item 7.5.19.3";

export type ResultReceiptContent = {
  schemaVersion: typeof RESULT_RECEIPT_CONTENT_SCHEMA_VERSION;
  worker: { fullName: string; cpf: string | null };
  company: {
    razaoSocial: string;
    registrationType: CompanyRegistrationType;
    /** Número da inscrição escolhida; `null` sem o número desse tipo. */
    registration: string | null;
  };
  procedure: { code: string; name: string; performedAt: string };
  delivery: {
    occurredAt: string;
    method: ResultReceiptMethodValue;
    methodLabel: string;
    channelDescription: string | null;
    deliveredByKind: ResultReceiptDeliveredByKindValue;
    deliveredByKindLabel: string;
    deliveredByName: string;
  };
  statement: string;
  normativeReference: string;
};

export type ResultReceiptContentInput = {
  worker: { fullName: string; cpf: string | null };
  company: {
    razaoSocial: string | null;
    cnpj: string | null;
    registrationType?: CompanyRegistrationType | null;
    caepf?: string | null;
  };
  procedure: { code: string; otherDescription: string | null; performedAt: string };
  delivery: {
    occurredAt: Date;
    method: ResultReceiptMethodValue;
    channelDescription: string | null;
    deliveredByKind: ResultReceiptDeliveredByKindValue;
    deliveredByName: string;
  };
};

/** Monta o retrato com a lista fechada; nenhum outro campo entra, venha o que vier na entrada. */
export function buildResultReceiptContent(
  input: ResultReceiptContentInput,
): ResultReceiptContent {
  const { worker, company, procedure, delivery } = input;
  const document = companyAsoDocument(company);
  return {
    schemaVersion: RESULT_RECEIPT_CONTENT_SCHEMA_VERSION,
    worker: { fullName: worker.fullName, cpf: worker.cpf ?? null },
    company: {
      razaoSocial: company.razaoSocial ?? "",
      registrationType: document.type,
      registration: document.ok ? document.number : null,
    },
    procedure: {
      code: procedure.code,
      name: procedureLabel(procedure.code, procedure.otherDescription),
      performedAt: procedure.performedAt,
    },
    delivery: {
      occurredAt: delivery.occurredAt.toISOString(),
      method: delivery.method,
      methodLabel: RESULT_RECEIPT_METHOD_LABELS[delivery.method],
      channelDescription:
        delivery.method === "digital_copy" ? delivery.channelDescription : null,
      deliveredByKind: delivery.deliveredByKind,
      deliveredByKindLabel: RESULT_RECEIPT_DELIVERED_BY_LABELS[delivery.deliveredByKind],
      deliveredByName: delivery.deliveredByName,
    },
    statement: RESULT_RECEIPT_STATEMENT,
    normativeReference: RESULT_RECEIPT_REFERENCE,
  };
}

export function resultReceiptContentHash(content: ResultReceiptContent): string {
  return createHash("sha256").update(stableStringify(content)).digest("hex");
}
