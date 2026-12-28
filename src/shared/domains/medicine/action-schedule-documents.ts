import {
  CYCLE_STATUS_LABELS,
  cycleEndMonth,
  dateLabel,
  isOverdue,
  monthLabel,
  monthLabelLong,
  monthOf,
  type ActionScheduleView,
  type CycleStatus,
  type PendingItem,
  type ScheduleRow,
} from "./action-schedule";

/**
 * Documentos do cronograma anual de ações do PCMSO (NOB-110, F5b; desenho F5 §7.4 e §8). Funções
 * puras sobre a visão da F5a (`buildActionScheduleView`): nenhum cálculo paralelo de situação,
 * realizado ou indicador. Três saídas:
 * - pendências AGREGADAS do PDF de acompanhamento (D11: sem nome, sem id de trabalhador);
 * - cronograma anual do PCMSO conteúdo v8: só o PROGRAMADO do ciclo cadastrado (REQ-CR-01), ou o
 *   derivado da v7 com aviso quando a empresa não cadastrou o ciclo;
 * - anexo programado × realizado do relatório analítico conteúdo v6 (Anexo IV do modelo anual),
 *   recortado ao período do relatório, um bloco por ciclo.
 * Nada clínico: só ações, meses, contagens, referências de evidência e motivos de reprogramação.
 */

// ── Pendências agregadas (PDF de acompanhamento) ─────────────────────────────

export type AggregatedPendingRow = {
  key:
    | "overdue_unjustified"
    | "overdue_justified"
    | "exam_target"
    | "return_to_work"
    | "dismissal";
  label: string;
  count: number;
  /** Detalhe agregado (itens da ação, meses, prazos): nunca nome nem id de trabalhador. */
  detail: string;
};

const AGGREGATED_PENDING_LABELS: Record<AggregatedPendingRow["key"], string> = {
  overdue_unjustified: "Ações atrasadas sem justificativa",
  overdue_justified: "Ações atrasadas com justificativa",
  exam_target: "Metas de exame vencidas sem exame registrado",
  return_to_work: "Exames de retorno ao trabalho pendentes",
  dismissal: "Exames demissionais pendentes",
};

const countBy = (values: readonly string[]) => {
  const map = new Map<string, number>();
  for (const v of values) map.set(v, (map.get(v) ?? 0) + 1);
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
};

/**
 * Pendências da F5a agregadas por tipo (D11): contagem e detalhe por item da ação, mês ou prazo.
 * Lê só `kind`, `justified`, `actionItem`, `deadline` e `detail` de ações; o nome, a função e o id
 * do trabalhador nunca são lidos.
 */
export function aggregatePending(items: readonly PendingItem[]): AggregatedPendingRow[] {
  const rows: AggregatedPendingRow[] = [];
  const slots = items.filter((i) => i.kind === "overdue_slot");
  for (const justified of [false, true]) {
    const list = slots.filter((i) => i.justified === justified);
    rows.push({
      key: justified ? "overdue_justified" : "overdue_unjustified",
      label:
        AGGREGATED_PENDING_LABELS[
          justified ? "overdue_justified" : "overdue_unjustified"
        ],
      count: list.length,
      detail: list.length
        ? list.map((i) => `item ${i.actionItem ?? "—"} (${i.deadlineLabel})`).join("; ")
        : "Nenhuma.",
    });
  }
  const targets = items.filter((i) => i.kind === "exam_target");
  rows.push({
    key: "exam_target",
    label: AGGREGATED_PENDING_LABELS.exam_target,
    count: targets.length,
    detail: targets.length
      ? `Por mês previsto: ${countBy(
          targets.map((i) => (i.deadline ? monthOf(i.deadline) : "")),
        )
          .map(([m, n]) => `${m ? monthLabelLong(m) : "sem mês"}: ${n}`)
          .join("; ")}. Nomes só na tela de pendências e no CSV (acesso da equipe).`
      : "Nenhuma.",
  });
  for (const kind of ["return_to_work", "dismissal"] as const) {
    const list = items.filter((i) => i.kind === kind);
    const withDate = list.filter((i) => i.deadline);
    rows.push({
      key: kind,
      label: AGGREGATED_PENDING_LABELS[kind],
      count: list.length,
      detail: list.length
        ? [
            withDate.length
              ? `Por mês do prazo: ${countBy(withDate.map((i) => monthOf(i.deadline!)))
                  .map(([m, n]) => `${monthLabelLong(m)}: ${n}`)
                  .join("; ")}`
              : "",
            list.length - withDate.length
              ? `${list.length - withDate.length} sem data conhecida`
              : "",
          ]
            .filter(Boolean)
            .join("; ") + "."
        : "Nenhuma.",
    });
  }
  return rows;
}

// ── PCMSO conteúdo v8: cronograma anual do ciclo cadastrado ──────────────────

export const PCMSO_ANNUAL_SCHEDULE_DERIVED_NOTICE =
  "Cronograma anual não cadastrado: programação derivada do cronograma nominal e das campanhas.";

export const PCMSO_ANNUAL_SCHEDULE_DRAFT_NOTICE =
  "Programação não aprovada: o ciclo cadastrado ainda está em rascunho. As linhas de exames trazem a contagem provisória do cronograma nominal (a que seria congelada se a programação fosse aprovada na data da prévia).";

export const PCMSO_ANNUAL_SCHEDULE_V8_LEGEND =
  "Só a programação (NR-7 7.5.4). P = programado no mês; P* = reprogramado para este mês; →MM/AA = saiu deste mês para o mês indicado; número = metas de exame previstas no mês. Texto: ação sem mês fixo (sob demanda ou a definir). O realizado é acompanhado no documento de acompanhamento do cronograma e no relatório analítico.";

export type PcmsoRegisteredScheduleRow = {
  item: number;
  category: string;
  action: string;
  responsible: string;
  cells: string[] | null;
  text: string | null;
  /** Marcas da programação (reprogramação, cancelamento), em texto; nunca o realizado. */
  status: string | null;
};

export type PcmsoPlan5w1hRow = {
  item: number;
  category: string;
  what: string;
  who: string;
  how: string;
  where: string;
  why: string;
  when: string;
  addedAfterBaseline: boolean;
};

/** Marcas do programado de uma linha: reprogramações e cancelamentos (sem o realizado). */
function programmingMarks(row: ScheduleRow): string | null {
  const marks = [
    ...row.slots
      .filter((s) => s.current !== s.original)
      .map(
        (s) =>
          `reprogramado para ${monthLabel(s.current)} (original ${monthLabel(s.original)})`,
      ),
    ...row.slots
      .filter((s) => s.status === "cancelled")
      .map((s) => `cancelado em ${monthLabel(s.current)}`),
  ];
  if (row.addedAfterBaseline) marks.push("acrescentada após a aprovação");
  return marks.length ? marks.join("; ") : null;
}

function programmedRow(row: ScheduleRow): PcmsoRegisteredScheduleRow {
  const base = {
    item: row.item,
    category: row.categoryLabel,
    action: row.what,
    responsible: row.who,
    status: programmingMarks(row),
  };
  if (row.sourceKind === "on_demand_exams")
    return {
      ...base,
      cells: null,
      text: "Sob demanda, nos prazos da NR-7 (sem mês programado)",
    };
  const cells = row.cells.map((c) => c.programmed);
  if (!cells.some(Boolean))
    return {
      ...base,
      cells: null,
      text: row.sourceKind === "nominal_exams" ? row.whenOriginal : "A definir",
    };
  return { ...base, cells, text: null };
}

/**
 * Cronograma anual do PCMSO v8 a partir da visão do ciclo cadastrado (programado apenas). Linhas de
 * exames: contagem das metas por mês (ciclo aprovado) ou a contagem provisória do nominal
 * (rascunho), conforme as metas que o chamador passou à visão.
 */
export function pcmsoRegisteredAnnualSchedule(view: ActionScheduleView) {
  const cycle = view.cycle;
  const carried = view.rows.reduce((sum, r) => sum + (r.exam?.carriedOver ?? 0), 0);
  return {
    source: "registered_cycle" as const,
    startMonth: monthOf(cycle.startMonth),
    endMonth: cycleEndMonth(cycle.startMonth),
    cycleStatus: cycle.status,
    cycleStatusLabel: CYCLE_STATUS_LABELS[cycle.status],
    baselinedAt: cycle.baselinedAt,
    baselineSha256: cycle.baselineSha256,
    notice: cycle.status === "draft" ? PCMSO_ANNUAL_SCHEDULE_DRAFT_NOTICE : null,
    basis: view.basis,
    months: cycle.months,
    rows: view.rows.map(programmedRow),
    plan5w1h: view.rows.map(
      (r): PcmsoPlan5w1hRow => ({
        item: r.item,
        category: r.categoryLabel,
        what: r.what,
        who: r.who,
        how: r.how,
        where: r.where,
        why: r.why,
        when:
          r.whenCurrent === r.whenOriginal
            ? r.whenCurrent
            : `${r.whenCurrent} (programação original: ${r.whenOriginal})`,
        addedAfterBaseline: r.addedAfterBaseline,
      }),
    ),
    legend: PCMSO_ANNUAL_SCHEDULE_V8_LEGEND,
    overdueNote: carried
      ? `${carried} meta(s) de exame vencida(s) antes do início do ciclo (atrasados herdados), fora da contagem mensal.`
      : null,
  };
}
export type PcmsoRegisteredAnnualSchedule = ReturnType<
  typeof pcmsoRegisteredAnnualSchedule
>;

/** v8 sem ciclo cadastrado: a programação derivada da v7, com o aviso. */
export function pcmsoDerivedAnnualSchedule<T extends object>(derived: T) {
  return {
    source: "derived" as const,
    notice: PCMSO_ANNUAL_SCHEDULE_DERIVED_NOTICE,
    ...derived,
  };
}

// ── Relatório analítico conteúdo v6: anexo programado × realizado ───────────

export const ANNEX_NOT_REGISTERED_NOTE =
  "Nenhum ciclo do cronograma anual de ações cadastrado que cruze o período do relatório. Nenhum programado × realizado é presumido.";

export const ANNEX_NOT_BASELINED_NOTE =
  "Os ciclos do cronograma anual que cruzam o período ainda estão em rascunho (programação não aprovada): sem programação original guardada, o programado × realizado não é publicado.";

export const ANNEX_BASIS =
  "Anexo IV do modelo anual: cada ação em duas linhas (programado e realizado), meses recortados ao período do relatório, um bloco por ciclo. O realizado vem dos fatos do sistema (exame registrado, campanha concluída, PCMSO assinado, relatório finalizado, apresentação registrada) ou do registro manual com evidência. Só agregado: sem nome, sem identificador de trabalhador e sem meta individual; nada é publicado por grupo (GES, função ou unidade). Os indicadores são do ciclo até a data de referência, com o denominador escrito.";

export const ANNEX_LEGEND =
  "Programado: P = programado no mês; P* = reprogramado para este mês; →MM/AA = saiu deste mês; número = metas de exame previstas. Realizado: R = realizado; R! = realizado com atraso; A = atrasado; E = em andamento; C = cancelado; número = metas do mês já realizadas (exames) ou exames registrados (sob demanda). Sem cor como único sinal.";

type Period = { periodStart: string; periodEnd: string };

/** Meses do ciclo dentro do período do relatório (recorte, D16). */
function clippedMonthKeys(view: ActionScheduleView, period: Period) {
  const from = monthOf(period.periodStart);
  const to = monthOf(period.periodEnd);
  return view.cycle.months.filter((m) => m.key >= from && m.key <= to);
}

/** Um bloco do anexo (um ciclo), só com campos agregados em lista branca. */
export function annexCycleBlock(view: ActionScheduleView, period: Period) {
  const months = clippedMonthKeys(view, period);
  const keys = new Set(months.map((m) => m.key));
  return {
    startMonth: monthOf(view.cycle.startMonth),
    endMonth: cycleEndMonth(view.cycle.startMonth),
    status: view.cycle.status as CycleStatus,
    statusLabel: CYCLE_STATUS_LABELS[view.cycle.status],
    baselinedAt: view.cycle.baselinedAt,
    baselineSha256: view.cycle.baselineSha256,
    referenceMonth: view.refMonth,
    basis: view.basis,
    months,
    rows: view.rows.map((r) => {
      const cells = r.cells.filter((c) => keys.has(c.month));
      return {
        item: r.item,
        category: r.categoryLabel,
        what: r.what,
        who: r.who,
        programmedOriginal: r.whenOriginal,
        programmedCurrent: r.whenCurrent,
        realized: r.realizedText,
        statusLabel: r.statusLabel,
        overdue: r.slots.some((s) => isOverdue(s.status)),
        addedAfterBaseline: r.addedAfterBaseline,
        programmed: cells.map((c) => c.programmed),
        realizedCells: cells.map((c) => c.realized),
        reschedules: r.reschedules.map((x) => ({
          from: monthLabel(x.from),
          to: monthLabel(x.to),
          reason: x.reason,
        })),
      };
    }),
    indicators: view.indicators.map((i) => ({
      key: i.key,
      label: i.label,
      numerator: i.numerator,
      denominator: i.denominator,
      denominatorLabel: i.denominatorLabel,
      text: i.text,
      apart: [...i.apart],
      ...(i.breakdown ? { breakdown: i.breakdown.map((b) => ({ ...b })) } : {}),
    })),
    unplannedRealized: { ...view.unplannedRealized },
  };
}
export type AnnexCycleBlock = ReturnType<typeof annexCycleBlock>;

/**
 * Anexo do relatório analítico v6 (§8.2): ciclos que cruzam o período; sem ciclo →
 * `not_registered`; só rascunho → `not_baselined`. Os rascunhos ao lado de ciclos aprovados
 * aparecem só como nota (sem programado × realizado).
 */
export function analyticalScheduleAnnex(input: {
  period: Period;
  referenceDate: string;
  views: readonly ActionScheduleView[];
  draftCycles: readonly string[];
}) {
  const draftNote = input.draftCycles.length
    ? `Ciclo(s) em rascunho no período, fora do anexo (programação não aprovada): ${[
        ...input.draftCycles,
      ]
        .map((m) => monthLabelLong(monthOf(m)))
        .sort()
        .join(", ")}.`
    : null;
  if (!input.views.length && !input.draftCycles.length)
    return {
      status: "not_registered" as const,
      note: ANNEX_NOT_REGISTERED_NOTE,
      reference: "NR-7 7.6.2; 7.6.5 (apresentação)",
    };
  if (!input.views.length)
    return {
      status: "not_baselined" as const,
      note: `${ANNEX_NOT_BASELINED_NOTE} ${draftNote ?? ""}`.trim(),
      reference: "NR-7 7.6.2; 7.6.5 (apresentação)",
    };
  return {
    status: "included" as const,
    title: "Anexo — Cronograma anual: programado × realizado",
    referenceDate: input.referenceDate,
    referenceLabel: dateLabel(input.referenceDate),
    basis: ANNEX_BASIS,
    legend: ANNEX_LEGEND,
    draftNote,
    cycles: [...input.views]
      .sort((a, b) => a.cycle.startMonth.localeCompare(b.cycle.startMonth))
      .map((v) => annexCycleBlock(v, input.period)),
    reference: "NR-7 7.6.2; 7.6.5 (apresentação)",
  };
}
export type AnalyticalScheduleAnnex = ReturnType<typeof analyticalScheduleAnnex>;
