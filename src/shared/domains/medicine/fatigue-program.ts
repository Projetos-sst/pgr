/**
 * Programa de fadiga — check-in de sono e jornada (NOB-142, MED-23). Regras puras: validação das
 * entradas, imutabilidade da versão publicada do questionário, validação das respostas, meses
 * fechados dos agregados (calculados no banco) e supressão de grupos pequenos.
 *
 * Sem critério clínico (decisão do tech lead, pendência M5 com o médico): o sistema não traz
 * escala validada (Karolinska, Epworth, Samn-Perelli etc.; licença a conferir, ANAMT-RQ-34), não
 * traz pergunta pronta, não calcula escore, limiar, risco nem rótulo de "fatigado", e não envia
 * nada a IA. As perguntas são escritas pelo médico coordenador; os agregados são só números.
 *
 * Dado individual (check-in e respostas) é dado de saúde (LGPD art. 11): só a equipe de saúde lê
 * (examinador ou coordenador vinculado e verificado). O escritório vê só agregados com grupo
 * mínimo. Nunca vai ao ASO, ao PCMSO, a exportação ou a IA.
 */
import { z } from "zod";

import { todayInSaoPaulo } from "@/shared/dates";

export const FATIGUE_QUESTION_KINDS = [
  "scale_0_10",
  "yes_no",
  "hours",
  "free_text",
] as const;
export type FatigueQuestionKind = (typeof FATIGUE_QUESTION_KINDS)[number];

export const FATIGUE_QUESTION_KIND_LABELS: Record<FatigueQuestionKind, string> = {
  scale_0_10: "Escala de 0 a 10",
  yes_no: "Sim ou não",
  hours: "Horas (0 a 24)",
  free_text: "Texto livre (não entra nos agregados)",
};

export const FATIGUE_CHANNELS = ["health_team", "worker_portal"] as const;
export type FatigueChannel = (typeof FATIGUE_CHANNELS)[number];

export const FATIGUE_CHANNEL_LABELS: Record<FatigueChannel, string> = {
  health_team: "Equipe de saúde",
  worker_portal: "Portal do trabalhador",
};

/** O portal do trabalhador não existe (NOB-122/123, pendência J2): canal recusado no app e no banco. */
export const WORKER_PORTAL_UNAVAILABLE =
  "Portal do trabalhador indisponível (NOB-122/123).";

export const FATIGUE_SCOPES = ["company", "ges"] as const;
export type FatigueScope = (typeof FATIGUE_SCOPES)[number];

export const FATIGUE_SCOPE_LABELS: Record<FatigueScope, string> = {
  company: "Empresa inteira",
  ges: "GES selecionados",
};

export const FATIGUE_MIN_GROUP_SIZE_DEFAULT = 5;
/** Piso do grupo mínimo dos agregados (CHECK no banco). */
export const FATIGUE_MIN_GROUP_SIZE_FLOOR = 3;
export const FATIGUE_MIN_GROUP_SIZE_MAX = 1000;
export const FATIGUE_OBJECTIVE_MAX = 2000;
export const FATIGUE_QUESTION_TEXT_MAX = 500;
export const FATIGUE_SOURCE_NOTE_MAX = 500;
export const FATIGUE_QUESTIONS_MAX = 50;
export const FATIGUE_FREE_TEXT_MAX = 2000;
export const FATIGUE_TARGET_GES_MAX = 200;

export const FATIGUE_EMPTY_QUESTIONNAIRE_HELP =
  "Nenhuma pergunta vem pronta: o médico coordenador escreve as perguntas e a fonte de cada uma (por exemplo, o instrumento e a licença, se adotar algum). O sistema não traz escala validada nem calcula escore.";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validIso = (v: string) =>
  ISO.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

const emptyToNull = (v: unknown) =>
  v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? null : v;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isoDate = (message: string) =>
  z.string({ error: message }).trim().refine(validIso, message);

const booleanish = z.preprocess(
  (v) => (v === "on" || v === "true" ? true : v === "false" || v === "off" ? false : v),
  z.boolean({ error: "Informe se o programa está ativo." }),
);

/** Configuração do programa pelo coordenador (substituição completa). */
export const fatigueProgramInputSchema = z
  .object({
    enabled: booleanish.default(true),
    objective: z
      .string({ error: "Informe o objetivo do programa." })
      .trim()
      .min(1, "Informe o objetivo do programa.")
      .max(
        FATIGUE_OBJECTIVE_MAX,
        `Objetivo: máximo de ${FATIGUE_OBJECTIVE_MAX.toLocaleString("pt-BR")} caracteres.`,
      ),
    scope: z.enum(FATIGUE_SCOPES, { error: "Público-alvo inválido." }),
    targetGesIds: z
      .array(z.string().regex(UUID, "GES inválido."), { error: "GES inválidos." })
      .max(FATIGUE_TARGET_GES_MAX, `No máximo ${FATIGUE_TARGET_GES_MAX} GES.`)
      .default([]),
    periodStart: isoDate("Início do período inválido."),
    periodEnd: z.preprocess(emptyToNull, isoDate("Fim do período inválido.").nullable()),
    minGroupSize: z.coerce
      .number({ error: "Grupo mínimo inválido." })
      .int("O grupo mínimo é um número inteiro de trabalhadores.")
      .min(
        FATIGUE_MIN_GROUP_SIZE_FLOOR,
        `O grupo mínimo dos agregados é de pelo menos ${FATIGUE_MIN_GROUP_SIZE_FLOOR} trabalhadores.`,
      )
      .max(FATIGUE_MIN_GROUP_SIZE_MAX, "Grupo mínimo acima do permitido.")
      .default(FATIGUE_MIN_GROUP_SIZE_DEFAULT),
  })
  .superRefine((v, ctx) => {
    if (v.periodEnd && v.periodEnd < v.periodStart)
      ctx.addIssue({
        code: "custom",
        path: ["periodEnd"],
        message: "O fim do período não pode ser antes do início.",
      });
    if (v.scope === "ges" && v.targetGesIds.length === 0)
      ctx.addIssue({
        code: "custom",
        path: ["targetGesIds"],
        message: "Selecione ao menos um GES ou escolha a empresa inteira.",
      });
  })
  .transform((v) => ({
    ...v,
    // Empresa inteira não guarda lista de GES (CHECK no banco); lista sem repetição.
    targetGesIds: v.scope === "company" ? [] : [...new Set(v.targetGesIds)],
  }));

export type FatigueProgramValues = z.infer<typeof fatigueProgramInputSchema>;

export const fatigueQuestionInputSchema = z.object({
  kind: z.enum(FATIGUE_QUESTION_KINDS, { error: "Tipo de pergunta inválido." }),
  text: z
    .string({ error: "Escreva a pergunta." })
    .trim()
    .min(1, "Escreva a pergunta.")
    .max(
      FATIGUE_QUESTION_TEXT_MAX,
      `Pergunta: máximo de ${FATIGUE_QUESTION_TEXT_MAX} caracteres.`,
    ),
  sourceNote: z.preprocess(
    emptyToNull,
    z
      .string({ error: "Fonte inválida." })
      .trim()
      .max(
        FATIGUE_SOURCE_NOTE_MAX,
        `Fonte: máximo de ${FATIGUE_SOURCE_NOTE_MAX} caracteres.`,
      )
      .nullable(),
  ),
});

/** Perguntas do rascunho (substituição completa, na ordem dada). */
export const fatigueQuestionnaireDraftSchema = z.object({
  questions: z
    .array(fatigueQuestionInputSchema, { error: "Perguntas inválidas." })
    .min(1, "Escreva ao menos uma pergunta.")
    .max(FATIGUE_QUESTIONS_MAX, `No máximo ${FATIGUE_QUESTIONS_MAX} perguntas.`),
});

export type FatigueQuestionValues = z.infer<typeof fatigueQuestionInputSchema>;
export type FatigueQuestionnaireDraftValues = z.infer<
  typeof fatigueQuestionnaireDraftSchema
>;

/** Check-in registrado pela equipe de saúde. As respostas são conferidas com as perguntas. */
export const fatigueCheckinInputSchema = z.object({
  employeeId: z
    .string({ error: "Selecione o trabalhador." })
    .regex(UUID, "Selecione o trabalhador."),
  checkinDate: isoDate("Data do check-in inválida.").refine(
    (v) => !validIso(v) || v <= todayInSaoPaulo(),
    "A data do check-in não pode ser no futuro.",
  ),
  channel: z.enum(FATIGUE_CHANNELS, { error: "Canal inválido." }).default("health_team"),
  supersedesId: z.preprocess(
    emptyToNull,
    z.string().regex(UUID, "Check-in corrigido inválido.").nullable(),
  ),
  answers: z
    .array(
      z.object({
        questionId: z
          .string({ error: "Pergunta inválida." })
          .regex(UUID, "Pergunta inválida."),
        value: z.unknown(),
      }),
      { error: "Respostas inválidas." },
    )
    .max(FATIGUE_QUESTIONS_MAX, "Respostas demais."),
});

export type FatigueCheckinValues = z.infer<typeof fatigueCheckinInputSchema>;

/** Guarda do canal: só a equipe de saúde registra enquanto o portal não existe. */
export function checkinChannelError(channel: FatigueChannel): string | null {
  return channel === "worker_portal" ? WORKER_PORTAL_UNAVAILABLE : null;
}

// ---------------------------------------------------------------------------------------------
// Versões do questionário
// ---------------------------------------------------------------------------------------------

export type FatigueVersionStatus = "draft" | "published";

export const FATIGUE_VERSION_STATUS_LABELS: Record<FatigueVersionStatus, string> = {
  draft: "Rascunho",
  published: "Publicada",
};

export const FATIGUE_VERSION_IMMUTABLE =
  "Versão publicada do questionário é imutável: crie uma nova versão.";

/** Só o rascunho muda (perguntas) ou sai; publicada é imutável. */
export function versionChangeError(status: FatigueVersionStatus): string | null {
  return status === "draft" ? null : FATIGUE_VERSION_IMMUTABLE;
}

export function publishVersionError(input: {
  status: FatigueVersionStatus;
  questionCount: number;
}): string | null {
  if (input.status !== "draft") return FATIGUE_VERSION_IMMUTABLE;
  if (input.questionCount < 1)
    return "O questionário só é publicado com ao menos uma pergunta.";
  return null;
}

/** Novo rascunho: no máximo um por programa; número = maior existente + 1. */
export function newDraftError(versions: readonly { status: FatigueVersionStatus }[]) {
  return versions.some((v) => v.status === "draft")
    ? "Já existe um rascunho do questionário: edite ou descarte o rascunho atual."
    : null;
}

export function nextVersionNumber(versions: readonly { version: number }[]): number {
  return versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;
}

/** Versão vigente para novos check-ins: a publicada de maior número. */
export function currentPublishedVersion<
  T extends { status: FatigueVersionStatus; version: number },
>(versions: readonly T[]): T | null {
  return versions
    .filter((v) => v.status === "published")
    .reduce<T | null>(
      (best, v) => (best === null || v.version > best.version ? v : best),
      null,
    );
}

// ---------------------------------------------------------------------------------------------
// Respostas do check-in
// ---------------------------------------------------------------------------------------------

export type FatigueQuestionRef = {
  id: string;
  kind: FatigueQuestionKind;
  position: number;
};

export type NormalizedAnswer = {
  questionId: string;
  valueNumber: number | null;
  valueBool: boolean | null;
  valueText: string | null;
};

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.trim().replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toBool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (value === "true" || value === "sim" || value === "yes") return true;
  if (value === "false" || value === "nao" || value === "não" || value === "no")
    return false;
  return null;
}

const isBlank = (v: unknown) =>
  v === undefined || v === null || (typeof v === "string" && v.trim() === "");

/**
 * Confere as respostas com as perguntas da versão: perguntas de escala, sim/não e horas são
 * obrigatórias; texto livre é opcional. Erros por pergunta em `answers.<posição>`.
 */
export function normalizeCheckinAnswers(
  questions: readonly FatigueQuestionRef[],
  answers: readonly { questionId: string; value: unknown }[],
):
  | { ok: true; answers: NormalizedAnswer[] }
  | { ok: false; fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  const byId = new Map(questions.map((q) => [q.id, q]));
  const given = new Map<string, unknown>();
  for (const a of answers) {
    if (!byId.has(a.questionId)) {
      fields.answers =
        "Resposta para pergunta que não é da versão vigente do questionário.";
      continue;
    }
    if (given.has(a.questionId)) {
      fields.answers = "Pergunta respondida mais de uma vez.";
      continue;
    }
    given.set(a.questionId, a.value);
  }
  const normalized: NormalizedAnswer[] = [];
  for (const q of [...questions].sort((a, b) => a.position - b.position)) {
    const key = `answers.${q.position}`;
    const raw = given.get(q.id);
    if (isBlank(raw)) {
      if (q.kind !== "free_text") fields[key] = "Responda esta pergunta.";
      continue;
    }
    const base = {
      questionId: q.id,
      valueNumber: null,
      valueBool: null,
      valueText: null,
    };
    if (q.kind === "scale_0_10") {
      const n = toNumber(raw);
      if (n === null || !Number.isInteger(n) || n < 0 || n > 10)
        fields[key] = "Escolha um número inteiro de 0 a 10.";
      else normalized.push({ ...base, valueNumber: n });
    } else if (q.kind === "hours") {
      const n = toNumber(raw);
      if (n === null || n < 0 || n > 24 || Math.round(n * 100) !== n * 100)
        fields[key] = "Informe as horas de 0 a 24 (até duas casas decimais).";
      else normalized.push({ ...base, valueNumber: n });
    } else if (q.kind === "yes_no") {
      const b = toBool(raw);
      if (b === null) fields[key] = "Responda sim ou não.";
      else normalized.push({ ...base, valueBool: b });
    } else {
      const text = typeof raw === "string" ? raw.trim() : "";
      if (!text) fields[key] = "Resposta em texto inválida.";
      else if (text.length > FATIGUE_FREE_TEXT_MAX)
        fields[key] = `Texto: máximo de ${FATIGUE_FREE_TEXT_MAX} caracteres.`;
      else normalized.push({ ...base, valueText: text });
    }
  }
  return Object.keys(fields).length
    ? { ok: false, fields }
    : { ok: true, answers: normalized };
}

/** Data do check-in dentro do período do programa (e nunca no futuro). */
export function checkinDateError(
  program: { periodStart: string; periodEnd: string | null },
  checkinDate: string,
  today: string = todayInSaoPaulo(),
): string | null {
  if (checkinDate > today) return "A data do check-in não pode ser no futuro.";
  if (
    checkinDate < program.periodStart ||
    (program.periodEnd && checkinDate > program.periodEnd)
  )
    return "A data do check-in está fora do período do programa.";
  return null;
}

// ---------------------------------------------------------------------------------------------
// Agregados (meses fechados)
// ---------------------------------------------------------------------------------------------

/**
 * Prazo de registro após o fim do mês: check-ins com data no mês registrados até o dia 5 do mês
 * seguinte (horário de São Paulo) entram; depois disso o mês fecha e congela. Mesmo valor da
 * função `fatigue_program_aggregate_cells` (migration 0105).
 */
export const FATIGUE_LATE_GRACE_DAYS = 5;
export const FATIGUE_LATE_ENTRIES_NOTE = "registros fora do prazo não entram";
export const FATIGUE_OTHER_GROUPS_LABEL = "Outros grupos (insuficiente)";

export const fatigueMonthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês inválido (use AAAA-MM).");

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** Último dia do mês `AAAA-MM`. */
export function fatigueMonthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return utcDay(new Date(Date.UTC(y, m, 0)));
}

/** Último dia em que um check-in do mês ainda entra (fim do mês + prazo). */
export function fatigueMonthDeadline(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return utcDay(new Date(Date.UTC(y, m, FATIGUE_LATE_GRACE_DAYS)));
}

/** Mês fechado: o prazo de registro já passou (hoje é depois do último dia do prazo). */
export function isFatigueMonthClosed(month: string, today: string = todayInSaoPaulo()) {
  return today > fatigueMonthDeadline(month);
}

/**
 * Meses fechados dentro do período do programa, do mais recente ao mais antigo. Mês aberto (ou
 * ainda no prazo de registro) nunca aparece: os números de um mês não mudam entre leituras.
 */
export function closedFatigueMonths(
  program: { periodStart: string; periodEnd: string | null },
  today: string = todayInSaoPaulo(),
): string[] {
  const last = program.periodEnd && program.periodEnd < today ? program.periodEnd : today;
  const months: string[] = [];
  let [y, m] = program.periodStart.slice(0, 7).split("-").map(Number);
  const end = last.slice(0, 7);
  for (;;) {
    const month = `${y}-${String(m).padStart(2, "0")}`;
    if (month > end) break;
    if (isFatigueMonthClosed(month, today)) months.push(month);
    if (m === 12) [y, m] = [y + 1, 1];
    else m += 1;
  }
  return months.reverse();
}

/**
 * NOB-110 (auditoria C-05): agregado publicado. A primeira leitura de um mês fechado pelo escritório
 * grava o instantâneo (janela, prazo, grupo mínimo, versão das regras e coorte); as leituras seguintes
 * devolvem o instantâneo. Depois disso nada muda o mês: o período do programa não altera a janela de
 * mês publicado e não entra check-in (nem correção) com data em mês publicado. O banco repete as
 * duas recusas (gatilhos da 0107).
 */
export type FatiguePublishedWindow = {
  /** Mês publicado (AAAA-MM). */
  month: string;
  windowStart: string;
  windowEnd: string;
};

export const FATIGUE_PUBLISHED_WINDOW_MESSAGE =
  "O período não pode mudar a janela de um mês com agregado já publicado (o agregado publicado não muda). Ajuste o período só a partir do primeiro mês ainda não publicado.";
export const FATIGUE_PUBLISHED_MONTH_CHECKIN_MESSAGE =
  "O mês deste check-in já tem agregado publicado: check-in ou correção com data nesse mês não é mais registrado (o agregado publicado não muda).";

/** Janela efetiva do mês com o período dado (mês ∩ período); `null` se o mês sai do período. */
export function fatigueMonthWindow(
  month: string,
  period: { periodStart: string; periodEnd: string | null },
): { windowStart: string; windowEnd: string } | null {
  const first = `${month}-01`;
  const last = fatigueMonthEnd(month);
  const windowStart = period.periodStart > first ? period.periodStart : first;
  const windowEnd = period.periodEnd && period.periodEnd < last ? period.periodEnd : last;
  return windowStart > windowEnd ? null : { windowStart, windowEnd };
}

/** O período novo altera a janela de algum mês publicado? Mensagem da recusa ou `null`. */
export function fatiguePublishedWindowChangeError(
  published: readonly FatiguePublishedWindow[],
  period: { periodStart: string; periodEnd: string | null },
): string | null {
  const changed = published.some((p) => {
    const w = fatigueMonthWindow(p.month, period);
    return !w || w.windowStart !== p.windowStart || w.windowEnd !== p.windowEnd;
  });
  return changed ? FATIGUE_PUBLISHED_WINDOW_MESSAGE : null;
}

/** Check-in (ou o check-in que a correção substitui) com data em mês publicado? */
export function fatiguePublishedMonthCheckinError(
  publishedMonths: readonly string[],
  dates: readonly (string | null | undefined)[],
): string | null {
  const months = new Set(publishedMonths);
  return dates.some((d) => d && months.has(d.slice(0, 7)))
    ? FATIGUE_PUBLISHED_MONTH_CHECKIN_MESSAGE
    : null;
}

export type FatigueGroupKind = "company" | "ges" | "no_ges" | "others";
export type FatigueCellStatus = "ok" | "homogeneous" | "insufficient" | "withheld";

export const FATIGUE_CELL_STATUS_LABELS: Record<FatigueCellStatus, string> = {
  ok: "",
  homogeneous: "respostas homogêneas — oculto",
  insufficient: "grupo insuficiente",
  withheld: "oculto para não permitir dedução de grupo suprimido",
};

/**
 * Rótulos das faixas fixas e neutras (só contagem, sem interpretação), na ordem das contagens que
 * a função do banco devolve. Escala: 0–2, 3–4, 5–6, 7–8, 9–10. Horas: limite inferior inclusivo.
 */
export const FATIGUE_BUCKET_LABELS: Record<"scale_0_10" | "hours", readonly string[]> = {
  scale_0_10: ["0–2", "3–4", "5–6", "7–8", "9–10"],
  hours: [
    "0 a menos de 4 h",
    "4 a menos de 6 h",
    "6 a menos de 8 h",
    "8 a menos de 10 h",
    "10 a menos de 12 h",
    "12 a 24 h",
  ],
};

export type FatigueCellStats =
  | {
      kind: "scale_0_10" | "hours";
      mean: number | null;
      median: number | null;
      /** null quando uma faixa só concentraria todas as respostas. */
      buckets: { label: string; count: number }[] | null;
    }
  | { kind: "yes_no"; yes: number; no: number };

/** Célula como a função do banco devolve: só números agregados, nunca valores individuais. */
export type FatigueRawCell = {
  group: FatigueGroupKind;
  gesId: string | null;
  questionId: string;
  status: FatigueCellStatus;
  workers: number | null;
  yes: number | null;
  no: number | null;
  mean: number | null;
  median: number | null;
  buckets: number[] | null;
};

export type FatigueAggregateCell = {
  group: FatigueGroupKind;
  gesId: string | null;
  label: string;
  status: FatigueCellStatus;
  /** n = trabalhadores (um valor por trabalhador no mês); só em "ok" e "homogeneous". */
  workers: number | null;
  stats: FatigueCellStats | null;
};

export type FatigueAggregateQuestion = {
  questionId: string;
  version: number;
  position: number;
  kind: Exclude<FatigueQuestionKind, "free_text">;
  text: string;
  company: FatigueAggregateCell | null;
  breakdown: FatigueAggregateCell[];
};

const isBreakdown = (c: { group: FatigueGroupKind }) =>
  c.group === "ges" || c.group === "no_ges";
const singleBucket = (buckets: readonly number[] | null) =>
  !buckets || buckets.filter((n) => n > 0).length <= 1;

/**
 * Segunda barreira (a mesma regra da função `fatigue_program_aggregate_cells`, migration 0105,
 * documentada em docs/api/api-design.md) sobre as células de UMA pergunta. Só restringe:
 * 1. grupo mínimo: célula com menos trabalhadores que `minGroupSize` → insuficiente, sem números;
 * 2. homogeneidade: sim/não com todas as respostas iguais → só o n; faixas somem quando uma faixa
 *    concentra todas as respostas (em qualquer célula do detalhamento, somem em todas);
 * 3. complementar: detalhamento (GES ou "sem GES") com alguma célula insuficiente ou homogênea →
 *    todo o detalhamento oculto; o total da empresa continua;
 * 4. GES insuficientes nunca são nomeados: viram uma linha "Outros grupos (insuficiente)", só
 *    quando são dois ou mais (com um só, a linha não aparece).
 */
export function restrictFatigueCells(
  cells: readonly FatigueRawCell[],
  minGroupSize: number,
): FatigueRawCell[] {
  const stepped = cells.map((c): FatigueRawCell => {
    if (c.status !== "ok" && c.status !== "homogeneous") return c;
    if (c.workers === null || c.workers < minGroupSize)
      return { ...c, status: "insufficient" };
    if (
      c.status === "ok" &&
      c.yes !== null &&
      c.no !== null &&
      (c.yes === 0 || c.no === 0)
    )
      return { ...c, status: "homogeneous" };
    return c;
  });
  const breakdown = stepped.filter(isBreakdown);
  const insufficient = breakdown.filter((c) => c.status === "insufficient");
  // O banco só manda a linha "others" com dois ou mais grupos insuficientes.
  const others = insufficient.length >= 2 || stepped.some((c) => c.group === "others");
  const blocked = others || breakdown.some((c) => c.status !== "ok");
  const hideBreakdownBuckets = breakdown.some((c) => singleBucket(c.buckets));
  const out: FatigueRawCell[] = [];
  for (const c of stepped) {
    if (c.group === "others" || (isBreakdown(c) && c.status === "insufficient")) continue;
    const status: FatigueCellStatus = isBreakdown(c) && blocked ? "withheld" : c.status;
    const hideBuckets = isBreakdown(c) ? hideBreakdownBuckets : singleBucket(c.buckets);
    out.push({
      ...c,
      status,
      workers: status === "ok" || status === "homogeneous" ? c.workers : null,
      buckets: status === "ok" && !hideBuckets ? c.buckets : null,
    });
  }
  const questionId = cells[0]?.questionId;
  if (others && questionId)
    out.push({
      group: "others",
      gesId: null,
      questionId,
      status: "insufficient",
      workers: null,
      yes: null,
      no: null,
      mean: null,
      median: null,
      buckets: null,
    });
  return out;
}

function statsFor(
  kind: Exclude<FatigueQuestionKind, "free_text">,
  c: FatigueRawCell,
): FatigueCellStats | null {
  if (c.status !== "ok") return null;
  if (kind === "yes_no") return { kind, yes: c.yes ?? 0, no: c.no ?? 0 };
  const labels = FATIGUE_BUCKET_LABELS[kind];
  return {
    kind,
    mean: c.mean,
    median: c.median,
    buckets:
      c.buckets && c.buckets.length === labels.length
        ? labels.map((label, i) => ({ label, count: c.buckets![i] }))
        : null,
  };
}

/**
 * Agregados de um mês fechado por pergunta (texto livre fora), a partir das células já
 * calculadas e suprimidas pelo banco; o app reaplica a supressão (`restrictFatigueCells`) e só
 * dá forma aos números. Perguntas sem nenhuma resposta no mês ficam de fora.
 */
export function buildFatigueAggregates(input: {
  questions: readonly {
    id: string;
    version: number;
    position: number;
    kind: FatigueQuestionKind;
    text: string;
  }[];
  cells: readonly FatigueRawCell[];
  minGroupSize: number;
  gesNames: ReadonlyMap<string, string>;
}): FatigueAggregateQuestion[] {
  const label = (c: FatigueRawCell) =>
    c.group === "company"
      ? "Empresa (total)"
      : c.group === "others"
        ? FATIGUE_OTHER_GROUPS_LABEL
        : c.group === "no_ges"
          ? "Sem GES"
          : (input.gesNames.get(c.gesId ?? "") ?? "GES");
  const order: Record<FatigueGroupKind, number> = {
    company: 0,
    ges: 1,
    no_ges: 2,
    others: 3,
  };
  return [...input.questions]
    .filter(
      (q): q is typeof q & { kind: Exclude<FatigueQuestionKind, "free_text"> } =>
        q.kind !== "free_text",
    )
    .sort((a, b) => b.version - a.version || a.position - b.position)
    .flatMap((q) => {
      const raw = input.cells.filter((c) => c.questionId === q.id);
      if (raw.length === 0) return [];
      const cells = restrictFatigueCells(raw, input.minGroupSize).map(
        (c): FatigueAggregateCell => ({
          group: c.group,
          gesId: c.group === "ges" ? c.gesId : null,
          label: label(c),
          status: c.status,
          workers: c.workers,
          stats: statsFor(q.kind, c),
        }),
      );
      return [
        {
          questionId: q.id,
          version: q.version,
          position: q.position,
          kind: q.kind,
          text: q.text,
          company: cells.find((c) => c.group === "company") ?? null,
          breakdown: cells
            .filter((c) => c.group !== "company")
            .sort(
              (a, b) =>
                order[a.group] - order[b.group] ||
                a.label.localeCompare(b.label, "pt-BR"),
            ),
        },
      ];
    });
}
