import { formatCnpj } from "./aso-external-conference";
import { escapeHtml, formatDateBr } from "./aso-pdf-template";
import type { CustodyTransferView } from "./custody-transfer";
import { formatDateTimeBr } from "./result-receipt-template";

/**
 * HTML do PDF do termo de transferência de prontuários (NOB-110, §13 resíduo 8; NR-7 7.6.1.2).
 * Puro: sem rede, sem banco. Só os dados do termo: empresa, partes (médicos anterior e sucessor,
 * guarda), data, contagens com o SHA-256 do inventário e situação com o registro de eventos (rótulo
 * e data). Nunca a lista nominal, as notas dos eventos (texto livre) ou qualquer dado clínico de
 * trabalhador: o template nem recebe esses campos. Não é arquivado: é a fotografia do termo na
 * data de geração (o termo, os eventos e o SHA-256 do inventário são imutáveis no banco).
 */

export const CUSTODY_TRANSFER_PDF_TITLE = "Termo de transferência de prontuários";
export const CUSTODY_TRANSFER_PDF_NOTE =
  "Substituído o médico responsável pelo PCMSO, os prontuários são formalmente transferidos ao sucessor (NR-7 7.6.1.2). Nada é copiado nem movido: o acesso clínico segue o coordenador em vigor. Este documento não contém dado clínico nem a lista nominal de trabalhadores, que ficam no sistema com acesso restrito.";

export type CustodyTransferPdfInput = {
  company: {
    razaoSocial: string;
    cnpj: string | null;
    registrationType: string | null;
    caepf: string | null;
  };
  transfer: Pick<
    CustodyTransferView,
    | "id"
    | "fromMedicoName"
    | "toMedicoName"
    | "transferOn"
    | "counts"
    | "inventorySha256"
    | "physicalArchiveNote"
    | "custodianNote"
    | "openedAt"
    | "statusLabel"
  > & { events: Pick<CustodyTransferView["events"][number], "label" | "recordedAt">[] };
  /** Data (AAAA-MM-DD, America/Sao_Paulo) da geração do PDF. */
  generatedOn: string;
};

function text(value: string | null | undefined, fallback = "—"): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? escapeHtml(trimmed) : fallback;
}

function registrationRow(company: CustodyTransferPdfInput["company"]): string {
  if (company.registrationType === "caepf")
    return `<tr><td class="k">CAEPF</td><td>${text(company.caepf?.replace(/\D/g, ""))}</td></tr>`;
  return `<tr><td class="k">CNPJ</td><td>${text(formatCnpj(company.cnpj))}</td></tr>`;
}

export function custodyTransferPdfFileName(
  transfer: Pick<CustodyTransferView, "id" | "transferOn">,
): string {
  return `termo-transferencia-prontuarios-${transfer.transferOn}-${transfer.id.slice(0, 8)}.pdf`;
}

export function buildCustodyTransferPdfHtml(input: CustodyTransferPdfInput): string {
  const { company, transfer: t } = input;
  // Só rótulo e data: a nota do evento é texto livre e fica no sistema.
  const events = t.events.length
    ? `<table class="list"><thead><tr><th>Evento</th><th>Data e hora</th></tr></thead><tbody>${t.events
        .map(
          (e) =>
            `<tr><td>${text(e.label)}</td><td>${formatDateTimeBr(e.recordedAt)}</td></tr>`,
        )
        .join("")}</tbody></table>`
    : `<p>Nenhum evento registrado.</p>`;
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>${escapeHtml(CUSTODY_TRANSFER_PDF_TITLE)}</title>
<style>
@page { size: A4; margin: 18mm 16mm; }
* { box-sizing: border-box; }
body { font-family: Arial, Helvetica, sans-serif; color: #1a1a1a; font-size: 11px; margin: 0; overflow-wrap: anywhere; }
header { border-bottom: 2px solid #333; padding-bottom: 8px; }
h1 { font-size: 16px; margin: 0 0 4px; }
.note { font-size: 10px; color: #444; margin: 4px 0 0; }
section { margin-top: 12px; page-break-inside: avoid; }
h2 { font-size: 12px; margin: 0 0 4px; padding: 3px 6px; background: #eef0f6; border-left: 3px solid #5b63f5; }
table.def, table.list { border-collapse: collapse; width: 100%; }
table.def td, table.list td, table.list th { padding: 4px 6px; border-bottom: 1px solid #e5e5e5; vertical-align: top; text-align: left; }
table.def td.k { width: 180px; color: #555; font-weight: 600; }
table.list th { background: #f5f6fa; }
.status { font-size: 13px; font-weight: 700; }
code { font-size: 9.5px; word-break: break-all; }
.meta { margin-top: 18px; font-size: 8.5px; color: #777; }
</style></head><body>
<header>
  <h1>${escapeHtml(CUSTODY_TRANSFER_PDF_TITLE)} (NR-7 7.6.1.2)</h1>
  <p class="note">${escapeHtml(CUSTODY_TRANSFER_PDF_NOTE)}</p>
</header>
<section><h2>Empresa</h2>
<table class="def"><tbody>
<tr><td class="k">Razão social</td><td>${text(company.razaoSocial)}</td></tr>
${registrationRow(company)}
</tbody></table></section>
<section><h2>Partes</h2>
<table class="def"><tbody>
<tr><td class="k">Médico responsável anterior</td><td>${text(t.fromMedicoName)}</td></tr>
<tr><td class="k">Médico sucessor</td><td>${text(t.toMedicoName, "— sem sucessor (guarda pela organização)")}</td></tr>
<tr><td class="k">Guarda</td><td>${text(t.custodianNote)}</td></tr>
<tr><td class="k">Acervo físico</td><td>${text(t.physicalArchiveNote)}</td></tr>
</tbody></table></section>
<section><h2>Termo</h2>
<table class="def"><tbody>
<tr><td class="k">Data do termo</td><td>${formatDateBr(t.transferOn)}</td></tr>
<tr><td class="k">Aberto em</td><td>${formatDateTimeBr(t.openedAt)}</td></tr>
<tr><td class="k">Inventário</td><td>${t.counts.employees} trabalhador(es) · ${t.counts.exams} exame(s) com prontuário nesta empresa</td></tr>
<tr><td class="k">SHA-256 do inventário</td><td><code>${escapeHtml(t.inventorySha256)}</code></td></tr>
</tbody></table></section>
<section><h2>Situação</h2>
<p class="status">${text(t.statusLabel)}</p>
${events}
</section>
<p class="meta">NR-7 7.6.1.2 · termo ${escapeHtml(t.id)} · PDF gerado em ${formatDateBr(input.generatedOn)} · as notas dos eventos e a lista nominal ficam no sistema.</p>
</body></html>`;
}
