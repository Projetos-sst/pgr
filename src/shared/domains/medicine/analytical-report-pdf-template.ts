import { formatCnpj as formatInscription } from "./aso-external-conference";
import { escapeHtml, formatCnpj, formatDateBr } from "./aso-pdf-template";
import { formatPercentage, type Percentage } from "./analytical-report-v5";
import { TRANSFERRED_RECORDS_LABELS } from "./analytical-report-v5";

/**
 * PDF do relatório analítico (NOB-110, F4): sai SEMPRE da visualização protegida do conteúdo
 * arquivado (v2/v3 já com a proteção atual), nunca recomposto dos dados atuais. Prévia sem
 * assinatura digital (MED-12, D13): faixa no topo e no rodapé. Todo número leva o rótulo em texto
 * (situação, denominador, "informação insuficiente"), nunca só cor. Conteúdos v1–v4 saem com as
 * seções que existirem neles. v6 (F5b): anexo do cronograma anual no fim; v1–v5 saem como antes.
 */
export const ANALYTICAL_PDF_PREVIEW_BANNER =
  "PRÉVIA — relatório analítico sem assinatura digital";

export const ANALYTICAL_REPORT_PDF_PAGE = {
  paperWidth: "8.27",
  paperHeight: "11.7",
  marginTop: "0.8",
  marginBottom: "0.7",
  marginLeft: "0.6",
  marginRight: "0.6",
} as const;

export type AnalyticalReportPdfOptions = {
  version: number;
  contentSha256: string;
  generatedAt: string;
  legacyNotice: string | null;
  /** Finalização com efeito pelo médico responsável (data ISO) ou null. */
  finalizedAt: string | null;
  supersededBy: { version: number } | null;
};

type Rec = Record<string, unknown>;
const obj = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? (v as Rec[]) : []);
const has = (v: unknown) => v !== undefined && v !== null && v !== "";
const t = (v: unknown, fallback = "—") =>
  has(v) ? escapeHtml(String(v)) : escapeHtml(fallback);
const cell = (v: unknown) =>
  v === null || v === undefined ? "informação insuficiente" : escapeHtml(String(v));
const pct = (v: unknown) =>
  has(v) ? escapeHtml(formatPercentage(v as Percentage)) : "—";

function table(headers: string[], rows: string[][], caption?: string) {
  if (!rows.length) return "";
  return `<table>${caption ? `<caption>${escapeHtml(caption)}</caption>` : ""}<thead><tr>${headers
    .map((h) => `<th scope="col">${escapeHtml(h)}</th>`)
    .join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

const note = (v: unknown) => (has(v) ? `<p class="note">${t(v)}</p>` : "");
const ref = (v: unknown) => (has(v) ? `<p class="ref">Referência: ${t(v)}</p>` : "");

function notRequired(item: Rec) {
  return item.status === "not_required"
    ? `<p class="status">Situação: <strong>não exigida (7.6.6)</strong></p><p>${t(item.note)}</p>`
    : null;
}

const STATUS_LABEL: Record<string, string> = {
  available: "disponível",
  partial: "parcial (só a interpretação registrada)",
  insufficient: "informação insuficiente",
  registered_only: "só CAT registradas no sistema",
  compared: "comparado com o relatório anterior",
  no_previous: "sem relatório anterior",
  not_required: "não exigida",
};
const statusLine = (item: Rec) =>
  `<p class="status">Situação: <strong>${escapeHtml(STATUS_LABEL[String(item.status)] ?? String(item.status ?? "—"))}</strong></p>`;

function groupBlock(unit: Rec, cols: "exams" | "performed" | "results") {
  const title = has(unit.label) ? `<h4>${t(unit.label)}</h4>` : "";
  if (!unit.published)
    return `${title}<p class="note">${t(unit.reason, "Recorte não publicado.")}</p>`;
  const rows = arr(unit.rows).map((r) => {
    const label = `${t(r.label)}${r.others ? " (soma de grupos abaixo do mínimo)" : ""}`;
    if (cols === "exams") return [label, t(r.exams), t(r.evaluated)];
    if (cols === "performed") return [label, t(r.performed)];
    return [
      label,
      t(r.performed),
      t(r.altered),
      t(r.normal),
      t(r.withoutInterpretation),
      t(r.resultPending),
      pct(r.alteredPercent),
    ];
  });
  const headers =
    cols === "exams"
      ? ["Grupo", "Exames clínicos", "Trabalhadores avaliados"]
      : cols === "performed"
        ? ["Grupo", "Realizados"]
        : [
            "Grupo",
            "Realizados",
            "Alterados",
            "Normais",
            "Sem interpretação",
            "Pendentes",
            "% de alterados",
          ];
  return `${title}${table(headers, rows)}${has(unit.warning) ? `<p class="warn">Atenção: ${t(unit.warning)}</p>` : ""}`;
}

function sectionWorkforce(c: Rec) {
  const w = obj(c.workforce);
  const figures = arr(w.figures);
  if (!figures.length) {
    const company = obj(c.company);
    return has(company.employees)
      ? `<h2 id="efetivo">Efetivo</h2><p>Empregados ativos e afastados no cadastro: ${t(company.employees)}. ${t(company.employeesBasis, "")}</p>`
      : "";
  }
  return `<h2 id="efetivo">Efetivo</h2>${table(
    ["Número", "Valor", "Fonte", "Data de referência", "Observação"],
    figures.map((f) => [
      t(f.label),
      cell(f.value),
      t(f.source),
      t(f.referenceDate),
      t(f.note, ""),
    ]),
  )}<p>Cobertura do exame clínico: ${pct(w.coverage)}</p>${note(w.basis)}${note(w.groupHeadcountBasis)}${
    arr(w.divergences).length
      ? `<h3>Divergências do efetivo (nenhum número ajustado)</h3><ul>${(
          w.divergences as unknown[]
        )
          .map((d) => `<li>${t(d)}</li>`)
          .join("")}</ul>`
      : "<p>Sem divergência entre as fontes do efetivo.</p>"
  }`;
}

function sectionSimplification(c: Rec) {
  const s = obj(c.simplification);
  const e = obj(c.exemption);
  const conditions = arr(e.conditions);
  return `<h2 id="enquadramento">Enquadramento (NR-7 7.6.6 e 7.7.4)</h2>
<p>Relatório simplificado (7.6.6): <strong>${s.eligible ? "elegível" : "não elegível"}</strong>; ${
    s.applied ? "aplicado pelo coordenador (só alíneas a e b)" : "não aplicado"
  }. ${t(s.basis, "")}</p>
${
  conditions.length
    ? `${table(
        ["Condição da dispensa (7.7.4; NR-01 1.8.6)", "Estado", "Favorável?"],
        conditions.map((x) => [
          t(x.label),
          t(x.state),
          x.favorable === true ? "sim" : x.favorable === false ? "não" : "sem conclusão",
        ]),
      )}`
    : ""
}${note(e.note)}`;
}

function itemA(a: Rec) {
  return `<h2 id="alinea-a">a) Exames clínicos realizados</h2>${statusLine(a)}
<p>Total: <strong>${t(a.total)}</strong>${has(a.duplicatesIgnored) ? ` · registros repetidos ignorados: ${t(a.duplicatesIgnored)}` : ""}${
    has(a.unverifiedOrigin)
      ? ` · sem origem comprovada (fora do total): ${t(a.unverifiedOrigin)}`
      : ""
  }${has(a.evaluatedWorkers) ? ` · trabalhadores avaliados: ${t(a.evaluatedWorkers)}` : ""}</p>
${has(a.coverage) ? `<p>Cobertura: ${pct(a.coverage)}</p>` : ""}
${table(
  ["Tipo de exame", "Realizados"],
  arr(a.byType).map((r) => [t(r.label), t(r.count)]),
)}
${has(a.byGroup) ? `<h3>Por recorte</h3>${groupBlock(obj(a.byGroup), "exams")}` : ""}
${note(a.criteria)}${ref(a.reference)}`;
}

function itemB(b: Rec) {
  return `<h2 id="alinea-b">b) Exames complementares realizados</h2>${statusLine(b)}
<p>Total: <strong>${t(b.total)}</strong>${has(b.standaloneTotal) ? ` · avulsos (sem exame clínico): ${t(b.standaloneTotal)}` : ""}${
    has(b.clinicalCodeIgnored)
      ? ` · 0295 lançado como complementar (fora do total): ${t(b.clinicalCodeIgnored)}`
      : ""
  }</p>
${table(
  ["Código", "Procedimento", "Realizados", "Dos quais avulsos"],
  arr(b.byProcedure).map((r) => [
    t(r.procedureCode),
    t(r.description),
    t(r.count),
    t(r.standalone, "0"),
  ]),
)}
${
  arr(b.byGroup).length
    ? `<h3>Realizados por recorte</h3>${arr(b.byGroup)
        .map((u) => groupBlock(u, "performed"))
        .join("")}`
    : ""
}
${note(b.criteria)}${ref(b.reference)}`;
}

function itemC(c: Rec) {
  const skip = notRequired(c);
  const head = `<h2 id="alinea-c">c) Resultados dos exames complementares</h2>`;
  if (skip) return head + skip;
  if (c.status !== "partial")
    return `${head}${statusLine(c)}${note(c.note)}${ref(c.reference)}`;
  const rows = arr(c.byProcedure).map((r) => [
    `${t(r.procedureCode)} ${t(r.description)}`,
    t(r.performed),
    t(r.altered),
    t(r.normal),
    t(r.withoutInterpretation),
    t(r.resultPending),
    pct(r.alteredPercent),
    pct(r.interpretationCoverage),
  ]);
  rows.push([
    "<strong>Total</strong>",
    t(c.performed, ""),
    t(c.altered),
    t(c.normal),
    t(c.withoutInterpretation),
    t(c.resultPending),
    pct(c.alteredPercent),
    pct(c.interpretationCoverage),
  ]);
  return `${head}${statusLine(c)}${table(
    [
      "Procedimento",
      "Realizados",
      "Alterados",
      "Normais",
      "Sem interpretação",
      "Pendentes",
      "% de alterados",
      "Cobertura da interpretação",
    ],
    rows,
  )}
${
  arr(c.byGroup).length
    ? `<h3>Resultados por recorte</h3>${arr(c.byGroup)
        .map((u) => groupBlock(u, "results"))
        .join("")}`
    : ""
}
${note(c.criteria)}${note(c.note)}${note(c.standaloneNote)}<p class="legend">Legenda: "&lt;3" = de 0 a 2; "*" = célula protegida (qualquer valor). ${t(c.suppression, "")}</p>${ref(c.reference)}`;
}

function itemD(d: Rec) {
  const head = `<h2 id="alinea-d">d) Doenças relacionadas ao trabalho</h2>`;
  return (
    head +
    (notRequired(d) ??
      `${statusLine(d)}${note(d.note)}${
        has(d.doctorAssessment)
          ? `<h3>${t(d.doctorAssessmentLabel, "Avaliação do médico")}</h3><p class="free">${t(d.doctorAssessment)}</p>`
          : ""
      }${ref(d.reference)}`)
  );
}

function itemE(e: Rec) {
  const head = `<h2 id="alinea-e">e) CAT emitidas</h2>`;
  return (
    head +
    (notRequired(e) ??
      `${statusLine(e)}<p>Total: <strong>${t(e.total)}</strong>${has(e.withoutIssueDate) ? ` · sem data de emissão (fora do total): ${t(e.withoutIssueDate)}` : ""}</p>${table(
        ["Tipo", "CAT"],
        arr(e.byType).map((r) => [t(r.label), t(r.count)]),
      )}${note(e.criteria)}${ref(e.reference)}`)
  );
}

function itemF(f: Rec) {
  const head = `<h2 id="alinea-f">f) Comparação com o relatório anterior</h2>`;
  const skip = notRequired(f);
  if (skip) return head + skip;
  if (f.status !== "compared")
    return `${head}${statusLine(f)}${note(f.note)}${ref(f.reference)}`;
  const prev = obj(f.previous);
  return `${head}${statusLine(f)}<p>Anterior: versão ${t(prev.version)}, ${formatDateBr(String(prev.periodStart ?? ""))} a ${formatDateBr(String(prev.periodEnd ?? ""))}.</p>
${has(f.previousNotice) ? `<p class="warn">Atenção: ${t(f.previousNotice)}</p>` : ""}${has(f.criteriaNote) ? `<p class="warn">Mudança de critério: ${t(f.criteriaNote)}</p>` : ""}
${table(
  ["Indicador", "Anterior", "Atual", "Diferença"],
  arr(f.comparisons).map((r) => {
    const d = Number(r.difference);
    return [
      t(r.indicator),
      t(r.previous),
      t(r.current),
      `${d > 0 ? "+" : ""}${t(r.difference)}`,
    ];
  }),
)}
${table(
  ["Indicador", "Anterior", "Atual", "Diferença"],
  arr(f.percentComparisons).map((r) => [
    t(r.indicator),
    t(r.previous),
    t(r.current),
    t(r.difference),
  ]),
  "Percentuais da alínea c (só com as duas células publicadas)",
)}
${note(f.scope)}<h3>Discussão das variações (texto do médico${has(f.discussionAuthor) ? `: ${t(f.discussionAuthor)}` : ""})</h3><p class="free">${t(f.discussion)}</p>${ref(f.reference)}`;
}

function sectionForecast(fc: Rec) {
  if (!has(fc.status)) return "";
  const period = obj(fc.period);
  const periodic = obj(fc.periodic);
  const head = `<h2 id="previstos">Exames previstos para o período seguinte</h2>`;
  if (fc.status !== "available")
    return `${head}${statusLine(fc)}${note(fc.note)}${onDemand(fc)}`;
  return `${head}<p>Período: ${formatDateBr(String(period.start ?? ""))} a ${formatDateBr(String(period.end ?? ""))}. Periódicos previstos: <strong>${t(periodic.total)}</strong> (exames clínicos: ${t(periodic.clinicalExams)}).</p>
${table(
  ["Código", "Complementar periódico", "Previstos"],
  arr(periodic.complementary).map((r) => [
    t(r.procedureCode),
    t(r.description),
    t(r.count),
  ]),
)}
${table(
  ["Grupo", "Exames periódicos previstos"],
  arr(periodic.byGroup).map((r) => [t(r.label), t(r.count)]),
)}
<p>Trabalhadores com exame "a definir": ${t(fc.toDefineWorkers)} · exames atrasados (à parte): ${t(fc.overdue)}</p>
${onDemand(fc)}${note(fc.note)}${ref(fc.reference)}`;
}

function onDemand(fc: Rec) {
  return table(
    ["Exame sob demanda", "Previsão"],
    arr(fc.onDemand).map((o) => {
      const est = obj(o.estimate);
      return [
        t(o.label),
        has(est.value)
          ? `${t(o.text)} · ${t(est.label)}: ${t(est.value)}${has(est.note) ? ` (${t(est.note)})` : ""}`
          : t(o.text),
      ];
    }),
  );
}

/**
 * Inscrição da empresa (§13, resíduo 12): conteúdo v7 traz `registration` (CNPJ, que aceita o
 * alfanumérico, ou CAEPF só com os dígitos). Sem o campo (v1–v6), o texto de antes, byte a byte.
 */
function registration(c: Rec): { label: string; value: string } {
  const r = obj(c.registration);
  if (r.type === "caepf") return { label: "CAEPF", value: t(r.number) };
  // Sem CNPJ cadastrado: "—", como na v1–v6.
  if (r.type === "cnpj")
    return {
      label: "CNPJ",
      value: has(r.number) ? escapeHtml(formatInscription(String(r.number))) : "—",
    };
  return {
    label: "CNPJ",
    value: escapeHtml(formatCnpj(String(obj(c.company).cnpj ?? ""))),
  };
}

/**
 * v7 (§13, resíduo 9): termos de transferência de prontuários com data no período, só data e
 * situação. Sem o campo (v1–v6) → "".
 */
function sectionCustodyTransfers(ct: Rec) {
  if (!has(ct.status)) return "";
  const items = arr(ct.items);
  return `<h2 id="transferencia-prontuarios">Termos de transferência de prontuários no período (${t(
    ct.reference,
  )})</h2>${
    items.length
      ? table(
          ["Data do termo", "Situação na geração"],
          items.map((i) => [formatDateBr(String(i.transferOn ?? "")), t(i.statusLabel)]),
        )
      : ""
  }<p>${t(ct.note)}</p>`;
}

function sectionTransferred(tr: Rec) {
  if (!has(tr.status)) return "";
  const decl = obj(tr.declaration);
  return `<h2 id="prontuarios">Prontuários do médico anterior (NR-7 7.6.3 e 7.6.4)</h2><p>${t(tr.note)}</p>${
    has(decl.status)
      ? `<p>Declaração: <strong>${t(
          TRANSFERRED_RECORDS_LABELS[
            decl.status as keyof typeof TRANSFERRED_RECORDS_LABELS
          ] ?? decl.status,
        )}</strong>${has(decl.note) ? ` — ${t(decl.note)}` : ""}</p>`
      : ""
  }${note(tr.basis)}`;
}

const monthYear = (v: unknown) => {
  const key = typeof v === "string" ? v : "";
  return /^\d{4}-\d{2}/.test(key) ? `${key.slice(5, 7)}/${key.slice(0, 4)}` : "—";
};

const ANNEX_STYLE = `<style>
h2.annex { break-before: page; page-break-before: always; }
table.annex { table-layout: fixed; font-size: 7.5px; }
table.annex th, table.annex td { padding: 2px 2px; }
table.annex th.it { width: 4%; } table.annex th.ac { width: 21%; } table.annex th.re { width: 12%; } table.annex th.ln { width: 8%; } table.annex th.st { width: 11%; }
table.annex th.m, table.annex td.m { text-align: center; }
table.annex td.m.p { background: #e0e7ff; font-weight: 700; } table.annex td.m.r { background: #dcfce7; font-weight: 700; } table.annex td.m.late { background: #fee2e2; font-weight: 700; }
table.annex tr.prog td { border-top: 1.5px solid #64748b; }
</style>`;

/**
 * v6 (NOB-110, F5b §8.2): anexo programado × realizado do cronograma anual, no formato do Anexo IV
 * do modelo anual (cada ação em duas linhas), meses recortados ao período, um bloco por ciclo.
 * Rótulos em texto (a cor é só reforço). Conteúdos v1–v5 (`not_included` ou sem o campo) → "".
 */
function sectionScheduleAnnex(sc: Rec) {
  const head = `<h2 class="annex" id="anexo-cronograma">Anexo — Cronograma anual: programado × realizado</h2>`;
  if (sc.status === "not_registered" || sc.status === "not_baselined")
    return `${head}<p class="status">Situação: <strong>${
      sc.status === "not_registered" ? "ciclo não cadastrado" : "programação não aprovada"
    }</strong></p>${note(sc.note)}${ref(sc.reference)}`;
  if (sc.status !== "included") return "";
  const blocks = arr(sc.cycles)
    .map((cy) => {
      const months = arr(cy.months);
      const rows = arr(cy.rows);
      const body = rows
        .map((r) => {
          const programmed = (
            Array.isArray(r.programmed) ? r.programmed : []
          ) as unknown[];
          const realized = (
            Array.isArray(r.realizedCells) ? r.realizedCells : []
          ) as unknown[];
          const pCells = months
            .map((_, i) => {
              const v = String(programmed[i] ?? "");
              return `<td class="m${v ? " p" : ""}">${escapeHtml(v)}</td>`;
            })
            .join("");
          const rCells = months
            .map((_, i) => {
              const v = String(realized[i] ?? "");
              const cls = /A/.test(v) ? " late" : /R|E/.test(v) ? " r" : "";
              return `<td class="m${cls}">${escapeHtml(v)}</td>`;
            })
            .join("");
          return `<tr class="prog"><td rowspan="2">${t(r.item)}</td><td rowspan="2">${t(r.what)}${
            r.addedAfterBaseline
              ? `<br><span class="legend">acrescentada após a aprovação</span>`
              : ""
          }</td><td rowspan="2">${t(r.who)}</td><td>Programado</td>${pCells}<td rowspan="2"><strong>${t(
            r.statusLabel,
          )}</strong><br><span class="legend">${t(r.realized)}</span></td></tr><tr><td>Realizado</td>${rCells}</tr>`;
        })
        .join("");
      const grid = `<table class="annex"><thead><tr><th class="it">Item</th><th class="ac">Ação macro</th><th class="re">Responsável</th><th class="ln">Status</th>${months
        .map((m) => `<th class="m">${t(m.label)}</th>`)
        .join(
          "",
        )}<th class="st">Situação no ciclo</th></tr></thead><tbody>${body}</tbody></table>`;
      const delays = rows.flatMap((r) =>
        arr(r.reschedules).map(
          (x) =>
            `<li>Item ${t(r.item)} (${t(r.what)}): ${t(x.from)} → ${t(x.to)}. Motivo: ${t(x.reason)}</li>`,
        ),
      );
      const indicators = table(
        [
          "Indicador",
          "Resultado (numerador ÷ denominador, sobre o denominador)",
          "À parte",
        ],
        arr(cy.indicators).map((i) => [
          `${t(i.key)} · ${t(i.label)}`,
          `${t(i.text)}${
            arr(i.breakdown).length
              ? `<br>${arr(i.breakdown)
                  .map((b) => `${t(b.label)}: ${t(b.text)}`)
                  .join("<br>")}`
              : ""
          }`,
          (Array.isArray(i.apart) ? (i.apart as unknown[]) : [])
            .map((a) => t(a))
            .join("<br>") || "—",
        ]),
        `Indicadores do ciclo até ${monthYear(cy.referenceMonth)} (denominador sempre escrito)`,
      );
      return `<h3>Ciclo ${monthYear(cy.startMonth)} a ${monthYear(cy.endMonth)} · ${t(cy.statusLabel)}${
        has(cy.baselinedAt)
          ? ` · programação aprovada em ${formatDateBr(String(cy.baselinedAt))}`
          : ""
      }</h3>${has(cy.baselineSha256) ? `<p class="ref">SHA-256 da linha de base: <code>${t(cy.baselineSha256)}</code></p>` : ""}${note(cy.basis)}${grid}<h4>Observação de adiamentos (reprogramações com motivo)</h4>${
        delays.length
          ? `<ul>${delays.join("")}</ul>`
          : "<p>Nenhuma reprogramação no ciclo.</p>"
      }${indicators}`;
    })
    .join("");
  return `${ANNEX_STYLE}${head}<p>Data de referência: <strong>${t(sc.referenceLabel)}</strong>. ${t(sc.basis, "")}</p>${
    has(sc.draftNote) ? `<p class="warn">${t(sc.draftNote)}</p>` : ""
  }${blocks}<p class="legend"><strong>Legenda (texto, nunca só cor):</strong> ${t(sc.legend)}</p>${ref(sc.reference)}`;
}

export function buildAnalyticalReportPdfHtml(
  content: unknown,
  options: AnalyticalReportPdfOptions,
): string {
  const c = obj(content);
  const company = obj(c.company);
  const period = obj(c.period);
  const author = obj(c.author);
  const items = obj(c.items);
  const doc = obj(c.document);
  const revision = obj(c.revision);
  const dimension = obj(c.dimension);
  const pcmso = obj(c.pcmsoVersions);
  const presentation = obj(c.presentation);
  const insufficiency = obj(c.insufficiency);
  const establishments = arr(company.establishments);
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório analítico do PCMSO — versão ${options.version}</title><style>
body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5px; color: #1e293b; line-height: 1.4; }
h1 { font-size: 17px; margin: 0 0 4px; } h2 { font-size: 13px; margin: 16px 0 6px; border-bottom: 1px solid #5b63f5; padding-bottom: 2px; page-break-after: avoid; }
h3 { font-size: 11.5px; margin: 10px 0 4px; } h4 { font-size: 10.5px; margin: 8px 0 3px; }
table { width: 100%; border-collapse: collapse; margin: 4px 0 8px; page-break-inside: auto; } tr { page-break-inside: avoid; }
th, td { border: 1px solid #cbd5e1; padding: 3px 5px; text-align: left; vertical-align: top; } th { background: #eef2ff; }
caption { text-align: left; font-weight: 700; padding: 2px 0; }
.banner { border: 2px solid #b42828; color: #b42828; font-weight: 700; padding: 6px; text-align: center; margin-bottom: 8px; }
.warn { border-left: 3px solid #b45309; padding-left: 6px; } .note { color: #334155; } .ref { color: #64748b; font-size: 9px; break-before: avoid; page-break-before: avoid; }
.legend { font-size: 9px; color: #334155; } .free { white-space: pre-wrap; border: 1px solid #e2e8f0; padding: 6px; }
.meta td:first-child { width: 32%; font-weight: 700; }
</style></head><body>
<div class="banner">${escapeHtml(ANALYTICAL_PDF_PREVIEW_BANNER)} · ${
    options.finalizedAt
      ? `finalizado pelo médico responsável em ${formatDateBr(options.finalizedAt)}`
      : "NÃO finalizado pelo médico responsável"
  }${options.supersededBy ? ` · SUBSTITUÍDO pela versão ${options.supersededBy.version} (retificação)` : ""}</div>
<h1>${t(doc.title, "Relatório analítico anual do PCMSO")}</h1>
<p>${t(doc.separation, "")}</p>
${options.legacyNotice ? `<p class="warn">Atenção: ${escapeHtml(options.legacyNotice)}</p>` : ""}
${has(revision.reason) ? `<p class="warn">Retificação: ${t(revision.note)} Motivo: ${t(revision.reason)}</p>` : ""}
<h2 id="identificacao">Identificação</h2>
<table class="meta"><tbody>
<tr><td>Razão social</td><td>${t(company.razaoSocial)}</td></tr>
<tr><td>${registration(c).label}</td><td>${registration(c).value}</td></tr>
${has(company.nomeFantasia) ? `<tr><td>Nome fantasia</td><td>${t(company.nomeFantasia)}</td></tr>` : ""}
<tr><td>CNAE / atividade</td><td>${t(company.cnae, "não cadastrado")}${has(company.mainActivity) ? ` — ${t(company.mainActivity)}` : ""}</td></tr>
<tr><td>Grau de risco</td><td>${t(company.riskGrade, "não cadastrado")}</td></tr>
${has(company.address) ? `<tr><td>Endereço</td><td>${t(company.address)}</td></tr>` : ""}
<tr><td>Período</td><td>${formatDateBr(String(period.start ?? ""))} a ${formatDateBr(String(period.end ?? ""))}. ${t(period.basis, "")}</td></tr>
<tr><td>Médico responsável</td><td>${t(author.name)} — ${t(author.registration)}</td></tr>
${has(dimension.label) ? `<tr><td>Recorte</td><td>${t(dimension.label)}. ${t(dimension.basis, "")}</td></tr>` : ""}
<tr><td>Versão e integridade</td><td>Versão ${options.version} (conteúdo v${t(c.schemaVersion, "1")}), gerada em ${formatDateBr(options.generatedAt)} · SHA-256 do conteúdo arquivado: <code>${escapeHtml(options.contentSha256)}</code></td></tr>
</tbody></table>
${
  establishments.length
    ? table(
        ["Estabelecimento", "Tipo", "Situação", "Local"],
        establishments.map((e) => [
          t(e.name),
          t(e.typeLabel),
          t(e.statusLabel),
          t(e.location),
        ]),
        "Estabelecimentos",
      )
    : ""
}
${note(c.ownership)}
${sectionWorkforce(c)}
${sectionSimplification(c)}
${itemA(obj(items.a))}
${itemB(obj(items.b))}
${itemC(obj(items.c))}
${itemD(obj(items.d))}
${itemE(obj(items.e))}
${itemF(obj(items.f))}
${sectionForecast(obj(c.forecast))}
${sectionTransferred(obj(c.transferredRecords))}${sectionCustodyTransfers(obj(c.custodyTransfers))}
${has(insufficiency.doctorNote) ? `<h2 id="insuficiencias">Insuficiências registradas pelo médico (7.6.4)</h2><p class="free">${t(insufficiency.doctorNote)}</p>` : ""}
${
  has(pcmso.note)
    ? `<h2 id="pcmso">Versões do PCMSO no período</h2>${table(
        ["Tipo", "Versão", "Data", "SHA-256"],
        arr(pcmso.items).map((p) => [
          p.kind === "signed" ? "PCMSO assinado" : "Prévia gerada",
          t(p.version),
          formatDateBr(String(p.date ?? "")),
          `<code>${t(p.sha256)}</code>`,
        ]),
      )}${note(pcmso.note)}`
    : ""
}
<h2 id="apresentacao">Apresentação e discussão (NR-7 7.6.5)</h2><p>${t(presentation.note)}</p>${sectionScheduleAnnex(obj(c.schedule))}
</body></html>`;
}

export function buildAnalyticalReportPdfHeaderHtml(
  content: unknown,
  options: Pick<AnalyticalReportPdfOptions, "version" | "generatedAt">,
): string {
  const company = obj(obj(content).company);
  const inscription = registration(obj(content));
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body { margin: 0; }
.header { box-sizing: border-box; width: 100%; margin: 0; padding: 0 12mm; font-family: Arial, Helvetica, sans-serif; font-size: 7.5px; color: #444; }
.bar { display: flex; justify-content: space-between; gap: 8px; border-bottom: 1px solid #5b63f5; padding-bottom: 3px; }
.left { font-weight: 700; color: #1e293b; white-space: nowrap; }
.mid { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: center; }
.right { white-space: nowrap; }
</style></head><body>
<div class="header"><div class="bar"><span class="left">Relatório analítico · NR-7 7.6.2</span><span class="mid">${t(
    company.razaoSocial,
    "",
  )} · ${inscription.label} ${inscription.value} · versão ${options.version} · gerada em ${formatDateBr(
    options.generatedAt,
  )}</span><span class="right">Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div></div>
</body></html>`;
}

export function buildAnalyticalReportPdfFooterHtml(
  options: Pick<AnalyticalReportPdfOptions, "version" | "contentSha256">,
): string {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body { margin: 0; }
.footer { box-sizing: border-box; width: 100%; margin: 0; padding: 0 12mm; font-family: Arial, Helvetica, sans-serif; font-size: 8px; color: #555; }
.bar { display: flex; justify-content: space-between; gap: 8px; border-top: 1px solid #ccc; padding-top: 3px; }
.left { color: #b42828; font-weight: 700; white-space: nowrap; }
.mid { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: center; }
</style></head><body>
<div class="footer"><div class="bar"><span class="left">${escapeHtml(ANALYTICAL_PDF_PREVIEW_BANNER)}</span><span class="mid">versão ${options.version} · SHA-256 ${escapeHtml(
    options.contentSha256.slice(0, 16),
  )}… · gerado da visualização protegida do conteúdo arquivado</span></div></div>
</body></html>`;
}
