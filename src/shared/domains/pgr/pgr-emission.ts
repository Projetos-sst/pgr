import {
  pgrSignatureLifecycle,
  pgrSignatureNotice,
  type DocumentLifecycle,
} from "@/shared/domains/documents/lifecycle";
import {
  pgrApprovalStepFor,
  type ApprovalSituation,
} from "@/shared/domains/platform/trail-tracks";

import type { ApprovalStatus, FinalIssue } from "./document-approval";
import type { PgrReadinessIssue } from "./pgr-readiness";
import type { PgrSignatureState } from "./pgr-signature";

/**
 * Emissão do PGR sem ambiguidade (F8 · P7, U-15/G-19). Só apresentação: a partir de fatos que já
 * existem (assinatura, `published_at`, aprovação derivada dos eventos e a conferência de
 * preenchimento), decide o estado do PGR, o ÚNICO CTA primário do momento e o progresso do
 * editor. Nenhuma regra de emissão, aprovação, assinatura ou publicação muda aqui: os gates
 * continuam no servidor (`assertPgrApprovalCurrent`, `assertPgrPublishable`, `generatePgrDocx`).
 *
 * Ordem do fluxo: Conferir → (aprovação, quando exigida) → Gerar emissão conferida → Assinar →
 * Publicar. Sem aprovação exigida, a geração conferida não é pré-requisito da assinatura (o
 * servidor não exige e não há fato persistido dela): o próximo passo depois da conferência é
 * a assinatura, e a geração conferida fica como ação secundária.
 *
 * Em relação ao hub da empresa (`pgrDocumentState`): assinatura e aprovação seguem a mesma
 * regra. A conferência só existe aqui — com pendência bloqueante, o editor mostra Em
 * conferência (§7.3) e o hub, sem a conferência, mostra Rascunho (revisão P2-5).
 */

/** Fatos da aprovação do PGR que o editor usa (projeção de `getDocumentApprovalAction`). */
export type PgrEmissionApproval = {
  status: ApprovalStatus;
  /** Quem vê pode designar o revisor (administrador). */
  canAssign: boolean;
  /** Quem vê é o revisor designado e pode registrar o parecer. */
  canDecide: boolean;
  /** O PGR tem elaborador registrado (sem ele, qualquer pessoa da equipe corrige). */
  hasAuthor: boolean;
  /** Quem vê é o elaborador registrado (quem corrige o PGR depois de um parecer rejeitado). */
  isAuthor: boolean;
  /** Há emissão final em vigor gerada da versão atual (mesmo snapshot e template). */
  currentIssueUpToDate: boolean;
};

/** Conferência de preenchimento (`getPgrReadinessAction`), só o que o editor lê. */
export type PgrReadinessFacts = {
  ready: boolean;
  blockingCount: number;
  issues: readonly Pick<PgrReadinessIssue, "code" | "severity">[];
};

export type PgrEmissionFacts = {
  signature: PgrSignatureState;
  isPublished: boolean;
  /** `null`: a leitura da aprovação falhou (nunca vira "sem aprovação"). */
  approval: PgrEmissionApproval | null;
  /** `null`: a conferência falhou (nunca vira "sem pendências"). */
  readiness: PgrReadinessFacts | null;
};

export type PgrEmissionStage =
  | "published"
  | "signed"
  | "awaiting_signature"
  | "awaiting_approval"
  | "rejected"
  | "approved"
  | "checking"
  | "draft"
  | "unverified";

export type PgrEmissionAction = "check" | "issue" | "sign" | "publish" | "approval";

/** Destino do CTA: uma aba do editor ou uma página (aprovação em `/pgr/[id]/reviews`). */
export type PgrEmissionTarget = { tab: "documents" | "signature" } | { href: string };

export type PgrEmissionCta = {
  action: PgrEmissionAction;
  label: string;
  target: PgrEmissionTarget;
};

export type PgrEmissionView = {
  stage: PgrEmissionStage;
  /** Estado no vocabulário único (`lifecycle.ts`), com o texto da situação. */
  lifecycle: DocumentLifecycle;
  /** O único CTA primário do estado, só para quem pode executá-lo; `null` quando ninguém aqui age. */
  primary: PgrEmissionCta | null;
  /**
   * Por que pedir assinatura agora seria recusado pelo servidor (aprovação exigida e não vigente),
   * ou `null`. O botão some e o motivo aparece no lugar.
   */
  signatureBlock: string | null;
  /** Por que a geração conferida seria recusada pelo servidor agora, ou `null`. */
  issueBlock: string | null;
};

const SITUATION: Partial<Record<ApprovalStatus, ApprovalSituation>> = {
  awaiting_reviewer: "unassigned",
  awaiting_review: "assigned",
  rejected: "rejected",
  stale: "stale",
};

const APPROVAL_UNVERIFIED = "Não foi possível verificar a aprovação deste PGR agora.";
const READINESS_UNVERIFIED = "Não foi possível conferir o preenchimento agora.";
const APPROVAL_BLOCK =
  "A aprovação deste PGR é exigida e ainda não vale para a versão atual: a assinatura e a emissão conferida esperam o parecer favorável.";

const toTab = (tab: "documents" | "signature") => ({ tab });

function pendingText(count: number): string {
  return count === 1
    ? "1 pendência de preenchimento impede a emissão."
    : `${count} pendências de preenchimento impedem a emissão.`;
}

/** Quem pode agir na aprovação, pela situação (mesma regra do servidor e da trilha). */
function canActOnApproval(
  situation: ApprovalSituation,
  approval: PgrEmissionApproval,
): boolean {
  if (situation === "unassigned") return approval.canAssign;
  // Rejeitado: corrige o elaborador; sem elaborador registrado (dado antigo), a equipe (P4).
  if (situation === "rejected") return approval.hasAuthor ? approval.isAuthor : true;
  return approval.canDecide;
}

/**
 * O pedido de assinatura seria recusado pelo gate da aprovação (`assertPgrApprovalCurrent`)?
 * Vale também com um pedido já aberto: gerar um novo link passa pelo mesmo gate (revisão P2-1).
 * Aprovação ilegível → bloqueia (não se oferece uma ação que talvez o servidor recuse).
 */
function approvalSignatureBlock(approval: PgrEmissionApproval | null): string | null {
  if (approval === null) return APPROVAL_UNVERIFIED;
  return SITUATION[approval.status] ? APPROVAL_BLOCK : null;
}

export function pgrEmissionView(pgrId: string, facts: PgrEmissionFacts): PgrEmissionView {
  const { signature, isPublished, approval, readiness } = facts;
  const signed = pgrSignatureLifecycle(signature, isPublished);
  const none = { signatureBlock: null, issueBlock: null };

  if (signed?.state === "available")
    return { stage: "published", lifecycle: signed, primary: null, ...none };
  if (signed?.state === "signed")
    return {
      stage: "signed",
      lifecycle: { ...signed, detail: "Assinatura registrada; falta publicar o PGR." },
      primary: { action: "publish", label: "Publicar o PGR", target: toTab("signature") },
      ...none,
    };
  if (signed?.state === "awaiting_signature")
    return {
      stage: "awaiting_signature",
      lifecycle: {
        ...signed,
        detail:
          "O responsável técnico assina pelo link enviado; acompanhe na etapa Assinatura.",
      },
      primary: null,
      signatureBlock: approvalSignatureBlock(approval),
      issueBlock: null,
    };

  if (approval === null)
    return {
      stage: "unverified",
      lifecycle: { state: "unverified", detail: APPROVAL_UNVERIFIED },
      primary: null,
      signatureBlock: APPROVAL_UNVERIFIED,
      issueBlock: APPROVAL_UNVERIFIED,
    };

  const situation = SITUATION[approval.status];
  if (situation) {
    const step = pgrApprovalStepFor(situation, approval.hasAuthor);
    const rejected = situation === "rejected";
    return {
      stage: rejected ? "rejected" : "awaiting_approval",
      lifecycle: {
        state: rejected ? "checking" : "awaiting_approval",
        actor: step.actor,
        detail: step.description,
      },
      primary: canActOnApproval(situation, approval)
        ? {
            action: "approval",
            label: rejected ? "Ver os apontamentos do revisor" : step.ctaLabel,
            target: { href: `/pgr/${pgrId}/reviews` },
          }
        : null,
      signatureBlock: APPROVAL_BLOCK,
      issueBlock: APPROVAL_BLOCK,
    };
  }

  const notice = pgrSignatureNotice(signature);
  if (readiness === null)
    return {
      stage: "unverified",
      lifecycle: { state: "unverified", detail: READINESS_UNVERIFIED },
      primary: {
        action: "check",
        label: "Conferir o preenchimento",
        target: toTab("documents"),
      },
      ...none,
    };
  if (!readiness.ready)
    return {
      stage: "checking",
      lifecycle: { state: "checking", detail: pendingText(readiness.blockingCount) },
      primary: {
        action: "check",
        label: "Corrigir as pendências",
        target: toTab("documents"),
      },
      signatureBlock: null,
      issueBlock: pendingText(readiness.blockingCount),
    };

  const sign: PgrEmissionCta = {
    action: "sign",
    label: "Solicitar assinatura",
    target: toTab("signature"),
  };
  if (approval.status === "approved")
    return approval.currentIssueUpToDate
      ? {
          stage: "approved",
          lifecycle: {
            state: "draft",
            detail: notice ?? "Emissão conferida gerada; falta a assinatura.",
          },
          primary: sign,
          ...none,
        }
      : {
          stage: "approved",
          lifecycle: {
            state: "draft",
            detail:
              "Parecer favorável registrado para a versão atual; falta gerar a emissão conferida.",
          },
          primary: {
            action: "issue",
            label: "Gerar emissão conferida",
            target: toTab("documents"),
          },
          ...none,
        };
  return {
    stage: "draft",
    lifecycle: {
      state: "draft",
      detail: notice ?? "Conferência sem pendências; falta a assinatura.",
    },
    primary: sign,
    ...none,
  };
}

// ---------------------------------------------------------------------------------------
// Progresso do editor (G-19): a mesma conta das etapas que a tela mostra
// ---------------------------------------------------------------------------------------

/** Códigos da conferência que pertencem a cada etapa do editor (`checkPgrReadiness`). */
const STEP_CODES = {
  basic: [
    "company_name",
    "company_cnpj",
    "responsible",
    "registration",
    "validity",
    "validity_order",
  ],
  ges: ["no_ges", "process_description", "no_job_roles"],
  consolidated: [
    "no_ges",
    "risk_description",
    "assessment_missing",
    "assessment_pending_validation",
    "ergonomic_pending_validation",
    "assessment_inconsistent",
    "classification_changed",
    "measurement_incomplete",
    "plan_incomplete",
  ],
} as const;

export type PgrProgressStep = keyof typeof STEP_CODES;

/**
 * A etapa está conferida quando a conferência não acusa pendência bloqueante dela. Conferência
 * indisponível → `false` (nunca "concluída" por falta de dado).
 */
export function pgrStepChecked(
  step: PgrProgressStep,
  readiness: PgrReadinessFacts | null,
): boolean {
  if (!readiness) return false;
  const codes: readonly string[] = STEP_CODES[step];
  return !readiness.issues.some(
    (issue) => issue.severity === "blocking" && codes.includes(issue.code),
  );
}

/** Emissão final em vigor gerada da versão atual (mesmo snapshot e template). */
export function hasCurrentIssueForVersion(
  issues: readonly Pick<FinalIssue, "status" | "snapshotSha256" | "templateSha256">[],
  version: { snapshotSha256: string; templateSha256: string },
): boolean {
  return issues.some(
    (issue) =>
      issue.status === "current" &&
      issue.snapshotSha256 === version.snapshotSha256 &&
      issue.templateSha256 === version.templateSha256,
  );
}

/**
 * Tipos de documento do GED que o sistema grava, vinculados ao PGR, a partir de uma geração de
 * PRÉVIA (revisão P2-4). Critério já existente, não inventado:
 * - `"PGR"`: o arquivamento assíncrono (`repositories/pdf-batch.ts`), cujo job chama
 *   `generatePgrDocx` sem `purpose` — o arquivo sai com o aviso de prévia; o próprio
 *   repositório reconhece "o documento do PGR" por esse `docType` + vínculo;
 * - `"PGR — amostra de revisão"`: a amostra enviada ao revisor (`repositories/pgr-document-
 *   reviews.ts`), gerada com `purpose: "preview"`.
 * A emissão final é `"PGR — emissão final"` (`repositories/pgr-document-approvals.ts`) e não
 * entra. Limite conhecido: um anexo enviado à mão com o tipo "PGR" e vinculado ao PGR também é
 * tratado como o documento de prévias — o mesmo que o `pdf-batch` já faz ao versioná-lo.
 */
export const PGR_PREVIEW_DOC_TYPES: readonly string[] = [
  "PGR",
  "PGR — amostra de revisão",
];

export function isPgrPreviewDocument(document: { docType: string }): boolean {
  return PGR_PREVIEW_DOC_TYPES.includes(document.docType);
}
