import { z } from "zod";

import { normalizeCnpj } from "@/shared/domains/pgr/cnpj";

import {
  COMPANY_REGISTRATION_TYPE_LABELS,
  type CompanyRegistrationType,
} from "@/shared/domains/pgr/company-registration";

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

import {
  CRITICAL_ACTIVITY_WITHOUT_GES_MESSAGE,
  getSpecificActivity,
  SPECIFIC_ACTIVITIES,
  SPECIFIC_ACTIVITY_CODES,
  SPECIFIC_APTITUDE_RESULT_LABELS,
  SPECIFIC_APTITUDE_RESULTS,
  type SpecificActivityCode,
  type SpecificAptitudeResult,
} from "./specific-aptitudes";

/**
 * Conferência de 6 campos do ASO de clínica externa (NOB-163, questionário P4).
 *
 * Decisão médica: o registro definitivo do ASO externo é BLOQUEADO quando qualquer um dos 6 campos
 * diverge do exame: trabalhador (nome e CPF), empresa (CNPJ), tipo, data, CONCLUSÃO e examinador.
 * Também bloqueia (questionário 2026, P3) complementar previsto no plano aprovado não realizado ou
 * com resultado pendente: o ASO fica pendente até o exame ser realizado. Essas divergências são de
 * cadastro: corrige-se o exame ou confere-se o documento, e ninguém as "libera".
 *
 * A ÚNICA pendência clínica liberável é complementar com resultado ALTERADO: o coordenador do
 * PCMSO em vigor analisa e libera, sem se tornar autor da conclusão do examinador. Quando o
 * signatário do documento É o coordenador em vigor, ele próprio já avaliou os resultados: o ASO é
 * registrado como efetivo, com a nota "resultado alterado avaliado pelo próprio examinador
 * (coordenador)", sem linha de liberação (não é autoliberação).
 *
 * Aptidões específicas (NR-7 7.5.19.2): quando o plano aprovado declara atividade crítica para o
 * GES/função do trabalhador (NR-7 7.5.3), o documento externo precisa consigná-la — a equipe informa
 * a aptidão como impressa no documento; ausente → bloqueio de registro (422). Aptidão registrada no
 * sistema pelo examinador diferente da impressa também diverge.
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
  "specificAptitude",
  "alteredResult",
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
  specificAptitude: "Aptidão para atividade específica",
  alteredResult: "Complementar a revisar pelo coordenador do PCMSO",
};

/**
 * `registration`: precisa ser corrigida (bloqueia o registro, 422). `clinical`: resultado alterado,
 * liberável pelo coordenador do PCMSO em vigor.
 */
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
  /** NOB-110 (F6c1): rótulo do campo quando difere do padrão (empresa inscrita por CAEPF). */
  label?: string;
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
  /**
   * Aptidões para atividades específicas como impressas no documento (NR-7 7.5.19.2). `null` ou
   * ausente = não informadas (registro anterior à 0104): nada é comparado com o registrado.
   */
  specificAptitudes?: ExternalDocSpecificAptitude[] | null;
};

export type ExternalDocSpecificAptitude = {
  activityCode: SpecificActivityCode;
  result: SpecificAptitudeResult;
};

/** Dados cadastrados do exame que o documento precisa reproduzir. */
export type ExternalAsoExamFacts = {
  workerName: string;
  workerCpf: string;
  /**
   * NOB-110 (F6c1): número da inscrição escolhida no cadastro da empresa (CNPJ ou CAEPF, conforme
   * `companyRegistrationType`); `null` sem o número desse tipo.
   */
  companyCnpj: string | null;
  /** Ausente = `cnpj` (comportamento anterior à 0120). */
  companyRegistrationType?: CompanyRegistrationType;
  examType: ExamType;
  performedAt: string;
  aptitude: ExamAptitude;
  examiner: { name: string; crm: string; uf: string | null } | null;
  /**
   * Complementares previstos no plano aprovado que este exame ainda não atende (não registrados
   * ou com resultado pendente), já descontados aproveitamento aceito, "em dia" e dispensa
   * normativa — mesma conta da NOB-110 (`plannedComplementaryStatus`). BLOQUEIO de registro no
   * fluxo B (P3: o ASO fica pendente até o exame ser realizado). Ausente = não apurado.
   */
  pendingComplementary?: {
    procedureCode: string;
    label: string;
    state: "missing" | "result_pending";
  }[];
  /**
   * Complementares do exame (e aproveitados com aceite) com resultado disponível e interpretação
   * ALTERADA ou NÃO INFORMADA: a única pendência clínica liberável (P4). Só a interpretação "normal"
   * registrada por médico dispensa a revisão (conservador). Dado clínico, só para a equipe.
   * Ausente = não apurado.
   */
  alteredComplementary?: ClinicalReviewComplementary[];
  /**
   * Atividades críticas do plano aprovado para o GES/função do trabalhador (NR-7 7.5.3): o
   * documento precisa consignar a aptidão de cada uma (7.5.19.2). BLOQUEIO de registro, como o
   * complementar previsto. Ausente = não apurado.
   */
  requiredSpecificActivities?: readonly SpecificActivityCode[];
  /** Aptidões registradas no sistema pelo examinador atual do exame (pela conta dele). */
  recordedSpecificAptitudes?: readonly { activityCode: string; result: string }[];
  /**
   * O plano aprovado declara atividade crítica e o trabalhador está sem GES: não há como saber se a
   * aptidão é exigida. BLOQUEIO de registro (o fluxo A já bloqueia o ASO sem GES).
   */
  specificActivitiesUnresolved?: boolean;
};

/** Complementar que exige revisão do coordenador: alterado ou sem interpretação informada. */
export type ClinicalReviewComplementary = {
  procedureCode: string;
  label: string;
  reason?: "altered" | "not_informed";
};

/** Dados do exame para comparar lado a lado com o documento (CPF mascarado). */
export type ExternalConferenceExamView = {
  workerName: string;
  workerCpfMasked: string;
  companyCnpj: string | null;
  /** NOB-110 (F6c1): rótulo da inscrição escolhida (CNPJ ou CAEPF). */
  companyRegistrationLabel?: string;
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

/**
 * Inscrição sem máscara, em maiúsculas, SEM perder letras (CNPJ alfanumérico, IN RFB 2.229/2024).
 * CNPJ numérico e CAEPF (só dígitos) ficam iguais ao que eram.
 */
export function inscriptionKey(value: string | null | undefined): string {
  return normalizeCnpj(value ?? "").replace(/[^A-Z0-9]/g, "");
}

/** CNPJ no formato 00.000.000/0000-00, com as letras do alfanumérico (ou o número, quando não tem 14). */
export function formatCnpj(value: string | null | undefined): string {
  const d = inscriptionKey(value);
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
    label?: string,
  ) =>
    out.push({
      field,
      kind: "registration",
      expected,
      found,
      ...(note ? { note } : {}),
      ...(label ? { label } : {}),
    });

  if (normalizePersonName(doc.workerName) !== normalizePersonName(exam.workerName))
    registration("workerName", exam.workerName.trim(), doc.workerName.trim());

  const examCpf = onlyDigits(exam.workerCpf);
  if (onlyDigits(doc.workerCpf) !== examCpf || examCpf === "")
    registration("workerCpf", maskCpf(exam.workerCpf), maskCpf(doc.workerCpf));

  // NOB-110 (F6c1): a inscrição escolhida no cadastro (CNPJ ou CAEPF), pelo tipo.
  const registrationType = exam.companyRegistrationType ?? "cnpj";
  const label = COMPANY_REGISTRATION_TYPE_LABELS[registrationType];
  const formatRegistration = (value: string | null | undefined) =>
    registrationType === "caepf" ? onlyDigits(value) : formatCnpj(value);
  const examCnpj = inscriptionKey(exam.companyCnpj);
  // Empresa com CNPJ: exatamente como antes; com CAEPF, o rótulo do campo diz CAEPF.
  const fieldLabel = registrationType === "caepf" ? "CAEPF da empresa" : undefined;
  if (examCnpj === "")
    registration(
      "companyCnpj",
      `empresa do exame sem ${label} cadastrado`,
      formatRegistration(doc.companyCnpj),
      `Cadastre o ${label} da empresa antes de registrar o ASO externo.`,
      fieldLabel,
    );
  else if (inscriptionKey(doc.companyCnpj) !== examCnpj)
    registration(
      "companyCnpj",
      formatRegistration(examCnpj),
      formatRegistration(doc.companyCnpj),
      undefined,
      fieldLabel,
    );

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
    registration(
      "conclusion",
      `${EXAM_APTITUDE_LABELS[exam.aptitude] ?? exam.aptitude} (registro do exame)`,
      CONCLUSION_LABELS[doc.conclusion],
      exam.aptitude === "fit_with_restrictions"
        ? "O exame registra “apto com restrição” e o ASO precisa de apto ou inapto: corrija a aptidão do exame para refletir a conclusão do documento, ou o documento está errado e deve ser corrigido pela clínica."
        : "Corrija a aptidão do exame para refletir a conclusão do documento, ou o documento está errado e deve ser corrigido pela clínica.",
    );
  for (const p of exam.pendingComplementary ?? [])
    registration(
      "complementary",
      `${p.procedureCode} ${p.label}: previsto no plano aprovado`,
      p.state === "missing"
        ? "não registrado neste exame"
        : "registrado com resultado pendente",
      p.state === "missing"
        ? "Registre o complementar realizado (com resultado disponível) em Exames realizados antes de registrar o ASO externo; o ASO fica pendente até o exame ser realizado."
        : "Atualize a situação do resultado para disponível antes de registrar o ASO externo; o ASO fica pendente até lá.",
    );
  const stated = new Map(
    (doc.specificAptitudes ?? []).map((a) => [a.activityCode as string, a.result]),
  );
  if (exam.specificActivitiesUnresolved)
    registration(
      "specificAptitude",
      "GES do trabalhador cadastrado (o plano aprovado declara atividade crítica)",
      "trabalhador sem GES",
      CRITICAL_ACTIVITY_WITHOUT_GES_MESSAGE,
    );
  for (const code of exam.requiredSpecificActivities ?? []) {
    const activity = getSpecificActivity(code);
    if (!activity || stated.has(code)) continue;
    registration(
      "specificAptitude",
      `${activity.label} (${activity.reference}): atividade crítica do plano aprovado`,
      "aptidão não consta no documento",
      "O plano aprovado do PCMSO exige a aptidão para esta atividade no ASO (NR-7 7.5.19.2). Informe a aptidão como impressa no documento; se o documento não a traz, a clínica precisa emitir o ASO com ela.",
    );
  }
  if (doc.specificAptitudes)
    for (const recorded of exam.recordedSpecificAptitudes ?? []) {
      const activity = getSpecificActivity(recorded.activityCode);
      const found = stated.get(recorded.activityCode);
      if (!activity || !found || found === recorded.result) continue;
      registration(
        "specificAptitude",
        `${activity.label}: ${SPECIFIC_APTITUDE_RESULT_LABELS[recorded.result as SpecificAptitudeResult] ?? recorded.result} (registrada pelo examinador no sistema)`,
        `${activity.label}: ${SPECIFIC_APTITUDE_RESULT_LABELS[found]}`,
      );
    }
  for (const p of exam.alteredComplementary ?? [])
    out.push({
      field: "alteredResult",
      kind: "clinical",
      expected: `${p.procedureCode} ${p.label}`,
      found:
        p.reason === "not_informed"
          ? "interpretação do resultado não informada"
          : "resultado alterado",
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
  if (d.field === "alteredResult")
    return `${EXTERNAL_ASO_FIELD_LABELS[d.field]}: ${d.expected} (${d.found}). Requer a análise do médico responsável pelo PCMSO em vigor.`;
  // Complementar previsto e aptidão exigida pelo plano: "o que se espera — o que falta".
  if (d.field === "complementary" || (d.field === "specificAptitude" && d.note))
    return `${EXTERNAL_ASO_FIELD_LABELS[d.field]}: ${d.expected} — ${d.found}.${d.note ? ` ${d.note}` : ""}`;
  const base = `${d.label ?? EXTERNAL_ASO_FIELD_LABELS[d.field]}: no exame "${d.expected}"; no documento "${d.found}".`;
  return d.note ? `${base} ${d.note}` : base;
}

/** Mensagem da recusa do registro (VALIDATION): lista cada campo divergente ou complementar pendente. */
export function externalAsoRefusalMessage(
  list: readonly ExternalAsoDivergence[],
): string {
  const regs = registrationDivergences(list);
  const fields = regs.filter((d) => d.field !== "complementary").length;
  const pending = regs.length - fields;
  const parts = [
    fields
      ? `${fields} campo${fields > 1 ? "s" : ""} divergente${fields > 1 ? "s" : ""}`
      : null,
    pending
      ? `${pending} complementar${pending > 1 ? "es" : ""} previsto${pending > 1 ? "s" : ""} pendente${pending > 1 ? "s" : ""}`
      : null,
  ].filter(Boolean);
  return `O ASO da clínica externa não confere com o exame e não pode ser registrado (${parts.join(
    " e ",
  )}). Corrija o cadastro do exame ou confira o documento: ${regs
    .map(describeDivergence)
    .join(" ")}`;
}

// ── Situação do ASO externo ─────────────────────────────────────────────────

/**
 * - `not_applicable`: fluxo A (examinador, a partir da prévia);
 * - `legacy`: fluxo B registrado antes da conferência de 6 campos (sem os dados do documento);
 * - `conferred`: os 6 campos conferem e nenhum complementar exige revisão;
 * - `pending_clinical_release`: registrado com complementar a revisar (alterado ou sem
 *   interpretação) e sem liberação vigente — o ASO não é efetivo;
 * - `pending_result`: HOJE há complementar previsto não atendido ou qualquer resultado pendente
 *   (no exame ou aproveitado) — derivado na leitura; o ASO não é efetivo, mesmo com liberação
 *   (o resultado pendente nunca sustenta o ASO);
 * - `pending_clinical_review`: registrado sem pendência, mas HOJE há complementar a revisar
 *   (interpretação mudou depois do registro) e não há liberação vigente — derivado na leitura, o
 *   documento não muda; o ASO deixa de ser efetivo;
 * - `clinically_released`: liberado pelo coordenador do PCMSO em vigor — só enquanto o conjunto de
 *   complementares revisado na liberação (impressão digital) for o de HOJE; mudou (resultado alterado
 *   ou sem interpretação depois, complementar novo, aproveitamento aceito ou revogado), a liberação
 *   não cobre mais o exame e o ASO volta a `pending_clinical_review` (NOB-110, revisão integrada A1);
 * - `examiner_attested`: o próprio médico examinador, que é o coordenador do PCMSO em vigor,
 *   registrou pela conta dele a avaliação dos resultados (ato vinculado ao ator, nunca automático).
 */
export type ExternalConferenceStatus =
  | "not_applicable"
  | "legacy"
  | "conferred"
  | "pending_clinical_release"
  | "pending_clinical_review"
  | "pending_result"
  | "clinically_released"
  | "examiner_attested";

export type ExternalReleaseKind = "coordinator_release" | "examiner_attestation";

export function externalConferenceStatus(
  row: {
    origin: "examiner" | "external_clinic";
    docWorkerName: string | null;
    clinicalReleaseRequired: boolean;
  },
  activeRelease: { kind?: ExternalReleaseKind | null } | boolean | null,
  /** Complementar a revisar no estado ATUAL do exame (derivado na leitura). */
  reviewNeededNow = false,
  /**
   * Complementar com resultado pendente REGISTRADO no estado atual do exame (ou no aproveitado).
   * Desde a auditoria C-03, nunca o previsto do plano de hoje (conferido só no registro e na
   * liberação).
   */
  resultPendingNow = false,
  /**
   * Há liberação não revogada, mas nenhuma revisou o conjunto de complementares de HOJE (ver
   * `externalReleaseInForce`): ela não cobre mais o exame.
   */
  supersededRelease = false,
): ExternalConferenceStatus {
  if (row.origin !== "external_clinic") return "not_applicable";
  if (row.docWorkerName === null) return "legacy";
  if (resultPendingNow) return "pending_result";
  if (activeRelease)
    return typeof activeRelease === "object" &&
      activeRelease.kind === "examiner_attestation"
      ? "examiner_attested"
      : "clinically_released";
  if (supersededRelease && (row.clinicalReleaseRequired || reviewNeededNow))
    return "pending_clinical_review";
  if (row.clinicalReleaseRequired) return "pending_clinical_release";
  return reviewNeededNow ? "pending_clinical_review" : "conferred";
}

/** ASO efetivo: vale como ASO oficial (pode ser disponibilizado ao trabalhador). */
export const externalConferenceEffective = (status: ExternalConferenceStatus) =>
  status !== "pending_clinical_release" &&
  status !== "pending_clinical_review" &&
  status !== "pending_result";

export const EXTERNAL_ASO_RESULT_PENDING_MESSAGE =
  "Pendente de resultado: há complementar previsto não registrado ou com resultado pendente neste exame (ou no aproveitado). O ASO da clínica externa não é efetivo nem pode ser disponibilizado até o resultado estar disponível — mesmo com liberação clínica.";

export const EXTERNAL_ASO_ATTESTATION_LABEL =
  "Avaliação dos resultados pelo próprio médico examinador (coordenador do PCMSO)";

export const EXTERNAL_ASO_REVIEW_PENDING_MESSAGE =
  "Pendente de revisão clínica: depois do registro, um complementar do exame passou a ter resultado alterado ou sem interpretação. O ASO da clínica externa deixa de ser efetivo até a análise e a liberação pelo coordenador do PCMSO em vigor; o documento assinado não muda.";

/** Liberação vigente: a última `released` que nenhuma `revoked` aponta. */
export function activeExternalRelease<
  T extends { id: string; action: "released" | "revoked"; revokesId: string | null },
>(rows: readonly T[]): T | null {
  const revoked = new Set(rows.map((r) => r.revokesId).filter(Boolean));
  const active = rows.filter((r) => r.action === "released" && !revoked.has(r.id));
  return active.at(-1) ?? null;
}

/**
 * Liberação que vale HOJE (NOB-110, revisão integrada A1): a mais recente não revogada cuja
 * impressão digital do conjunto revisado (complementares do exame e aproveitados, com situação e
 * interpretação do resultado, gravada pelo banco na liberação) é igual à de hoje. Liberação legada
 * (anterior à 0106, sem impressão digital) nunca confere: lado seguro, o coordenador libera de novo.
 * `superseded` = a mais recente não revogada que não confere (só para avisar na tela).
 * Mesma regra da policy `aso_deliveries_insert` (0106).
 */
export function externalReleaseInForce<
  T extends {
    id: string;
    action: "released" | "revoked";
    revokesId: string | null;
    reviewedFingerprint: string | null;
  },
>(
  rows: readonly T[],
  currentFingerprint: string | null,
): { inForce: T | null; superseded: T | null } {
  const revoked = new Set(rows.map((r) => r.revokesId).filter(Boolean));
  const active = rows.filter((r) => r.action === "released" && !revoked.has(r.id));
  const matches = (r: T) =>
    r.reviewedFingerprint !== null &&
    currentFingerprint !== null &&
    r.reviewedFingerprint === currentFingerprint;
  const inForce = active.filter(matches).at(-1) ?? null;
  return { inForce, superseded: inForce ? null : (active.at(-1) ?? null) };
}

export const EXTERNAL_RELEASE_SUPERSEDED_MESSAGE =
  "A liberação clínica anterior não cobre o estado atual do exame: depois dela, um complementar mudou (resultado ou interpretação), entrou complementar novo ou o aproveitamento mudou. O ASO da clínica externa deixa de ser efetivo até nova análise e liberação pelo coordenador do PCMSO em vigor.";

/** Justificativa da revogação automática da liberação superada, na nova liberação (A1). */
export const EXTERNAL_RELEASE_SUPERSEDED_REVOCATION =
  "Liberação superada: o conjunto de complementares mudou depois dela; substituída pela nova liberação do coordenador sobre o estado atual do exame.";

export const EXTERNAL_ASO_LEGACY_MESSAGE =
  "ASO de clínica externa registrado antes da conferência de 6 campos (trabalhador, CPF, CNPJ, tipo, data e examinador): confira o documento com o exame.";

export const EXTERNAL_ASO_PENDING_MESSAGE =
  "Pendência clínica (resultado alterado ou sem interpretação): o ASO da clínica externa não é efetivo até a análise e a liberação pelo coordenador do PCMSO em vigor. Enquanto isso, não pode ser disponibilizado ao trabalhador.";

export const EXTERNAL_RELEASE_STALE_MESSAGE =
  "A pendência clínica não pode ser liberada no estado atual do exame";

/**
 * NOB-110 (revisão integrada A1): a liberação traz a impressão digital do conjunto de complementares
 * que o coordenador viu ao abrir a tela; diferente da de hoje (com o exame travado e no gatilho), é
 * recusada.
 */
export const EXTERNAL_RELEASE_STATE_CHANGED_MESSAGE =
  "O estado clínico mudou desde que você abriu a tela; revise novamente.";

/** Nada a liberar (ASO conferido sem pendência clínica): nova tentativa não vira 403 da RLS. */
export const EXTERNAL_RELEASE_NOTHING_TO_RELEASE_MESSAGE =
  "Não há pendência clínica a liberar: o ASO da clínica externa está conferido e nenhum complementar precisa de revisão.";

/**
 * NOB-110 (auditoria C-03): a recusa cita a causa real da falta de efetividade (antes, toda recusa
 * dizia "pendência clínica sem liberação", inclusive quando a causa era resultado pendente). A
 * efetividade usa só fatos do próprio exame: plano e GES de hoje não entram.
 */
const NOT_EFFECTIVE_CAUSE: Partial<Record<ExternalConferenceStatus, string>> = {
  pending_result:
    "há complementar com resultado pendente registrado neste exame (ou no aproveitado). Atualize a situação do resultado quando ele estiver disponível",
  pending_clinical_release:
    "a pendência clínica apurada no registro (complementar alterado ou sem interpretação) aguarda a liberação pelo coordenador do PCMSO",
  pending_clinical_review:
    "há complementar a revisar (alterado ou sem interpretação) que nenhuma liberação clínica em vigor cobre. O coordenador do PCMSO precisa revisar os complementares de hoje",
};

export function externalNotEffectiveDeliveryMessage(
  status: ExternalConferenceStatus | string | null | undefined,
): string {
  const cause =
    NOT_EFFECTIVE_CAUSE[status as ExternalConferenceStatus] ?? "ele ainda não é efetivo";
  // NOB-110 (auditoria C-04): o pedido de via física continua sendo registrado.
  return `O ASO assinado vigente não é efetivo: ${cause}. Ele não pode ser disponibilizado ao trabalhador até a pendência ser resolvida; o pedido de via física continua sendo registrado.`;
}

export const EXTERNAL_RELEASE_FORBIDDEN_MESSAGE =
  "Só o médico coordenador do PCMSO com designação em vigor hoje na empresa do exame, pela conta vinculada e com identidade verificada, libera a pendência clínica do ASO externo. Papel no escritório, psicólogo ou outro médico (inclusive o examinador) não liberam.";

export const EXTERNAL_RELEASE_SELF_MESSAGE =
  "O coordenador do PCMSO é o médico examinador deste exame, mas não é o signatário do documento: não libera a pendência clínica (ninguém revisa a própria conclusão) nem registra a avaliação do próprio examinador (só o signatário registra).";

/** Texto da liberação: deixa explícito que a conclusão continua sendo do examinador. */
export function externalReleaseWording(
  signer: {
    signerName: string;
    signerRegistration: string;
    signerUf: string;
  },
  kind: ExternalReleaseKind = "coordinator_release",
): string {
  if (kind === "examiner_attestation")
    return `${EXTERNAL_ASO_ATTESTATION_LABEL} — ${signer.signerName}, CRM ${signer.signerRegistration}/${signer.signerUf}. A conclusão e a autoria do documento não mudam.`;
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

/**
 * Liberação (não a revogação): a justificativa e a impressão digital do conjunto revisado
 * (`reviewFingerprint` do ASO assinado, lida pela tela ao abrir; SHA-256 em hexadecimal, não é
 * segredo).
 */
export const externalReleaseRecordSchema = externalReleaseInputSchema.extend({
  reviewedFingerprint: z
    .string({ error: EXTERNAL_RELEASE_STATE_CHANGED_MESSAGE })
    .regex(/^[0-9a-f]{64}$/, EXTERNAL_RELEASE_STATE_CHANGED_MESSAGE),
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
  // CNPJ (numérico ou alfanumérico: 12 letras/números + 2 dígitos verificadores) ou CAEPF (14
  // dígitos), sem máscara e em maiúsculas. Mesma regra do CHECK `ck_aso_signed_external_doc` (0124).
  docCompanyCnpj: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? inscriptionKey(v) : null))
    .refine(
      (v) => v === null || /^[A-Z0-9]{12}[0-9]{2}$/.test(v),
      "CNPJ ou CAEPF do documento: 14 caracteres (os 2 últimos são dígitos).",
    ),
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
  // Aptidões para atividades específicas como impressas no documento (NR-7 7.5.19.2), opcionais.
  docSpecificAptitudes: z
    .array(
      z
        .object({
          activityCode: z.enum(SPECIFIC_ACTIVITY_CODES, {
            error: "Atividade específica do documento inválida.",
          }),
          result: z.enum(SPECIFIC_APTITUDE_RESULTS, {
            error: "Aptidão específica do documento: apto ou inapto.",
          }),
        })
        .strict(),
    )
    .max(SPECIFIC_ACTIVITIES.length)
    .optional()
    .default([])
    .refine(
      (list) => new Set(list.map((a) => a.activityCode)).size === list.length,
      "Cada atividade específica aparece uma vez só.",
    ),
});

/**
 * Campos de formulário (multipart) das aptidões específicas do documento: `docAptitude_<código>`
 * com `fit`/`unfit`; vazio = não consta no documento.
 */
export const docAptitudeFieldName = (code: SpecificActivityCode) => `docAptitude_${code}`;

export function docSpecificAptitudesFromForm(
  read: (key: string) => string,
): { activityCode: string; result: string }[] {
  return SPECIFIC_ACTIVITY_CODES.map((code) => ({
    activityCode: code,
    result: read(docAptitudeFieldName(code)).trim(),
  })).filter((a) => a.result !== "");
}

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
  docCompanyCnpj: "CNPJ ou CAEPF da empresa no documento",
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
 * ASO externo conferido ainda corresponde ao exame? Refaz a conferência dos campos do documento
 * com os dados de hoje: divergência de cadastro nova (inclusive a conclusão) marca o documento como
 * desatualizado (MED-11). Só avisa; a correção é a substituição. Complementar registrado ou
 * interpretado depois não muda o que o documento assinado diz, então não o desatualiza.
 */
export function externalAsoOutdated(
  doc: ExternalAsoDocFacts,
  _snapshot: readonly ExternalAsoDivergence[],
  examNow: ExternalAsoExamFacts,
): boolean {
  // Atividade crítica do plano é conferida no registro (como o complementar previsto): mudança do
  // plano depois não desatualiza o documento. Aptidão registrada diferente da impressa, sim.
  const {
    pendingComplementary: _p,
    alteredComplementary: _a,
    requiredSpecificActivities: _r,
    specificActivitiesUnresolved: _u,
    ...fields
  } = examNow;
  return registrationDivergences(externalAsoDivergences(doc, fields)).length > 0;
}
