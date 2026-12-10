import { z } from "zod";

/**
 * Aptidões para atividades específicas (NOB-110; NR-7 7.5.19.2): a aptidão para atividades
 * específicas definidas em NR e Anexos é consignada no ASO. Catálogo FECHADO, no código:
 * - trabalho em altura: NR-35 35.4.4.1;
 * - espaço confinado: NR-33 33.5.19.2;
 * - radiação ionizante: NR-7 Anexo V 5.1.1.
 *
 * Regras:
 * - quem diz que uma atividade crítica se aplica a um grupo/função é o médico coordenador, no plano
 *   aprovado do PCMSO (NR-7 7.5.3). O sistema não infere nada de nome de risco ou do PGR;
 * - a aptidão (apto/inapto) para a atividade é avaliação clínica do médico examinador do exame,
 *   registrada pela conta dele. O sistema nunca a infere e nunca deriva dela a aptidão geral;
 * - a NR-35 e a NR-33 não listam exames complementares obrigatórios: nada aqui exige ECG, EEG ou
 *   glicemia.
 */
export const SPECIFIC_ACTIVITIES = [
  {
    code: "height_work",
    label: "Trabalho em altura",
    /** Usado em "Aptidão para … não registrada". */
    aptitudeOf: "trabalho em altura",
    reference: "NR-35 35.4.4.1",
  },
  {
    code: "confined_space",
    label: "Espaço confinado",
    aptitudeOf: "espaço confinado",
    reference: "NR-33 33.5.19.2",
  },
  {
    code: "ionizing_radiation",
    label: "Radiação ionizante",
    aptitudeOf: "trabalho com radiação ionizante",
    reference: "NR-7 Anexo V 5.1.1",
  },
] as const;

export type SpecificActivity = (typeof SPECIFIC_ACTIVITIES)[number];
export type SpecificActivityCode = SpecificActivity["code"];

export const SPECIFIC_ACTIVITY_CODES = SPECIFIC_ACTIVITIES.map((a) => a.code) as [
  SpecificActivityCode,
  ...SpecificActivityCode[],
];

export const SPECIFIC_ACTIVITY_REFERENCE = "NR-7 7.5.19.2";
export const CRITICAL_ACTIVITY_REFERENCE = "NR-7 7.5.3";

export function getSpecificActivity(code: string): SpecificActivity | null {
  return SPECIFIC_ACTIVITIES.find((a) => a.code === code) ?? null;
}

export const isSpecificActivityCode = (code: string): code is SpecificActivityCode =>
  getSpecificActivity(code) !== null;

/** Ordem do catálogo (estável no ASO e nas listas). */
const catalogOrder = (code: string) =>
  SPECIFIC_ACTIVITY_CODES.indexOf(code as SpecificActivityCode);

export const SPECIFIC_APTITUDE_RESULTS = ["fit", "unfit"] as const;
export type SpecificAptitudeResult = (typeof SPECIFIC_APTITUDE_RESULTS)[number];
export const SPECIFIC_APTITUDE_RESULT_LABELS: Record<SpecificAptitudeResult, string> = {
  fit: "apto",
  unfit: "inapto",
};

/** Mensagem do bloqueio (422) quando o plano exige a atividade e não há aptidão registrada. */
export function missingSpecificAptitudeMessage(activity: SpecificActivity): string {
  return `Aptidão para ${activity.aptitudeOf} não registrada (${activity.reference}).`;
}

export const SPECIFIC_APTITUDE_FORBIDDEN_MESSAGE =
  "Somente o médico examinador deste exame, pela conta vinculada e com identidade verificada, registra as aptidões para atividades específicas. Owner, equipe e outros médicos não registram.";

export const SPECIFIC_APTITUDE_NOTES_HINT =
  "Observação opcional, sem diagnóstico (CID, doença ou resultado de exame não entram aqui).";

// ── Entradas ────────────────────────────────────────────────────────────────

const activityCodeSchema = z.enum(SPECIFIC_ACTIVITY_CODES, {
  error: "Atividade específica inválida.",
});

/**
 * Conjunto completo das aptidões específicas do exame (PUT): o que não vier é retirado. Lista
 * vazia retira tudo. Uma linha por atividade.
 */
export const specificAptitudesInputSchema = z
  .object({
    aptitudes: z
      .array(
        z
          .object({
            activityCode: activityCodeSchema,
            result: z.enum(SPECIFIC_APTITUDE_RESULTS, {
              error: "Informe apto ou inapto para a atividade.",
            }),
            notes: z
              .string()
              .trim()
              .max(500, "Máximo de 500 caracteres.")
              .optional()
              .transform((v) => (v ? v : null)),
          })
          .strict(),
      )
      .max(SPECIFIC_ACTIVITIES.length),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.aptitudes.forEach((a, index) => {
      if (seen.has(a.activityCode))
        ctx.addIssue({
          code: "custom",
          path: ["aptitudes", index, "activityCode"],
          message: "Cada atividade aparece uma vez só.",
        });
      seen.add(a.activityCode);
    });
  });
export type SpecificAptitudesValues = z.output<typeof specificAptitudesInputSchema>;

/** Atividade crítica do plano (coordenador): grupo de exposição e, opcionalmente, a função. */
export const criticalActivityInputSchema = z
  .object({
    exposureGroup: z
      .string()
      .trim()
      .min(1, "Informe o grupo de exposição.")
      .max(500, "Máximo de 500 caracteres."),
    jobRole: z.string().trim().max(500, "Máximo de 500 caracteres.").default(""),
    activityCode: activityCodeSchema,
  })
  .strict();
export type CriticalActivityValues = z.output<typeof criticalActivityInputSchema>;

export const CRITICAL_ACTIVITY_DUPLICATE_MESSAGE =
  "Esta atividade crítica já está no plano para este grupo e esta função.";

// ── Regras ──────────────────────────────────────────────────────────────────

const norm = (value: string | null | undefined) =>
  (value ?? "").trim().toLocaleLowerCase("pt-BR");

/**
 * Atividades críticas do plano aprovado que se aplicam ao trabalhador: mesmo casamento dos exames
 * do plano (grupo de exposição pelo nome do GES; linha sem função vale para o grupo todo). `null`
 * sem plano aprovado; vazio quando o plano não declara nenhuma (inclusive plano anterior à 0104 —
 * nada é preenchido automaticamente).
 */
export function criticalActivitiesForEmployee(
  planActivities:
    | readonly {
        exposureGroup: string | null;
        jobRole: string | null;
        activityCode: string;
      }[]
    | null,
  employee: { gesName: string | null; jobRole: string | null },
): SpecificActivityCode[] | null {
  if (planActivities === null) return null;
  const codes = new Set<SpecificActivityCode>();
  for (const a of planActivities)
    if (
      isSpecificActivityCode(a.activityCode) &&
      norm(employee.gesName) !== "" &&
      norm(a.exposureGroup) === norm(employee.gesName) &&
      (!norm(a.jobRole) || norm(a.jobRole) === norm(employee.jobRole))
    )
      codes.add(a.activityCode);
  return [...codes].sort((a, b) => catalogOrder(a) - catalogOrder(b));
}

/** Atividades exigidas pelo plano sem aptidão registrada (ordem do catálogo). */
export function missingSpecificAptitudes(
  required: readonly string[] | null | undefined,
  recorded: readonly { activityCode: string }[] | null | undefined,
): SpecificActivity[] {
  const have = new Set((recorded ?? []).map((r) => r.activityCode));
  return SPECIFIC_ACTIVITIES.filter(
    (a) => (required ?? []).includes(a.code) && !have.has(a.code),
  );
}

/**
 * Linhas da seção "Aptidões específicas" do ASO: cada atividade registrada (exigida pelo plano ou
 * registrada voluntariamente pelo examinador), com apto/inapto e a referência normativa. Nunca as
 * observações. Ordem do catálogo; código desconhecido fica fora.
 */
export function asoSpecificAptitudeLines(
  recorded: readonly { activityCode: string; result: SpecificAptitudeResult }[],
) {
  return recorded
    .map((r) => ({ r, activity: getSpecificActivity(r.activityCode) }))
    .filter(
      (x): x is { r: (typeof recorded)[number]; activity: SpecificActivity } =>
        x.activity !== null,
    )
    .sort((a, b) => catalogOrder(a.activity.code) - catalogOrder(b.activity.code))
    .map(({ r, activity }) => ({
      activityCode: activity.code,
      label: activity.label,
      result: r.result,
      resultLabel: SPECIFIC_APTITUDE_RESULT_LABELS[r.result],
      reference: activity.reference,
    }));
}

/** "Trabalho em altura: apto (NR-35 35.4.4.1)". */
export function specificAptitudeLineText(line: {
  label?: string;
  resultLabel?: string;
  reference?: string;
}): string {
  return `${line.label ?? ""}: ${line.resultLabel ?? ""}${line.reference ? ` (${line.reference})` : ""}`;
}

/**
 * Indício NÃO bloqueante para o plano: risco do PGR cujo texto menciona altura ou espaço confinado
 * no grupo. Só orienta o coordenador ("verifique se há atividade crítica"); nunca cria nem exige
 * atividade crítica.
 */
export const CRITICAL_ACTIVITY_HINT_PATTERN = /altura|confinad/i;
export const CRITICAL_ACTIVITY_HINT_MESSAGE =
  "Há risco do PGR que menciona altura ou espaço confinado neste grupo: verifique se há atividade crítica.";
