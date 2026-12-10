import { z } from "zod";

import {
  EXAM_APTITUDE_LABELS,
  EXAM_TYPE_LABELS,
  EXAM_TYPES,
  type ExamAptitude,
  type ExamType,
} from "@/shared/domains/pgr/health-exams";
import {
  compareProfessionalRegistration,
  registeredNotCanonicalMessage,
} from "@/shared/domains/pgr/medicos";

/**
 * Conferência de 6 campos do ASO de clínica externa (NOB-163, questionário P4).
 *
 * Decisão médica: o registro definitivo do ASO externo é BLOQUEADO quando qualquer um dos 6 campos
 * impressos no documento diverge do exame (trabalhador, CPF, CNPJ da empresa, tipo, data e
 * examinador). Essas divergências são de cadastro: corrige-se o exame ou confere-se o documento, e
 * ninguém as "libera". A conclusão do documento × a aptidão registrada no exame é pendência CLÍNICA:
 * o registro é aceito, mas o ASO não é efetivo até a liberação clínica pelo coordenador do PCMSO em
 * vigor. A liberação nunca torna o coordenador autor da conclusão do examinador.
 */

export const EXTERNAL_ASO_FIELDS = [
  "workerName",
  "workerCpf",
  "companyCnpj",
  "examType",
  "examDate",
  "examiner",
  "conclusion",
  "complementary",
] as const;
export type ExternalAsoField = (typeof EXTERNAL_ASO_FIELDS)[number];

export const EXTERNAL_ASO_FIELD_LABELS: Record<ExternalAsoField, string> = {
  workerName: "Nome do trabalhador",
  workerCpf: "CPF do trabalhador",
  companyCnpj: "CNPJ da empresa",
  examType: "Tipo de exame",
  examDate: "Data do exame",
  examiner: "Médico examinador (CRM/UF)",
  conclusion: "Conclusão",
  complementary: "Exame complementar previsto",
};

/** `registration`: precisa ser corrigida (bloqueia o registro). `clinical`: liberável pelo coordenador. */
export type ExternalAsoDivergenceKind = "registration" | "clinical";

export type ExternalAsoDivergence = {
  field: ExternalAsoField;
  kind: ExternalAsoDivergenceKind;
  /** Como está no exame (CPF mascarado). */
  expected: string;
  /** Como consta no documento (CPF mascarado). */
  found: string;
  /** Explicação adicional, quando há (ex.: cadastro do CRM não comparável). */
  note?: string;
};

/** Dados como impressos no documento externo, digitados pela equipe. */
export type ExternalAsoDocFacts = {
  workerName: string;
  workerCpf: string;
  companyCnpj: string;
  examType: ExamType;
  examDate: string;
  signerName: string;
  signerRegistration: string;
  signerUf: string;
  conclusion: "fit" | "unfit";
};

/** Dados cadastrados do exame que o documento precisa reproduzir. */
export type ExternalAsoExamFacts = {
  workerName: string;
  workerCpf: string;
  companyCnpj: string | null;
  examType: ExamType;
  performedAt: string;
  aptitude: ExamAptitude;
  examiner: { name: string; crm: string; uf: string | null } | null;
  /**
   * Complementares previstos no plano aprovado que este exame ainda não atende (não registrados
   * ou com resultado pendente), já descontados aproveitamento e dispensa vigente — mesma conta da
   * NOB-110 (`plannedComplementaryStatus`). Pendência CLÍNICA no fluxo B: a clínica externa pode
   * ter feito o exame, e o coordenador revisa e libera. Ausente = não apurado.
   */
  pendingComplementary?: {
    procedureCode: string;
    label: string;
    state: "missing" | "result_pending";
  }[];
};

/** Dados do exame para comparar lado a lado com o documento (CPF mascarado). */
export type ExternalConferenceExamView = {
  workerName: string;
  workerCpfMasked: string;
  companyCnpj: string | null;
  examType: ExamType;
  examTypeLabel: string;
  examDate: string;
  aptitude: ExamAptitude;
  aptitudeLabel: string;
  examiner: { name: string; crm: string; uf: string | null } | null;
};

const onlyDigits = (value: string | null | undefined) =>
  typeof value === "string" ? value.replace(/\D/g, "") : "";

/** Nome comparável: sem espaços sobrando, sem acentos, sem diferenciar maiúsculas. */
export function normalizePersonName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("pt-BR");
}

/** CPF mascarado: só os 2 últimos dígitos aparecem (mensagens, lista, conferência). */
export function maskCpf(value: string | null | undefined): string {
  const digits = onlyDigits(value);
  if (digits.length < 2) return "***.***.***-**";
  return `***.***.***-${digits.slice(-2)}`;
}

/** CNPJ no formato 00.000.000/0000-00 (ou os dígitos, quando não tem 14). */
export function formatCnpj(value: string | null | undefined): string {
  const d = onlyDigits(value);
  if (d.length !== 14) return d;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

const examinerLabel = (name: string, registration: string, uf: string | null) =>
  `${name.trim()} · CRM ${registration.trim()}/${(uf ?? "").trim().toUpperCase() || "sem UF"}`;

const CONCLUSION_LABELS = { fit: "Apto", unfit: "Inapto" } as const;

/**
 * Compara os 6 campos do documento com o exame e a conclusão com a aptidão registrada. Pura: não
 * lê banco. CPF sai sempre mascarado. Ordem estável (a dos campos).
 */
export function externalAsoDivergences(
  doc: ExternalAsoDocFacts,
  exam: ExternalAsoExamFacts,
): ExternalAsoDivergence[] {
  const out: ExternalAsoDivergence[] = [];
  const registration = (
    field: ExternalAsoField,
    expected: string,
    found: string,
    note?: string,
  ) =>
    out.push({ field, kind: "registration", expected, found, ...(note ? { note } : {}) });

  if (normalizePersonName(doc.workerName) !== normalizePersonName(exam.workerName))
    registration("workerName", exam.workerName.trim(), doc.workerName.trim());

  const examCpf = onlyDigits(exam.workerCpf);
  if (onlyDigits(doc.workerCpf) !== examCpf || examCpf === "")
    registration("workerCpf", maskCpf(exam.workerCpf), maskCpf(doc.workerCpf));

  const examCnpj = onlyDigits(exam.companyCnpj);
  if (examCnpj === "")
    registration(
      "companyCnpj",
      "empresa do exame sem CNPJ cadastrado",
      formatCnpj(doc.companyCnpj),
      "Cadastre o CNPJ da empresa antes de registrar o ASO externo.",
    );
  else if (onlyDigits(doc.companyCnpj) !== examCnpj)
    registration("companyCnpj", formatCnpj(examCnpj), formatCnpj(doc.companyCnpj));

  if (doc.examType !== exam.examType)
    registration(
      "examType",
      EXAM_TYPE_LABELS[exam.examType] ?? exam.examType,
      EXAM_TYPE_LABELS[doc.examType] ?? doc.examType,
    );

  if (doc.examDate !== exam.performedAt)
    registration("examDate", exam.performedAt, doc.examDate);

  const found = examinerLabel(doc.signerName, doc.signerRegistration, doc.signerUf);
  if (!exam.examiner)
    registration("examiner", "examinador não registrado no exame", found);
  else {
    const match = compareProfessionalRegistration(exam.examiner, {
      registration: doc.signerRegistration,
      uf: doc.signerUf,
    });
    if (match !== "match")
      registration(
        "examiner",
        examinerLabel(exam.examiner.name, exam.examiner.crm, exam.examiner.uf),
        found,
        match === "registered_not_canonical"
          ? registeredNotCanonicalMessage("do médico examinador", exam.examiner.crm)
          : undefined,
      );
  }

  if (exam.aptitude === "fit_with_restrictions" || exam.aptitude !== doc.conclusion)
    out.push({
      field: "conclusion",
      kind: "clinical",
      expected: `${EXAM_APTITUDE_LABELS[exam.aptitude] ?? exam.aptitude} (registro do exame)`,
      found: CONCLUSION_LABELS[doc.conclusion],
    });
  for (const p of exam.pendingComplementary ?? [])
    out.push({
      field: "complementary",
      kind: "clinical",
      expected: `${p.procedureCode} ${p.label}: previsto no plano aprovado`,
      found:
        p.state === "missing"
          ? "não registrado neste exame"
          : "registrado com resultado pendente",
    });
  return out;
}

/** Aviso que não bloqueia nem vira pendência (só informa a equipe na conferência). */
export type ExternalAsoWarning = {
  field: "examinerName";
  expected: string;
  found: string;
  message: string;
};

/**
 * Avisos da conferência: hoje só o nome do examinador diferente do cadastro (sem acentos,
 * maiúsculas e espaços extras) quando CRM/UF conferem. CRM/UF é que identificam o médico; o nome
 * impresso pode vir abreviado. Não bloqueia e não é gravado.
 */
export function externalAsoWarnings(
  doc: ExternalAsoDocFacts,
  exam: ExternalAsoExamFacts,
): ExternalAsoWarning[] {
  if (!exam.examiner) return [];
  const match = compareProfessionalRegistration(exam.examiner, {
    registration: doc.signerRegistration,
    uf: doc.signerUf,
  });
  if (match !== "match") return [];
  if (normalizePersonName(doc.signerName) === normalizePersonName(exam.examiner.name))
    return [];
  return [
    {
      field: "examinerName",
      expected: exam.examiner.name.trim(),
      found: doc.signerName.trim(),
      message: `O nome do médico no documento ("${doc.signerName.trim()}") difere do cadastro do examinador do exame ("${exam.examiner.name.trim()}"), mas o CRM/UF confere. Confira se é o mesmo médico (não bloqueia o registro).`,
    },
  ];
}

/**
 * Modalidade do exame clínico no fluxo B (NOB-163, CFM Res. 2.323/2022 art. 6º I): remoto é
 * recusado e não é liberável; sem modalidade (exame legado), a equipe informa antes. `null` = ok.
 */
export function externalAsoModalityProblem(
  modality: "in_person" | "remote" | null,
): string | null {
  if (modality === "remote")
    return "O exame clínico deste exame está registrado como remoto (telemedicina). ASO de exame clínico só por telemedicina não é aceito (CFM Res. 2.323/2022 art. 6º I): o registro do ASO externo é recusado e não pode ser liberado. Se o exame clínico foi presencial, corrija a modalidade do exame.";
  if (modality === null)
    return "O exame não informa se o exame clínico foi presencial ou remoto (exame registrado antes desse controle). Informe a modalidade em Exames > Editar exame antes de registrar o ASO externo.";
  return null;
}

export const registrationDivergences = (list: readonly ExternalAsoDivergence[]) =>
  list.filter((d) => d.kind === "registration");
export const clinicalDivergences = (list: readonly ExternalAsoDivergence[]) =>
  list.filter((d) => d.kind === "clinical");

/** Uma linha por divergência: campo, como está no exame e como consta no documento. */
export function describeDivergence(d: ExternalAsoDivergence): string {
  const base = `${EXTERNAL_ASO_FIELD_LABELS[d.field]}: no exame "${d.expected}"; no documento "${d.found}".`;
  return d.note ? `${base} ${d.note}` : base;
}

/** Mensagem da recusa do registro (VALIDATION): lista cada campo divergente. */
export function externalAsoRefusalMessage(
  list: readonly ExternalAsoDivergence[],
): string {
  const regs = registrationDivergences(list);
  return `O ASO da clínica externa não confere com o exame e não pode ser registrado (${regs.length} campo${
    regs.length > 1 ? "s" : ""
  } divergente${regs.length > 1 ? "s" : ""}). Corrija o cadastro do exame ou confira o documento: ${regs
    .map(describeDivergence)
    .join(" ")}`;
}

// ── Situação do ASO externo ─────────────────────────────────────────────────

/**
 * - `not_applicable`: fluxo A (examinador, a partir da prévia);
 * - `legacy`: fluxo B registrado antes da conferência de 6 campos (sem os dados do documento);
 * - `conferred`: os 6 campos conferem e não há pendência clínica;
 * - `pending_clinical_release`: pendência clínica sem liberação vigente — o ASO não é efetivo;
 * - `clinically_released`: pendência clínica liberada pelo coordenador (liberação não revogada).
 */
export type ExternalConferenceStatus =
  | "not_applicable"
  | "legacy"
  | "conferred"
  | "pending_clinical_release"
  | "clinically_released";

export function externalConferenceStatus(
  row: {
    origin: "examiner" | "external_clinic";
    docWorkerName: string | null;
    clinicalReleaseRequired: boolean;
  },
  hasActiveRelease: boolean,
): ExternalConferenceStatus {
  if (row.origin !== "external_clinic") return "not_applicable";
  if (row.docWorkerName === null) return "legacy";
  if (!row.clinicalReleaseRequired) return "conferred";
  return hasActiveRelease ? "clinically_released" : "pending_clinical_release";
}

/** ASO efetivo: vale como ASO oficial (pode ser disponibilizado ao trabalhador). */
export const externalConferenceEffective = (status: ExternalConferenceStatus) =>
  status !== "pending_clinical_release";

/** Liberação vigente: a última `released` que nenhuma `revoked` aponta. */
export function activeExternalRelease<
  T extends { id: string; action: "released" | "revoked"; revokesId: string | null },
>(rows: readonly T[]): T | null {
  const revoked = new Set(rows.map((r) => r.revokesId).filter(Boolean));
  const active = rows.filter((r) => r.action === "released" && !revoked.has(r.id));
  return active.at(-1) ?? null;
}

export const EXTERNAL_ASO_LEGACY_MESSAGE =
  "ASO de clínica externa registrado antes da conferência de 6 campos (trabalhador, CPF, CNPJ, tipo, data e examinador): confira o documento com o exame.";

export const EXTERNAL_ASO_PENDING_MESSAGE =
  "Pendência clínica: o ASO da clínica externa não é efetivo até a liberação clínica pelo coordenador do PCMSO em vigor. Enquanto isso, não pode ser disponibilizado ao trabalhador.";

export const EXTERNAL_ASO_NOT_EFFECTIVE_DELIVERY_MESSAGE =
  "O ASO assinado vigente tem pendência clínica sem liberação pelo coordenador do PCMSO: ele não é efetivo e não pode ser disponibilizado ao trabalhador nem ter pedido de via física registrado.";

export const EXTERNAL_RELEASE_FORBIDDEN_MESSAGE =
  "Só o médico coordenador do PCMSO com designação em vigor hoje na empresa do exame, pela conta vinculada e com identidade verificada, libera a pendência clínica do ASO externo. Papel no escritório, psicólogo ou outro médico (inclusive o examinador) não liberam.";

export const EXTERNAL_RELEASE_SELF_MESSAGE =
  "O coordenador do PCMSO não libera a pendência clínica de um ASO em que ele mesmo é o médico examinador (no exame ou como signatário do documento): ninguém revisa a própria conclusão.";

/** Texto da liberação: deixa explícito que a conclusão continua sendo do examinador. */
export function externalReleaseWording(signer: {
  signerName: string;
  signerRegistration: string;
  signerUf: string;
}): string {
  return `Liberação clínica pelo coordenador do PCMSO — a conclusão continua sendo do médico examinador ${signer.signerName}, CRM ${signer.signerRegistration}/${signer.signerUf}.`;
}

// ── Entradas ────────────────────────────────────────────────────────────────

export const externalReleaseInputSchema = z.object({
  justification: z
    .string({ error: "Informe a justificativa." })
    .trim()
    .min(15, "Justifique em pelo menos 15 caracteres.")
    .max(1000, "Máximo de 1.000 caracteres."),
});

/** Campos "como impressos no documento" (opcionais no tipo; exigidos no fluxo B pelo schema do ASO). */
export const externalDocFieldsSchema = z.object({
  docWorkerName: z
    .string()
    .trim()
    .max(200, "Máximo de 200 caracteres.")
    .optional()
    .transform((v) => (v ? v : null)),
  docWorkerCpf: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.replace(/\D/g, "") : null))
    .refine((v) => v === null || v.length === 11, "CPF do documento: 11 dígitos."),
  docCompanyCnpj: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.replace(/\D/g, "") : null))
    .refine((v) => v === null || v.length === 14, "CNPJ do documento: 14 dígitos."),
  docExamType: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .pipe(
      z.enum(EXAM_TYPES, { error: "Tipo de exame do documento inválido." }).nullable(),
    ),
  docExamDate: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .pipe(z.iso.date("Data do exame no documento inválida.").nullable()),
});

export const EXTERNAL_DOC_FIELD_KEYS = [
  "docWorkerName",
  "docWorkerCpf",
  "docCompanyCnpj",
  "docExamType",
  "docExamDate",
] as const;

export const EXTERNAL_DOC_FIELD_LABELS: Record<
  (typeof EXTERNAL_DOC_FIELD_KEYS)[number],
  string
> = {
  docWorkerName: "Nome do trabalhador no documento",
  docWorkerCpf: "CPF do trabalhador no documento",
  docCompanyCnpj: "CNPJ da empresa no documento",
  docExamType: "Tipo de exame no documento",
  docExamDate: "Data do exame no documento",
};

/** Conferência prévia (sem gravar): os 6 campos + signatário + conclusão. */
export const externalConferenceInputSchema = externalDocFieldsSchema
  .extend({
    signerName: z.string().trim().max(200).optional().default(""),
    signerRegistration: z.string().trim().max(20).optional().default(""),
    signerUf: z.string().trim().toUpperCase().max(2).optional().default(""),
    conclusion: z.enum(["fit", "unfit"], {
      error: "Informe a conclusão do documento: apto ou inapto.",
    }),
  })
  .superRefine((v, ctx) => {
    for (const key of EXTERNAL_DOC_FIELD_KEYS)
      if (v[key] === null)
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `Informe: ${EXTERNAL_DOC_FIELD_LABELS[key]}.`,
        });
  });

/**
 * ASO externo conferido ainda corresponde ao exame? Refaz a conferência com os dados de hoje:
 * divergência de cadastro nova, ou pendência clínica diferente da apurada no registro, marca o
 * documento como desatualizado (MED-11). Só avisa; a correção é a substituição.
 */
export function externalAsoOutdated(
  doc: ExternalAsoDocFacts,
  snapshot: readonly ExternalAsoDivergence[],
  examNow: ExternalAsoExamFacts,
): boolean {
  const now = externalAsoDivergences(doc, examNow);
  if (registrationDivergences(now).length) return true;
  // Só a conclusão × aptidão: complementar pendente resolvido depois (resultado registrado) não
  // muda o que o documento assinado diz, então não o desatualiza.
  const key = (list: readonly ExternalAsoDivergence[]) =>
    JSON.stringify(
      clinicalDivergences(list)
        .filter((d) => d.field === "conclusion")
        .map((d) => [d.field, d.expected, d.found]),
    );
  return key(now) !== key(snapshot);
}
