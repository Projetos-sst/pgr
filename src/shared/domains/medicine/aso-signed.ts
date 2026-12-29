import { z } from "zod";

import { signerRegistrationSchema } from "@/shared/domains/pgr/medicos";
import type { ClinicalRecordStatus } from "./aso-clinical-record";

import {
  EXTERNAL_DOC_FIELD_KEYS,
  EXTERNAL_DOC_FIELD_LABELS,
  externalDocFieldsSchema,
  type ExternalAsoDivergence,
  type ExternalConferenceStatus,
  type ExternalReleaseKind,
} from "./aso-external-conference";

/**
 * ASO assinado arquivado (NOB-163; MED-01, MED-11, MED-12; NR-7 7.5.19.1 "g").
 *
 * - O ASO oficial é o PDF assinado pelo médico examinador. O sistema não assina e não presume
 *   assinatura: quem registra informa o método e a conferência feita.
 * - Fluxo A (`examiner`): o examinador do exame, com identidade verificada, registra o PDF assinado
 *   a partir de uma prévia do sistema; signatário e conclusão precisam bater com o exame e a prévia.
 * - Fluxo B (`external_clinic`): a equipe do escritório arquiva o ASO assinado entregue pela clínica
 *   externa, com o signatário e os 6 campos como constam no documento (conferência de 6 campos,
 *   `aso-external-conference.ts`): divergência de cadastro bloqueia; pendência clínica exige a
 *   liberação pelo coordenador do PCMSO antes de o ASO ser efetivo.
 * - Correção = nova versão que substitui a anterior, com motivo; a anterior é preservada.
 */

export const ASO_SIGNED_ORIGINS = ["examiner", "external_clinic"] as const;
export const ASO_SIGNATURE_METHODS = ["icp_brasil", "electronic", "handwritten"] as const;
export type AsoSignedOriginValue = (typeof ASO_SIGNED_ORIGINS)[number];
export type AsoSignatureMethodValue = (typeof ASO_SIGNATURE_METHODS)[number];

export const ASO_SIGNED_ORIGIN_LABELS: Record<AsoSignedOriginValue, string> = {
  examiner: "Médico examinador (documento gerado pelo sistema)",
  external_clinic: "Clínica externa",
};

export const ASO_SIGNATURE_METHOD_LABELS: Record<AsoSignatureMethodValue, string> = {
  icp_brasil: "Assinatura digital ICP-Brasil",
  electronic: "Assinatura eletrônica em plataforma",
  handwritten: "Assinatura manual (original físico digitalizado)",
};

/** O que a referência de conferência precisa conter, conforme o método. */
export const ASO_VERIFICATION_HINTS: Record<AsoSignatureMethodValue, string> = {
  icp_brasil:
    "Referência do relatório do validador oficial (ex.: Verificador de Conformidade do ITI) que confirmou a assinatura.",
  electronic:
    "Referência da verificação na própria plataforma de assinatura (código ou link de verificação).",
  handwritten: "Onde o original físico assinado está guardado (local e identificação).",
};

export const ASO_SIGNED_CONCLUSION_LABELS = {
  fit: "Apto para a função",
  unfit: "Inapto para a função",
} as const;

/**
 * Fluxo A: a prévia assinada precisa ser a mais recente do exame e ainda corresponder à composição
 * atual (mesmo SHA-256, sem bloqueio na conferência). Espelha a regra do PCMSO assinado.
 */
export const ASO_SIGNED_PREVIEW_STALE_MESSAGE =
  "A prévia escolhida não corresponde mais ao exame (ou não é a mais recente). Gere uma nova prévia, baixe a versão para assinatura dela e assine essa versão.";

/**
 * NOB-110 (P1-01): estados do documento do fluxo A, sem confusão entre eles.
 * 1. Prévia (rascunho): conteúdo arquivado com SHA-256, PDF com "PRÉVIA — sem validade". Nunca é o
 *    documento a assinar.
 * 2. Versão para assinatura: o MESMO conteúdo arquivado (mesmo SHA-256 do conteúdo), conferido e
 *    congelado, emitido só para o examinador verificado e só quando o registro do ASO assinado
 *    aceitaria esta versão agora (`asoSigningVersionProblem`). Não se declara assinado nem válido.
 * 3. ASO assinado: o PDF assinado pelo examinador, registrado com o próprio SHA-256 do arquivo e a
 *    referência à versão (prévia) assinada.
 * 4. ASO disponibilizado: entrega ao trabalhador (`aso-delivery`), só do assinado vigente efetivo.
 */
export const ASO_DOCUMENT_STATES = [
  "preview",
  "for_signature",
  "signed",
  "delivered",
] as const;

/** Fatos lidos para emitir a versão para assinatura (sem gravar nada). */
export type AsoSigningFacts = {
  hasExaminer: boolean;
  /** A conta da sessão é o examinador do exame, com vínculo e identidade verificada (NOB-158). */
  actorIsExaminer: boolean;
  annulled: boolean;
  /** Mensagem do registro clínico ausente (F2b) ou `null`. */
  clinicalRecordProblem: string | null;
  /** Pré-requisitos clínicos pendentes do ASO (NOB-110) ou `null`. */
  prerequisiteProblem: string | null;
  document: { version: number; contentSha256: string };
  latestVersion: number | null;
  /** SHA-256 da composição atual; `null` com bloqueio na conferência. */
  currentSha256: string | null;
};

export type AsoSigningProblem = { kind: "forbidden" | "validation"; message: string };

export const ASO_SIGNING_FORBIDDEN_MESSAGE =
  "Só o médico examinador do exame, pela conta vinculada e com identidade verificada, baixa a versão para assinatura do ASO.";

export const ASO_SIGNING_ANNULLED_MESSAGE =
  "O registro deste exame foi anulado: não há versão para assinatura.";

/**
 * Pode emitir a versão para assinatura desta prévia? Mesmos gates, na mesma ordem, do registro do
 * ASO assinado do fluxo A (`insertSignedAso`), menos o que depende do arquivo e da data da
 * assinatura: examinador informado; conta da sessão = examinador verificado; exame não anulado;
 * sem pré-requisito clínico pendente; registro clínico do examinador presente; prévia mais recente
 * e igual à composição atual. Nenhum gate é afrouxado: o registro confere tudo de novo.
 */
export function asoSigningVersionProblem(f: AsoSigningFacts): AsoSigningProblem | null {
  if (!f.hasExaminer)
    return {
      kind: "validation",
      message: "O exame não tem médico examinador informado.",
    };
  if (!f.actorIsExaminer)
    return { kind: "forbidden", message: ASO_SIGNING_FORBIDDEN_MESSAGE };
  if (f.annulled) return { kind: "validation", message: ASO_SIGNING_ANNULLED_MESSAGE };
  if (f.prerequisiteProblem)
    return { kind: "validation", message: f.prerequisiteProblem };
  if (f.clinicalRecordProblem)
    return { kind: "validation", message: f.clinicalRecordProblem };
  if (
    f.document.version !== f.latestVersion ||
    !f.currentSha256 ||
    f.document.contentSha256 !== f.currentSha256
  )
    return { kind: "validation", message: ASO_SIGNED_PREVIEW_STALE_MESSAGE };
  return null;
}

/** O ASO assinado vigente não corresponde mais ao exame (correção por substituição, MED-11). */
export const ASO_SIGNED_OUTDATED_MESSAGE =
  "Os dados do exame mudaram depois do ASO assinado vigente. Gere nova prévia, colha a assinatura e registre a substituição.";

/** Limite do PDF (mesmo teto do GED). */
export const ASO_SIGNED_MAX_BYTES = 25 * 1024 * 1024;

const optionalUuid = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : null))
  .pipe(z.uuid("Identificador inválido.").nullable());

export const asoSignedInputSchema = z
  .object({
    origin: z.enum(ASO_SIGNED_ORIGINS, { error: "Informe a origem do ASO assinado." }),
    previewDocumentId: optionalUuid,
    signatureMethod: z.enum(ASO_SIGNATURE_METHODS, {
      error: "Informe o método de assinatura.",
    }),
    verificationReference: z
      .string()
      .trim()
      .min(5, "Informe a conferência da assinatura (mínimo de 5 caracteres).")
      .max(500, "Máximo de 500 caracteres."),
    signerName: z
      .string()
      .trim()
      .min(3, "Informe o nome do médico que assinou.")
      .max(200, "Máximo de 200 caracteres."),
    // Separadores tolerados; a conferência com o cadastro usa a forma canônica (NOB-110).
    signerRegistration: signerRegistrationSchema,
    signerUf: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, "UF do CRM do signatário inválida."),
    conclusion: z.enum(["fit", "unfit"], {
      error: "Informe a conclusão do documento: apto ou inapto.",
    }),
    signedOn: z.iso.date("Data da assinatura inválida."),
    replacesId: optionalUuid,
    replaceReason: z
      .string()
      .trim()
      .max(1000, "Máximo de 1.000 caracteres.")
      .optional()
      .default(""),
    // Fluxo B: os 6 campos como impressos no documento externo (NOB-163, P4).
    ...externalDocFieldsSchema.shape,
  })
  .superRefine((v, ctx) => {
    if (v.origin === "external_clinic")
      for (const key of EXTERNAL_DOC_FIELD_KEYS)
        if (v[key] === null)
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: `Informe: ${EXTERNAL_DOC_FIELD_LABELS[key]} (como impresso no ASO externo).`,
          });
    if (v.origin === "examiner" && !v.previewDocumentId)
      ctx.addIssue({
        code: "custom",
        path: ["previewDocumentId"],
        message: "No fluxo do examinador, informe a prévia do sistema que foi assinada.",
      });
    if (v.origin === "external_clinic" && v.previewDocumentId)
      ctx.addIssue({
        code: "custom",
        path: ["previewDocumentId"],
        message: "ASO de clínica externa não usa prévia do sistema.",
      });
    if (v.replacesId && v.replaceReason.length < 10)
      ctx.addIssue({
        code: "custom",
        path: ["replaceReason"],
        message:
          "Explique em pelo menos 10 caracteres por que o documento é substituído.",
      });
    if (!v.replacesId && v.replaceReason)
      ctx.addIssue({
        code: "custom",
        path: ["replaceReason"],
        message: "Motivo só vale para substituição.",
      });
  })
  .transform((v) => {
    const external = v.origin === "external_clinic";
    return {
      ...v,
      replaceReason: v.replacesId ? v.replaceReason : null,
      // Fluxo A não usa os campos do documento externo.
      docWorkerName: external ? v.docWorkerName : null,
      docWorkerCpf: external ? v.docWorkerCpf : null,
      docCompanyCnpj: external ? v.docCompanyCnpj : null,
      docExamType: external ? v.docExamType : null,
      docExamDate: external ? v.docExamDate : null,
      // Fluxo B: aptidões específicas impressas no documento (lista, vazia = nenhuma consta).
      docSpecificAptitudes: external ? v.docSpecificAptitudes : null,
    };
  });

export type AsoSignedInput = z.output<typeof asoSignedInputSchema>;

/** Confere tamanho e cabeçalho do PDF (o tipo informado pelo navegador não basta). */
export function checkSignedPdf(
  bytes: Uint8Array,
): { ok: true } | { ok: false; message: string } {
  if (bytes.byteLength === 0) return { ok: false, message: "Envie o PDF assinado." };
  if (bytes.byteLength > ASO_SIGNED_MAX_BYTES)
    return { ok: false, message: "O PDF passa do limite de 25 MB." };
  const header = String.fromCharCode(...bytes.slice(0, 5));
  if (header !== "%PDF-") return { ok: false, message: "O arquivo precisa ser um PDF." };
  return { ok: true };
}

/** Data da assinatura: não futura e não anterior ao exame. */
export function signedOnProblem(
  signedOn: string,
  performedAt: string,
  today: string,
): string | null {
  if (signedOn > today) return "A data da assinatura não pode ser futura.";
  if (signedOn < performedAt)
    return "A data da assinatura não pode ser anterior à data do exame.";
  return null;
}

export type AsoSignedItem = {
  id: string;
  origin: AsoSignedOriginValue;
  previewDocumentId: string | null;
  signatureMethod: AsoSignatureMethodValue;
  verificationReference: string;
  signerName: string;
  signerRegistration: string;
  signerUf: string;
  conclusion: "fit" | "unfit";
  signedOn: string;
  fileSha256: string;
  sizeBytes: number;
  replacesId: string | null;
  replaceReason: string | null;
  registeredBy: string;
  registeredAt: string;
  /** Substituído por outro documento (não é mais o ASO vigente do exame). */
  replacedById: string | null;
  /**
   * Só no vigente, na listagem do exame: os dados do exame mudaram depois da assinatura (ver
   * `signedAsoOutdated`). Aviso; não bloqueia edição nem substituição (MED-11).
   */
  outdated?: boolean;
  /** Só no vigente: `false` quando a comparação não foi possível (ver `signedAsoOutdated`). */
  outdatedComparable?: boolean;
  /**
   * Fluxo B conferido: impressão digital do conjunto de complementares de HOJE
   * (`aso_exam_review_fingerprint`, A1). A tela a envia na liberação clínica; o servidor e o banco
   * recusam se ela mudou desde a leitura.
   */
  reviewFingerprint?: string | null;
  /** Só com `outdatedComparable: false`: por que a comparação não foi possível. */
  notComparableReason?: SignedAsoNotComparableReason;
  /** Fluxo B: os 6 campos como impressos no documento (`null` no fluxo A e no legado). */
  docFacts: {
    workerName: string;
    workerCpfMasked: string;
    companyCnpj: string;
    /** NOB-110 (F6c1): tipo da inscrição conferida (legado nulo = CNPJ). */
    companyRegistrationType?: "cnpj" | "caepf";
    examType: string;
    examDate: string;
    /** Aptidões específicas impressas no documento; `null` = não informadas (antes da 0104). */
    specificAptitudes: { activityCode: string; result: string }[] | null;
  } | null;
  /** Fluxo B: pendências clínicas apuradas no registro (instantâneo); vazio sem pendência. */
  clinicalPendencies: ExternalAsoDivergence[];
  /**
   * NOB-110 (auditoria C-02): o exame tem hoje complementar com resultado pendente registrado (no
   * exame ou aproveitado). O ASO não é disponibilizado nem gera S-2220 até o resultado estar
   * disponível (o pedido de via física continua sendo registrado).
   */
  resultPending?: boolean;
  /**
   * NOB-110 (F2b, NR-7 7.6.1; CEM art. 87): registro clínico do atendimento pelo examinador do
   * exame, derivado na leitura (`clinicalRecordStatus`): presente, posterior à assinatura, ausente
   * (legado) ou não se aplica (fluxo B). Nada é gravado para o legado.
   */
  clinicalRecordStatus?: ClinicalRecordStatus;
  /** Situação da conferência do ASO externo (ver `externalConferenceStatus`). */
  externalStatus: ExternalConferenceStatus;
  /**
   * Vale como ASO oficial (pode ser disponibilizado). Pendência clínica sem liberação — registrada
   * ou derivada na leitura (complementar a revisar depois do registro): `false`.
   */
  effective: boolean;
  /**
   * Liberação clínica vigente do coordenador (não revogada), quando há. `kind`:
   * `coordinator_release` (outro médico) ou `examiner_attestation` (o próprio examinador
   * signatário, coordenador em vigor, registrou a avaliação dos resultados).
   */
  activeRelease: {
    id: string;
    kind: ExternalReleaseKind;
    releasedByMedicoId: string;
    releasedByName: string | null;
    justification: string;
    recordedAt: string;
  } | null;
  /**
   * NOB-110 (A1): liberação não revogada que revisou outro conjunto de complementares (mudou depois
   * dela, ou liberação legada sem impressão digital): não cobre o exame hoje; só para avisar.
   */
  supersededRelease?: {
    id: string;
    kind: ExternalReleaseKind;
    releasedByName: string | null;
    recordedAt: string;
  } | null;
};

/** Conteúdo arquivado de qualquer versão (1 a 6): só os campos estáveis são lidos. */
type ArchivedAsoFacts = {
  schemaVersion?: number;
  examType?: { code?: string };
  /** v1–v5: `cnpj`; v6 (F6c1): `registrationType` + `registration`. */
  company?: {
    razaoSocial?: string;
    cnpj?: string;
    registrationType?: string;
    registration?: string;
  };
  employee?: { fullName?: string; cpf?: string };
  risks?: { description?: string; agentType?: string }[];
  procedures?: {
    clinical?: { performedAt?: string };
    complementary?: {
      procedureCode?: string;
      description?: string;
      performedAt?: string;
      origin?: string;
    }[];
  };
  conclusion?: { result?: string };
  examiner?: { registration?: string; examDate?: string };
  /** v5: aptidões para atividades específicas (NR-7 7.5.19.2). */
  specificAptitudes?: { activityCode?: string; result?: string }[];
};

/**
 * Fatos estáveis do ASO, presentes desde a v1: identidade do trabalhador, empresa, tipo e data do
 * exame, CRM/UF do examinador, conclusão e os conjuntos de riscos e de complementares realizados
 * NESTE exame e, à parte (`reused`), os aproveitados de exame anterior (só existem desde a v4: na
 * v1–v3 o conjunto é sempre vazio). Serve para comparar uma prévia de versão anterior com a
 * composição atual sem depender do hash, que muda com o esquema.
 * Desde a v5 entram também as aptidões para atividades específicas (NR-7 7.5.19.2): prévia v1–v4
 * não tem nenhuma, então registrar uma aptidão depois da assinatura desatualiza o ASO assinado; sem
 * aptidão registrada, os dois lados ficam vazios e nada muda.
 */
export function asoStableFacts(content: unknown) {
  const c = (content ?? {}) as ArchivedAsoFacts;
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const sortedSet = (values: string[]) => [...new Set(values)].sort();
  return {
    employee: [text(c.employee?.fullName), text(c.employee?.cpf)],
    // F6c1: v1–v5 só tinham o CNPJ; v6 traz o tipo e o número. A mesma inscrição por CNPJ em v5 e
    // em v6 é o mesmo fato (sem desatualizar o ASO assinado só pela troca de versão); trocar o
    // documento (CNPJ → CAEPF) muda o fato.
    company: [
      text(c.company?.razaoSocial),
      c.company?.registrationType === "caepf" ? "caepf" : "cnpj",
      (c.company?.registrationType
        ? text(c.company?.registration)
        : text(c.company?.cnpj)
      )
        .replace(/[.\/\-\s]/g, "")
        .toUpperCase(),
    ],
    examType: text(c.examType?.code),
    examDate: text(c.procedures?.clinical?.performedAt ?? c.examiner?.examDate),
    examinerRegistration: text(c.examiner?.registration),
    conclusion: text(c.conclusion?.result),
    risks: sortedSet(
      (c.risks ?? []).map((r) => `${text(r.agentType)}\u0000${text(r.description)}`),
    ),
    complementary: sortedSet(
      (c.procedures?.complementary ?? [])
        .filter((p) => p.origin !== "previous_exam")
        .map(
          (p) =>
            `${text(p.procedureCode)}\u0000${text(p.description)}\u0000${text(p.performedAt)}`,
        ),
    ),
    // NOB-110 (revisão integrada A6): o aproveitamento (v4+) também é fato do ASO — aceitar,
    // revogar ou trocar a origem depois da assinatura desatualiza o ASO assinado.
    reused: sortedSet(
      (c.procedures?.complementary ?? [])
        .filter((p) => p.origin === "previous_exam")
        .map(
          (p) =>
            `${text(p.procedureCode)}\u0000${text(p.description)}\u0000${text(p.performedAt)}`,
        ),
    ),
    specificAptitudes: sortedSet(
      (Array.isArray(c.specificAptitudes) ? c.specificAptitudes : []).map(
        (a) => `${text(a.activityCode)}\u0000${text(a.result)}`,
      ),
    ),
  };
}

/** As duas versões do ASO têm os mesmos fatos estáveis? */
export function asoStableFactsEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(asoStableFacts(a)) === JSON.stringify(asoStableFacts(b));
}

export type SignedAsoNotComparableReason = "conference_blocked" | "reuse_after_preview";

export type SignedAsoComparison = {
  /** O exame mudou de fato depois da assinatura (MED-11). */
  outdated: boolean;
  /**
   * `false` quando a comparação não é possível agora: fluxo A com bloqueio na conferência (não há
   * composição atual; a conferência mostra os bloqueios) ou prévia v1–v3, que não registrava
   * aproveitamento, diante de um aproveitamento vigente hoje (A6). Não é marcado como
   * desatualizado e bloqueia o S-2220 (como o desatualizado). A entrega NÃO é decidida aqui: ela
   * só é recusada por fato intrínseco do exame (impressão digital, A3; auditoria Q-08).
   */
  comparable: boolean;
  /** Só com `comparable: false`. */
  reason?: SignedAsoNotComparableReason;
};

/**
 * O ASO assinado vigente ainda corresponde ao exame?
 * - Fluxo A: compara a prévia assinada com a composição atual.
 *   - Conferência com bloqueio hoje: não comparável (não marca desatualizado).
 *   - Prévia de versão de esquema anterior à atual: só os fatos estáveis (`asoStableFacts`), porque
 *     o hash muda com o esquema sem que o exame mude. Prévia v4+ compara também os aproveitados;
 *     prévia v1–v3 (sem registro de aproveitamento) diante de aproveitamento vigente hoje: não
 *     comparável (lado seguro, A6), salvo se outro fato estável já mudou (desatualizado).
 *   - Mesma versão: SHA-256 da prévia × da composição atual.
 *   - Prévia assinada não encontrada: divergente.
 * - Fluxo B (sem prévia): só a conclusão; diverge quando o exame tem apto/inapto efetivo diferente
 *   do documento. "Apto com restrição" sem confirmação do examinador não tem conclusão efetiva.
 */
/** Aptidões específicas consignadas na prévia assinada (v5); prévia anterior: nenhuma. */
function signedSpecificAptitudes(
  content: unknown,
): { activityCode: string; result: string }[] {
  const lines = (content as { specificAptitudes?: unknown } | null)?.specificAptitudes;
  return Array.isArray(lines)
    ? lines.map((l: { activityCode?: string; result?: string }) => ({
        activityCode: String(l.activityCode ?? ""),
        result: String(l.result ?? ""),
      }))
    : [];
}

function sameSpecificAptitudes(
  a: readonly { activityCode: string; result: string }[],
  b: readonly { activityCode: string; result: string }[],
): boolean {
  const key = (list: readonly { activityCode: string; result: string }[]) =>
    list
      .map((x) => `${x.activityCode}=${x.result}`)
      .sort()
      .join(";");
  return key(a) === key(b);
}

/** Desde a v4 a prévia registra a origem de cada complementar (aproveitamento de exame anterior). */
const REUSE_SCHEMA_VERSION = 4;

export function signedAsoOutdated(
  signed: Pick<AsoSignedItem, "origin" | "conclusion">,
  now: {
    /** Prévia assinada (fluxo A), com o conteúdo arquivado. */
    preview: { sha256: string; content: unknown } | null;
    /** Composição atual; `null` com bloqueio na conferência. */
    current: { sha256: string; content: unknown; schemaVersion: number } | null;
    /** Apto/inapto efetivo do exame hoje; `null` sem conclusão. */
    conclusion: "fit" | "unfit" | null;
    /**
     * Aptidões específicas que valem hoje (examinador atual), lidas independentemente da
     * conferência (NOB-110). Ausente = não comparadas.
     */
    specificAptitudes?: readonly { activityCode: string; result: string }[];
  },
): SignedAsoComparison {
  if (signed.origin !== "examiner")
    return {
      outdated: now.conclusion !== null && now.conclusion !== signed.conclusion,
      comparable: true,
    };
  if (!now.preview) return { outdated: true, comparable: true };
  // NR-7 7.5.19.2: aptidão específica retirada, mudada ou de outro examinador desatualiza o ASO
  // assinado mesmo com a conferência bloqueada (a troca de examinador costuma bloquear).
  if (
    now.specificAptitudes &&
    !sameSpecificAptitudes(
      signedSpecificAptitudes(now.preview.content),
      now.specificAptitudes,
    )
  )
    return { outdated: true, comparable: true };
  if (!now.current)
    return { outdated: false, comparable: false, reason: "conference_blocked" };
  const previewVersion =
    (now.preview.content as { schemaVersion?: number } | null)?.schemaVersion ?? 1;
  if (previewVersion < now.current.schemaVersion) {
    const signedFacts = asoStableFacts(now.preview.content);
    const currentFacts = asoStableFacts(now.current.content);
    if (previewVersion < REUSE_SCHEMA_VERSION && currentFacts.reused.length) {
      const { reused: _signedReused, ...signedRest } = signedFacts;
      const { reused: _currentReused, ...currentRest } = currentFacts;
      if (JSON.stringify(signedRest) !== JSON.stringify(currentRest))
        return { outdated: true, comparable: true };
      return { outdated: false, comparable: false, reason: "reuse_after_preview" };
    }
    return {
      outdated: JSON.stringify(signedFacts) !== JSON.stringify(currentFacts),
      comparable: true,
    };
  }
  return { outdated: now.preview.sha256 !== now.current.sha256, comparable: true };
}

/**
 * NOB-110 (revisão integrada A2/A3): carimbo determinístico dos dados do exame que o ASO, a
 * desatualização (MED-11), a entrega e o S-2220 usam — exame, trabalhador, empresa, examinador,
 * complementares (do exame e anteriores), dispensas, aproveitamentos, confirmação do examinador e
 * aptidões específicas. A conferência completa (composição do ASO, com riscos e plano) roda fora
 * da transação de gravação; a gravação relê estes dados DENTRO da transação travada pelo exame e
 * recusa se o carimbo mudou (o exame foi editado entre a conferência e a gravação).
 */
export type AsoExamStampFacts = {
  exam: {
    id: string;
    employeeId: string;
    companyId: string | null;
    doctorId: string | null;
    examType: string;
    performedAt: string;
    aptitude: string;
    clinicalExamModality?: string | null;
  };
  employee: {
    fullName: string;
    cpf: string;
    gesId: string | null;
    jobRoleId: string | null;
    dismissalDate: string | null;
  };
  /** F6c1: inscrição escolhida e CAEPF; ausentes/CNPJ = carimbo idêntico ao anterior. */
  company: {
    razaoSocial: string;
    cnpj: string | null;
    registrationType?: string | null;
    caepf?: string | null;
  };
  examiner: {
    id: string;
    name: string;
    crm: string | null;
    registrationUf: string | null;
  } | null;
  procedures: readonly AsoStampProcedure[];
  priorProcedures: readonly AsoStampProcedure[];
  waivers: readonly { id: string }[];
  reuses: readonly { id: string; sourceProcedureId: string }[];
  examinerConclusion: { id: string; conclusion: string } | null;
  specificAptitudes: readonly { activityCode: string; result: string }[];
};
type AsoStampProcedure = {
  id: string;
  procedureCode: string;
  otherDescription: string | null;
  performedAt: string;
  resultStatus: string;
  resultInterpretation: string | null;
};

export function asoExamFactsStamp(facts: AsoExamStampFacts): string {
  const byId = <T extends { id: string }>(list: readonly T[]) =>
    [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const procedure = (p: AsoStampProcedure) => [
    p.id,
    p.procedureCode,
    p.otherDescription,
    p.performedAt,
    p.resultStatus,
    p.resultInterpretation,
  ];
  const { exam, employee, company, examiner, examinerConclusion } = facts;
  return JSON.stringify([
    [
      exam.id,
      exam.employeeId,
      exam.companyId,
      exam.doctorId,
      exam.examType,
      exam.performedAt,
      exam.aptitude,
      exam.clinicalExamModality ?? null,
    ],
    [
      employee.fullName,
      employee.cpf,
      employee.gesId,
      employee.jobRoleId,
      employee.dismissalDate,
    ],
    // F6c1: empresa com CNPJ mantém exatamente o carimbo anterior (rascunhos do S-2220 com o
    // carimbo v1 continuam comparáveis); com CAEPF, o tipo e o número entram.
    company.registrationType === "caepf"
      ? [company.razaoSocial, company.cnpj, "caepf", company.caepf ?? null]
      : [company.razaoSocial, company.cnpj],
    examiner ? [examiner.id, examiner.name, examiner.crm, examiner.registrationUf] : null,
    byId(facts.procedures).map(procedure),
    byId(facts.priorProcedures).map(procedure),
    byId(facts.waivers).map((w) => w.id),
    byId(facts.reuses).map((r) => [r.id, r.sourceProcedureId]),
    examinerConclusion ? [examinerConclusion.id, examinerConclusion.conclusion] : null,
    facts.specificAptitudes.map((a) => `${a.activityCode}=${a.result}`).sort(),
  ]);
}

/**
 * A gravação (rascunho do S-2220 ou registro do ASO assinado do fluxo A, auditoria C-01) encontrou,
 * com o exame travado, dados diferentes dos conferidos: nada é gravado.
 */
export const ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE =
  "Os dados do exame mudaram durante a operação (edição feita ao mesmo tempo). Nada foi gravado: confira o ASO e tente de novo.";

/**
 * NOB-110 (revisão integrada A3, decisão de produto): ASO assinado vigente que não corresponde mais
 * aos fatos INTRÍNSECOS do exame não é disponibilizado ao trabalhador (fluxo A: impressão digital do
 * registro × a de hoje; fluxo B: conferência de 6 campos e exame presencial). Riscos do PGR,
 * GES/função atuais, dados da empresa e itens do plano não impedem (aviso MED-11). O pedido de via
 * física nunca é recusado por desatualização. A correção é a substituição.
 */
export const ASO_OUTDATED_DELIVERY_MESSAGE =
  "O ASO assinado vigente não corresponde mais ao exame (dados clínicos do exame alterados depois da assinatura: tipo, data, examinador, aptidão, complementares ou resultados, aproveitamento, aptidões específicas): não pode ser disponibilizado ao trabalhador. O pedido de via física continua permitido. Registre a substituição (nova prévia assinada ou novo documento da clínica) e entregue a nova versão.";

/** NOB-110 (auditoria C-02): resultado pendente registrado impede disponibilizar o ASO. */
export const ASO_RESULT_PENDING_DELIVERY_MESSAGE =
  "O ASO assinado vigente não pode ser disponibilizado ao trabalhador: há complementar com resultado pendente neste exame (ou no aproveitado). Atualize a situação do resultado quando ele estiver disponível; se o ASO não corresponder mais ao exame, registre a substituição. O pedido de via física continua sendo registrado.";

/**
 * NOB-110 (auditoria C-04): o pedido de via física foi registrado, mas o ASO vigente ainda não pode
 * ser entregue. Orienta a resolver a pendência; nunca declara o documento válido.
 */
export function physicalCopyPendingNotice(handOverProblem: string): string {
  return `Pedido de via física registrado. O registro do pedido não torna o ASO válido nem conta como entrega. ${handOverProblem}`;
}

/** Vigente do fluxo A com prévia v1–v3 e aproveitamento vigente hoje (A6). */
export const ASO_SIGNED_REUSE_NOT_COMPARABLE_MESSAGE =
  "Não foi possível conferir se o ASO assinado vigente ainda corresponde ao exame: a prévia assinada é de versão anterior ao registro de aproveitamento de exame complementar, e hoje o exame tem aproveitamento aceito. O S-2220 fica bloqueado até a substituição do ASO a partir de uma nova prévia. A disponibilização ao trabalhador segue a conferência dos fatos do exame (impressão digital): se ela também mudou, a entrega é recusada.";

/** Vigente do fluxo A sem comparação possível agora (conferência com bloqueio). */
export const ASO_SIGNED_NOT_COMPARABLE_MESSAGE =
  "Não foi possível conferir se o ASO assinado vigente ainda corresponde ao exame: a conferência do ASO tem pendências (veja acima). Resolvidas as pendências, a comparação volta a ser feita. Até lá, o S-2220 fica bloqueado; a disponibilização ao trabalhador segue a conferência dos fatos do exame (impressão digital).";

/** Documento assinado vigente já existe: o novo registro precisa ser a substituição dele. */
export const SIGNED_CURRENT_EXISTS_MESSAGE =
  "Já existe um documento assinado vigente para este contexto. Registre a nova versão como substituição do vigente, com motivo.";

/**
 * Legado com mais de uma versão vigente (anterior à regra de vigência única, migration 0082): o
 * sistema não escolhe uma delas. Substituição e entrega ficam bloqueadas até a regularização.
 */
export const SIGNED_CURRENT_AMBIGUOUS_MESSAGE =
  "Há mais de um documento assinado vigente neste contexto (registro anterior à regra de vigência única). O sistema não escolhe um deles: a regularização precisa ser feita por pessoa autorizada antes de nova substituição ou entrega.";

/** Documentos assinados que ninguém substituiu (vigentes). Com a cadeia íntegra, no máximo um. */
export function signedCurrentRows<T extends { id: string; replacesId: string | null }>(
  items: readonly T[],
): T[] {
  const replaced = new Set(items.map((i) => i.replacesId).filter(Boolean));
  return items.filter((i) => !replaced.has(i.id));
}

/**
 * O ASO vigente do exame: o único documento que ninguém substituiu. O banco garante uma cadeia só
 * por exame (lote 4); legado com mais de uma vigente devolve `null` (falha fechada, sem escolher).
 */
export function currentSignedAso<T extends { id: string; replacesId: string | null }>(
  items: T[],
): T | null {
  const current = signedCurrentRows(items);
  return current.length === 1 ? current[0] : null;
}
