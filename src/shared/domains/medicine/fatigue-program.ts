/**
 * Programa de fadiga — check-in de sono e jornada (NOB-142, MED-23). Regras puras: validação das
 * entradas, imutabilidade da versão publicada do questionário, validação das respostas, cálculo dos
 * agregados e supressão de grupos pequenos.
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
// Agregados
// ---------------------------------------------------------------------------------------------

export type FatigueGroupKind = "company" | "ges" | "no_ges";
export type FatigueCellStatus = "ok" | "insufficient" | "withheld";

export const FATIGUE_CELL_STATUS_LABELS: Record<FatigueCellStatus, string> = {
  ok: "",
  insufficient: "grupo insuficiente",
  withheld: "oculto para não permitir dedução de grupo insuficiente",
};

/**
 * Regra de supressão (documentada em docs/api/api-design.md e repetida no banco pela função
 * `fatigue_program_aggregate_cells`, migration 0105):
 * 1. primária: célula (grupo x pergunta) com menos trabalhadores distintos que `minGroupSize` é
 *    "grupo insuficiente", sem números;
 * 2. complementar: se qualquer célula do detalhamento (GES ou "sem GES") de uma pergunta é
 *    insuficiente, todas as células de detalhamento dessa pergunta ficam ocultas — o total da
 *    empresa menos os GES visíveis revelaria o grupo suprimido. O total da empresa continua (ou é
 *    insuficiente pela regra 1);
 * 3. texto livre nunca é agregado.
 */
export function classifyFatigueCells<
  T extends { group: FatigueGroupKind; questionId: string; workers: number | null },
>(cells: readonly T[], minGroupSize: number): (T & { status: FatigueCellStatus })[] {
  const sufficient = (c: T) => c.workers !== null && c.workers >= minGroupSize;
  const blocked = new Set(
    cells.filter((c) => c.group !== "company" && !sufficient(c)).map((c) => c.questionId),
  );
  return cells.map((c) => ({
    ...c,
    status: !sufficient(c)
      ? "insufficient"
      : c.group !== "company" && blocked.has(c.questionId)
        ? "withheld"
        : "ok",
  }));
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return round2(values.reduce((sum, v) => sum + v, 0) / values.length);
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return round2(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Faixas fixas e neutras (só contagem, sem interpretação): `min` inclusivo, `below` exclusivo
 * (a última fecha o intervalo do campo).
 */
export const FATIGUE_BUCKETS: Record<
  "scale_0_10" | "hours",
  { label: string; min: number; below: number }[]
> = {
  scale_0_10: [
    { label: "0–2", min: 0, below: 3 },
    { label: "3–4", min: 3, below: 5 },
    { label: "5–6", min: 5, below: 7 },
    { label: "7–8", min: 7, below: 9 },
    { label: "9–10", min: 9, below: Infinity },
  ],
  hours: [
    { label: "0 a menos de 4 h", min: 0, below: 4 },
    { label: "4 a menos de 6 h", min: 4, below: 6 },
    { label: "6 a menos de 8 h", min: 6, below: 8 },
    { label: "8 a menos de 10 h", min: 8, below: 10 },
    { label: "10 a menos de 12 h", min: 10, below: 12 },
    { label: "12 a 24 h", min: 12, below: Infinity },
  ],
};

export function bucketCounts(
  kind: "scale_0_10" | "hours",
  values: readonly number[],
): { label: string; count: number }[] {
  return FATIGUE_BUCKETS[kind].map((b) => ({
    label: b.label,
    count: values.filter((v) => v >= b.min && v < b.below).length,
  }));
}

export type FatigueCellStats =
  | {
      kind: "scale_0_10" | "hours";
      mean: number | null;
      median: number | null;
      buckets: { label: string; count: number }[];
    }
  | { kind: "yes_no"; yes: number; no: number };

export function cellStats(
  kind: Exclude<FatigueQuestionKind, "free_text">,
  values: readonly number[],
): FatigueCellStats {
  if (kind === "yes_no") {
    const yes = values.filter((v) => v === 1).length;
    return { kind, yes, no: values.length - yes };
  }
  return {
    kind,
    mean: mean(values),
    median: median(values),
    buckets: bucketCounts(kind, values),
  };
}

export type FatigueRawCell = {
  group: FatigueGroupKind;
  gesId: string | null;
  questionId: string;
  /** Situação dada pelo banco (a mais restritiva vale). */
  status: FatigueCellStatus;
  workers: number | null;
  answers: number | null;
  values: number[] | null;
};

export type FatigueAggregateCell = {
  group: FatigueGroupKind;
  gesId: string | null;
  label: string;
  status: FatigueCellStatus;
  workers: number | null;
  n: number | null;
  stats: FatigueCellStats | null;
};

export type FatigueAggregateQuestion = {
  questionId: string;
  position: number;
  kind: Exclude<FatigueQuestionKind, "free_text">;
  text: string;
  company: FatigueAggregateCell | null;
  breakdown: FatigueAggregateCell[];
};

/**
 * Agregados por pergunta (texto livre fora) a partir das células do banco: reaplica a supressão
 * (a mais restritiva entre banco e app vale) e só calcula números das células "ok". Os valores
 * brutos não saem daqui.
 */
export function buildFatigueAggregates(input: {
  questions: readonly {
    id: string;
    position: number;
    kind: FatigueQuestionKind;
    text: string;
  }[];
  cells: readonly FatigueRawCell[];
  minGroupSize: number;
  gesNames: ReadonlyMap<string, string>;
}): FatigueAggregateQuestion[] {
  const app = classifyFatigueCells(input.cells, input.minGroupSize);
  const label = (c: FatigueRawCell) =>
    c.group === "company"
      ? "Empresa (total)"
      : c.group === "no_ges"
        ? "Sem GES"
        : (input.gesNames.get(c.gesId ?? "") ?? "GES");
  return [...input.questions]
    .filter(
      (q): q is typeof q & { kind: Exclude<FatigueQuestionKind, "free_text"> } =>
        q.kind !== "free_text",
    )
    .sort((a, b) => a.position - b.position)
    .map((q) => {
      const cells = app
        .filter((c) => c.questionId === q.id)
        .map((c): FatigueAggregateCell => {
          // O banco já suprimiu (vale a situação dele); célula "ok" no banco ainda passa pela
          // regra do app, que só pode restringir mais.
          const dbStatus = input.cells[app.indexOf(c)].status;
          const status = dbStatus !== "ok" ? dbStatus : c.status;
          const ok = status === "ok" && c.values !== null;
          return {
            group: c.group,
            gesId: c.gesId,
            label: label(c),
            status: ok ? "ok" : status === "ok" ? "insufficient" : status,
            workers: ok ? c.workers : null,
            n: ok ? (c.answers ?? c.values!.length) : null,
            stats: ok ? cellStats(q.kind, c.values!) : null,
          };
        });
      return {
        questionId: q.id,
        position: q.position,
        kind: q.kind,
        text: q.text,
        company: cells.find((c) => c.group === "company") ?? null,
        breakdown: cells
          .filter((c) => c.group !== "company")
          .sort((a, b) =>
            a.group === b.group
              ? a.label.localeCompare(b.label, "pt-BR")
              : a.group === "ges"
                ? -1
                : 1,
          ),
      };
    });
}
