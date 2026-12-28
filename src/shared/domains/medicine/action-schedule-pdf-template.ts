import {
  ACTION_SCHEDULE_NO_CLINICAL_DATA_NOTICE,
  CYCLE_STATUS_LABELS,
  dateLabel,
  monthLabel,
  monthLabelLong,
  monthOf,
  type ActionScheduleView,
} from "./action-schedule";
import type { AggregatedPendingRow } from "./action-schedule-documents";
import { escapeHtml, formatCnpj, formatDateBr } from "./aso-pdf-template";
import type { CompanyRegistrationType } from "../pgr/company-registration";

/**
 * HTML do PDF de acompanhamento do cronograma anual de ações do PCMSO (NOB-110, F5b; desenho F5
 * §7.4): programado × realizado mês a mês, plano 5W1H, reprogramações com motivo, indicadores com o
 * denominador escrito e pendências AGREGADAS. Puro, a partir da visão da F5a
 * (`buildActionScheduleView`). Sem nome de trabalhador (D11), sem dado clínico. Documento de
 * acompanhamento: não é arquivado e não substitui o PCMSO nem o relatório analítico (o retrato que
 * vale como registro fica no conteúdo deles). Marca de prévia em toda página.
 */

export const ACTION_SCHEDULE_PDF_BANNER =
  "PRÉVIA — documento de acompanhamento, sem assinatura e não arquivado";

/** A4 em paisagem (12 colunas de mês). */
export const ACTION_SCHEDULE_PDF_PAGE = {
  paperWidth: "11.7",
  paperHeight: "8.27",
  marginTop: "0.75",
  marginBottom: "0.6",
  marginLeft: "0.45",
  marginRight: "0.45",
} as const;

export type ActionSchedulePdfInput = {
  view: ActionScheduleView;
  company: {
    razaoSocial: string;
    cnpj: string | null;
    /** NOB-110 (F6c1): inscrição escolhida; ausente/CNPJ = linha "CNPJ" de sempre. */
    registrationType?: CompanyRegistrationType;
    caepf?: string | null;
  };
  /** Data (AAAA-MM-DD, America/Sao_Paulo) em que o PDF foi gerado. */
  generatedOn: string;
  pending: readonly AggregatedPendingRow[];
};

export function actionScheduleFollowUpNotice(generatedOn: string): string {
  return `Documento de acompanhamento gerado em ${dateLabel(generatedOn)}. Não substitui o PCMSO nem o relatório analítico.`;
}

const t = (value: string | number | null | undefined, fallback = "—") => {
  const s = value === null || value === undefined ? "" : String(value).trim();
  return s ? escapeHtml(s) : escapeHtml(fallback);
};

function table(headers: string[], rows: string[][], className = "") {
  if (!rows.length) return "";
  return `<table${className ? ` class="${className}"` : ""}><thead><tr>${headers
    .map((h) => `<th scope="col">${escapeHtml(h)}</th>`)
    .join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

function identification(input: ActionSchedulePdfInput): string {
  const { view, company } = input;
  const c = view.cycle;
  const rows: [string, string][] = [
    ["Empresa", t(company.razaoSocial)],
    // NOB-110 (F6c1): CAEPF só quando é a inscrição escolhida; CNPJ segue byte a byte igual.
    company.registrationType === "caepf"
      ? ["CAEPF", escapeHtml(company.caepf ?? "")]
      : ["CNPJ", escapeHtml(formatCnpj(company.cnpj ?? ""))],
    [
      "Ciclo",
      `${monthLabelLong(monthOf(c.startMonth))} a ${monthLabelLong(c.months[11].key)} (12 meses)`,
    ],
    ["Situação", t(CYCLE_STATUS_LABELS[c.status])],
    [
      "Programação aprovada em",
      c.baselinedAt
        ? `${formatDateBr(c.baselinedAt)} · SHA-256 da linha de base <code>${t(c.baselineSha256)}</code>`
        : "Não aprovada",
    ],
    [
      "Data de referência",
      `${dateLabel(view.asOf)} (mês de referência ${monthLabelLong(view.refMonth)})`,
    ],
    [
      "Base declarada",
      t(view.basis, "Sem linha de base de exames (programação não aprovada)."),
    ],
  ];
  return `<table class="meta"><tbody>${rows
    .map(([k, v]) => `<tr><td class="k">${escapeHtml(k)}</td><td>${v}</td></tr>`)
    .join("")}</tbody></table>`;
}

function plan5w1h(view: ActionScheduleView): string {
  return table(
    [
      "Item",
      "O quê",
      "Quem",
      "Como",
      "Onde",
      "Por quê",
      "Quando (original)",
      "Programado atual",
      "Realizado",
      "Situação",
      "Evidências",
    ],
    view.rows.map((r) => [
      `${r.item}${r.addedAfterBaseline ? '<br><span class="small">acrescentada após a aprovação</span>' : ""}`,
      `<strong>${t(r.what)}</strong><br><span class="small">${t(r.categoryLabel)}</span>`,
      t(r.who),
      t(r.how),
      t(r.where),
      t(r.why),
      t(r.whenOriginal),
      t(r.whenCurrent),
      t(r.realizedText),
      `<strong>${t(r.statusLabel)}</strong>`,
      r.evidence.length ? r.evidence.map((e) => t(e)).join("<br>") : "—",
    ]),
    "plan",
  );
}

function grid(view: ActionScheduleView): string {
  const months = view.cycle.months;
  const head = `<tr><th class="it">Item</th><th class="ac">Ação</th><th class="ln">Linha</th>${months
    .map(
      (m) =>
        `<th class="m${m.key === view.refMonth ? " ref" : ""}">${escapeHtml(m.label)}</th>`,
    )
    .join("")}<th class="st">Situação</th></tr>`;
  const body = view.rows
    .map((r) => {
      const programmed = r.cells
        .map(
          (c) => `<td class="m${c.programmed ? " p" : ""}">${t(c.programmed, "")}</td>`,
        )
        .join("");
      const realized = r.cells
        .map((c) => {
          const cls = /A/.test(c.realized) ? " late" : /R|E/.test(c.realized) ? " r" : "";
          return `<td class="m${cls}">${t(c.realized, "")}</td>`;
        })
        .join("");
      return `<tr class="prog"><td rowspan="2">${r.item}</td><td rowspan="2">${t(r.what)}<br><span class="small">${t(r.who)}</span></td><td class="ln">Programado</td>${programmed}<td rowspan="2"><strong>${t(r.statusLabel)}</strong></td></tr><tr class="real"><td class="ln">Realizado</td>${realized}</tr>`;
    })
    .join("");
  return `<table class="grid"><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

function reschedules(view: ActionScheduleView): string {
  const rows = view.rows.flatMap((r) =>
    r.reschedules.map((x) => [
      String(r.item),
      t(r.what),
      monthLabel(x.slot),
      `${monthLabel(x.from)} → ${monthLabel(x.to)}`,
      t(x.reason),
      formatDateBr(x.recordedAt),
    ]),
  );
  return rows.length
    ? table(
        ["Item", "Ação", "Mês original", "Reprogramação", "Motivo", "Registrada em"],
        rows,
        "list",
      )
    : `<p class="note">Nenhuma reprogramação registrada.</p>`;
}

function indicators(view: ActionScheduleView): string {
  return table(
    ["Indicador", "Resultado (numerador ÷ denominador, sobre o denominador)", "À parte"],
    view.indicators.map((i) => [
      `<strong>${escapeHtml(i.key)}</strong> · ${t(i.label)}`,
      `${t(i.text)}${
        i.breakdown?.length
          ? `<ul class="small">${i.breakdown
              .map((b) => `<li>${t(b.label)}: ${t(b.text)}</li>`)
              .join("")}</ul>`
          : ""
      }`,
      i.apart.length ? i.apart.map((a) => t(a)).join("<br>") : "—",
    ]),
    "list",
  );
}

function pendingSection(rows: readonly AggregatedPendingRow[]): string {
  return table(
    ["Tipo", "Quantidade", "Detalhe (agregado)"],
    rows.map((r) => [t(r.label), String(r.count), t(r.detail)]),
    "list",
  );
}

export function buildActionSchedulePdfHtml(input: ActionSchedulePdfInput): string {
  const { view } = input;
  const unplanned = view.unplannedRealized;
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Cronograma anual de ações do PCMSO — ${t(input.company.razaoSocial)}</title>
<style>
body { font-family: Arial, Helvetica, sans-serif; font-size: 8.5px; color: #1e293b; line-height: 1.35; margin: 0; }
h1 { font-size: 15px; margin: 0 0 3px; } h2 { font-size: 11.5px; margin: 12px 0 5px; border-bottom: 1px solid #5b63f5; padding-bottom: 2px; page-break-after: avoid; }
table { width: 100%; border-collapse: collapse; margin: 3px 0 6px; } tr { page-break-inside: avoid; }
th, td { border: 1px solid #cbd5e1; padding: 2px 3px; text-align: left; vertical-align: top; overflow-wrap: anywhere; } th { background: #eef2ff; }
table.meta td.k { width: 18%; font-weight: 700; }
table.grid { table-layout: fixed; font-size: 7.5px; }
table.grid th.it { width: 3%; } table.grid th.ac { width: 19%; } table.grid th.ln { width: 6.5%; } table.grid th.st { width: 9.5%; }
table.grid th.m { text-align: center; } table.grid th.m.ref { background: #c7d2fe; }
table.grid td.m { text-align: center; } table.grid td.m.p { background: #e0e7ff; font-weight: 700; }
table.grid td.m.r { background: #dcfce7; font-weight: 700; } table.grid td.m.late { background: #fee2e2; font-weight: 700; }
table.grid tr.prog td { border-top: 1.5px solid #64748b; } table.grid td.ln { font-size: 7px; color: #334155; }
table.plan { table-layout: fixed; font-size: 7.5px; }
.banner { border: 2px solid #b42828; color: #b42828; background: #fff4f4; font-weight: 700; text-align: center; padding: 5px; margin-bottom: 6px; }
.notice { font-weight: 700; } .note { color: #334155; } .small { font-size: 7px; color: #475569; }
.warn { border-left: 3px solid #b45309; padding-left: 6px; color: #7c4a03; }
.legend { font-size: 8px; color: #334155; }
.watermark { position: fixed; top: 38%; left: 0; right: 0; text-align: center; font-size: 110px; color: rgba(180, 40, 40, 0.07); transform: rotate(-20deg); z-index: -1; }
</style></head><body>
<div class="watermark" aria-hidden="true">PRÉVIA</div>
<div class="banner" role="note">${escapeHtml(ACTION_SCHEDULE_PDF_BANNER)}</div>
<h1>Cronograma anual de ações do PCMSO — programado × realizado</h1>
<p class="notice">${escapeHtml(actionScheduleFollowUpNotice(input.generatedOn))}</p>
<p class="note">${escapeHtml(ACTION_SCHEDULE_NO_CLINICAL_DATA_NOTICE)} Sem nome de trabalhador: as pendências saem agregadas (os nomes ficam só na tela de pendências e no CSV, para a equipe).</p>
${view.warnings.map((w) => `<p class="warn">${t(w)}</p>`).join("")}
<h2 id="identificacao">Identificação</h2>
${identification(input)}
<h2 id="plano">Plano de ações do ciclo (5W1H)</h2>
${plan5w1h(view) || `<p class="note">Nenhuma ação cadastrada no ciclo.</p>`}
<h2 id="mes-a-mes">Mês a mês: programado × realizado</h2>
${grid(view)}
<p class="legend"><strong>Legenda (texto, nunca só cor):</strong> ${escapeHtml(view.legend)}</p>
<h2 id="reprogramacoes">Reprogramações (histórico, com motivo)</h2>
${reschedules(view)}
<h2 id="indicadores">Indicadores (denominador sempre escrito)</h2>
${indicators(view)}
<p class="note">Exames realizados sem meta no ciclo (não programados, fora de todo numerador): ${unplanned.clinical} clínico(s) e ${unplanned.complementary} complementar(es). Sob demanda: só contagem, não se aplica percentual. ${escapeHtml(view.onDemandNote)}</p>
<h2 id="pendencias">Pendências (agregadas, sem nomes)</h2>
${pendingSection(input.pending)}
</body></html>`;
}

export function buildActionSchedulePdfHeaderHtml(input: ActionSchedulePdfInput): string {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body { margin: 0; }
.header { box-sizing: border-box; width: 100%; margin: 0; padding: 0 11mm; font-family: Arial, Helvetica, sans-serif; font-size: 7.5px; color: #444; }
.bar { display: flex; justify-content: space-between; gap: 8px; border-bottom: 1px solid #5b63f5; padding-bottom: 3px; }
.left { font-weight: 700; color: #1e293b; white-space: nowrap; }
.mid { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: center; }
.right { white-space: nowrap; }
</style></head><body>
<div class="header"><div class="bar"><span class="left">Cronograma anual do PCMSO · ${escapeHtml(
    monthLabelLong(monthOf(input.view.cycle.startMonth)),
  )} a ${escapeHtml(monthLabelLong(input.view.cycle.months[11].key))}</span><span class="mid">${t(
    input.company.razaoSocial,
    "",
  )} · ${escapeHtml(actionScheduleFollowUpNotice(input.generatedOn))}</span><span class="right">Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div></div>
</body></html>`;
}

export function buildActionSchedulePdfFooterHtml(): string {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body { margin: 0; }
.footer { box-sizing: border-box; width: 100%; margin: 0; padding: 0 11mm; font-family: Arial, Helvetica, sans-serif; font-size: 7.5px; color: #555; }
.bar { display: flex; justify-content: space-between; gap: 8px; border-top: 1px solid #ccc; padding-top: 3px; }
.left { color: #b42828; font-weight: 700; white-space: nowrap; }
</style></head><body>
<div class="footer"><div class="bar"><span class="left">${escapeHtml(ACTION_SCHEDULE_PDF_BANNER)}</span><span>Sem nome de trabalhador e sem dado clínico · indicadores com o denominador escrito</span></div></div>
</body></html>`;
}

/** Nome do arquivo: `cronograma-anual-AAAA-MM.pdf` (mês inicial do ciclo). */
export function actionSchedulePdfFileName(view: ActionScheduleView): string {
  return `cronograma-anual-${monthOf(view.cycle.startMonth)}.pdf`;
}
