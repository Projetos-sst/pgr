import { escapeHtml, formatCnpj, formatDateBr } from "./aso-pdf-template";
import type { ResultReceiptContent } from "./result-receipt-content";

/**
 * HTML do recibo de entrega do resultado de complementar sem exame clínico (NOB-110, F2d; NR-7
 * 7.5.19.3), montado só a partir do retrato ARQUIVADO (imutável, com SHA-256). Puro: sem rede,
 * sem banco. Só a lista fechada do retrato: nunca resultado, interpretação, aptidão ou CID. Não é
 * ASO. A assinatura do trabalhador é MANUAL (linha em branco, no papel): o documento nunca
 * imprime assinatura ou imagem de assinatura.
 */

export const RESULT_RECEIPT_TITLE =
  "Recibo de entrega de resultado de exame complementar";
export const RESULT_RECEIPT_NOT_ASO_NOTE =
  "Exame complementar realizado sem exame clínico. Este recibo não é ASO, não declara aptidão e não contém o resultado do exame.";

export type ResultReceiptPdfOptions = {
  contentSha256: string;
  /** Instante (ISO) em que a entrega foi registrada. */
  recordedAt: string;
};

/** Conteúdo como lido do banco (campos ausentes viram "—", nunca são inventados). */
export type ArchivedResultReceiptContent = Partial<{
  worker: Partial<ResultReceiptContent["worker"]>;
  /** v1: `cnpj`; v2 (F6c1): `registrationType` + `registration` (CNPJ ou CAEPF). */
  company: Partial<{
    razaoSocial: string;
    cnpj: string | null;
    registrationType: string;
    registration: string | null;
  }>;
  procedure: Partial<ResultReceiptContent["procedure"]>;
  delivery: Partial<ResultReceiptContent["delivery"]>;
  statement: string;
  normativeReference: string;
}>;

function text(value: string | null | undefined, fallback = "—"): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? escapeHtml(trimmed) : fallback;
}

/** Inscrição da empresa por versão: v1 imprime "CNPJ" exatamente como antes; v2, pelo tipo. */
function companyRegistrationRow(
  company: NonNullable<ArchivedResultReceiptContent["company"]>,
): string {
  if (company.registrationType === "caepf")
    return `<tr><td class="k">CAEPF</td><td>${text(company.registration?.replace(/\D/g, ""))}</td></tr>`;
  const cnpj = company.registrationType ? company.registration : company.cnpj;
  return `<tr><td class="k">CNPJ</td><td>${formatCnpj(cnpj ?? undefined)}</td></tr>`;
}

function formatCpf(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length !== 11) return text(value);
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

const SAO_PAULO_DATE_TIME = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Instante ISO → "dd/mm/aaaa, HH:mm" no horário de Brasília. */
export function formatDateTimeBr(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return escapeHtml(value);
  return SAO_PAULO_DATE_TIME.format(date);
}

export function buildResultReceiptHtml(
  content: ArchivedResultReceiptContent,
  options: ResultReceiptPdfOptions,
): string {
  const worker = content.worker ?? {};
  const company = content.company ?? {};
  const procedure = content.procedure ?? {};
  const delivery = content.delivery ?? {};
  const channel = delivery.channelDescription?.trim()
    ? `<tr><td class="k">Canal</td><td>${text(delivery.channelDescription)}</td></tr>`
    : "";
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>${escapeHtml(RESULT_RECEIPT_TITLE)}</title>
<style>
@page { size: A4; margin: 18mm 16mm; }
* { box-sizing: border-box; }
body { font-family: Arial, Helvetica, sans-serif; color: #1a1a1a; font-size: 11px; margin: 0; overflow-wrap: anywhere; }
header { border-bottom: 2px solid #333; padding-bottom: 8px; }
h1 { font-size: 16px; margin: 0 0 4px; }
.note { font-size: 10px; color: #444; margin: 4px 0 0; }
section { margin-top: 12px; page-break-inside: avoid; }
h2 { font-size: 12px; margin: 0 0 4px; padding: 3px 6px; background: #eef0f6; border-left: 3px solid #5b63f5; }
table.def { border-collapse: collapse; width: 100%; }
table.def td { padding: 4px 6px; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
table.def td.k { width: 160px; color: #555; font-weight: 600; }
.statement { font-size: 13px; font-weight: 700; margin: 18px 0 6px; }
.sign { margin-top: 36px; width: 60%; }
.sign .line { border-bottom: 1px solid #333; height: 34px; }
.sign .caption { text-align: center; font-size: 10px; margin-top: 3px; }
.date-line { margin-top: 14px; }
.meta { margin-top: 18px; font-size: 8.5px; color: #777; }
</style></head><body>
<header>
  <h1>${escapeHtml(RESULT_RECEIPT_TITLE)}</h1>
  <p class="note">${escapeHtml(RESULT_RECEIPT_NOT_ASO_NOTE)}</p>
</header>
<section><h2>Empresa</h2>
<table class="def"><tbody>
<tr><td class="k">Razão social</td><td>${text(company.razaoSocial)}</td></tr>
${companyRegistrationRow(company)}
</tbody></table></section>
<section><h2>Trabalhador</h2>
<table class="def"><tbody>
<tr><td class="k">Nome</td><td>${text(worker.fullName)}</td></tr>
<tr><td class="k">CPF</td><td>${formatCpf(worker.cpf)}</td></tr>
</tbody></table></section>
<section><h2>Exame complementar</h2>
<table class="def"><tbody>
<tr><td class="k">Procedimento</td><td>${text(procedure.code, "")} ${text(procedure.name)}</td></tr>
<tr><td class="k">Data de realização</td><td>${formatDateBr(procedure.performedAt)}</td></tr>
</tbody></table></section>
<section><h2>Entrega do resultado</h2>
<table class="def"><tbody>
<tr><td class="k">Data e hora</td><td>${formatDateTimeBr(delivery.occurredAt)}</td></tr>
<tr><td class="k">Meio</td><td>${text(delivery.methodLabel)}</td></tr>
${channel}<tr><td class="k">Entregue por</td><td>${text(delivery.deliveredByName)} (${text(delivery.deliveredByKindLabel)})</td></tr>
</tbody></table></section>
<p class="statement">${text(content.statement)}</p>
<div class="sign">
  <div class="line"></div>
  <p class="caption">Assinatura do trabalhador</p>
</div>
<p class="date-line">Data ____/____/________</p>
<p class="meta">${text(content.normativeReference)} · entrega registrada em ${formatDateTimeBr(options.recordedAt)} · SHA-256 do recibo ${escapeHtml(options.contentSha256)}.</p>
</body></html>`;
}
