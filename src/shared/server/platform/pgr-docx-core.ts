import "server-only";

import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

import { listApprovalEvents } from "@/shared/db/repositories/pgr-document-approvals";
import {
  getPgrDocumentSource,
  type PgrFrozenVersionMeta,
} from "@/shared/db/repositories/pgr-frozen-versions";
import type { PgrGenerationSnapshot } from "@/shared/db/repositories/pgr-generation-snapshot";
import { pgrSnapshotHash } from "@/shared/domains/pgr/pgr-docx/snapshot-hash";
import {
  deriveApprovalState,
  finalIssueBlock,
  type ApprovalEvent,
} from "@/shared/domains/pgr/document-approval";
import { checkPgrReadiness } from "@/shared/domains/pgr/pgr-readiness";
import { getPgrById } from "@/shared/db/repositories/pgr";
import { pgrReadinessLinks } from "@/shared/server/pgr/pgr-readiness-core";
import { pgrDocxTextsSha256 } from "@/shared/domains/pgr/pgr-docx/texts-hash";
import {
  mergeOverrides,
  type PgrDocxStoredOverrides,
} from "@/shared/domains/pgr/pgr-docx/text-overrides";
import { ValidationError } from "@/shared/errors/validation-error";
import { buildPgrDocxData } from "@/shared/domains/pgr/pgr-docx/build-data";
import { buildPgrDocxContent } from "@/shared/domains/pgr/pgr-docx/from-consolidated";
import { markPreviewOnEveryPage } from "@/shared/domains/pgr/pgr-docx/preview-marking";
import type { PgrDocxFormat } from "@/shared/domains/pgr/pgr-docx/request";
import {
  PGR_DOCX_LOGO_PLACEHOLDER,
  PGR_DOCX_TEMPLATE_FILE,
} from "@/shared/domains/pgr/pgr-docx/template-file";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReportUnavailableError } from "@/shared/errors/report-unavailable-error";
import { assertPgrEmissionAllowed } from "@/shared/server/commercial/emission-gate";
import { renderDocxTemplate } from "@/shared/integrations/docx/template-engine";
import { getGoogleDocsConfig } from "@/shared/integrations/google/config";
import {
  convertDocxWithGoogle,
  createGoogleDocsClient,
  DOCX_MIME,
} from "@/shared/integrations/google/drive-docs";
import { docxToPdf } from "@/shared/integrations/pdf/gotenberg";
import { downloadCompanyLogo } from "@/shared/integrations/storage/company-logo-storage";
import { slugifyFileName } from "@/shared/integrations/storage/documents-storage";

/**
 * PGR em DOCX/PDF a partir do template (`templates/pgr/pgr-template.docx`):
 *
 *   consolidado + extras (banco, `withOrg`) → `buildPgrDocxContent` → `buildPgrDocxData`
 *   (+ semi-fixos alterados) → docxtemplater (+ logo da empresa) → DOCX
 *   → PDF pelo provedor (`PGR_DOCX_PDF_PROVIDER`: `gotenberg` padrão | `google`).
 *
 * PGR inexistente/cross-tenant → NOT_FOUND; template/provedor ausente ou falho →
 * REPORT_UNAVAILABLE (503), sem vazar detalhe do provedor.
 */

export type PgrDocxPdfProvider = "gotenberg" | "google";

export type GeneratedPgrDocx = {
  /** Internal audit data; binary routes never serialize this snapshot to headers. */
  reviewSnapshot?: PgrGenerationSnapshot;
  /** Versão congelada usada (PGR assinado ou publicado); `null` = dados atuais (prévia). */
  frozenVersion?: PgrFrozenVersionMeta | null;
  fileName: string;
  /** Nome legível do documento ("PGR — Empresa — Obra"), p/ o GED. */
  title: string;
  contentType: string;
  file: Buffer;
  review?: FinalIssueReview;
  /** Tags do template sem valor no dado (saíram vazias) — diagnóstico, não erro. */
  missingTags: string[];
  /** Technical identifiers for this export, not a signature or technical approval. */
  provenance: {
    pgrId: string;
    generatedAt: string;
    templateSha256: string;
    textsSha256: string;
    sourceSha256: string;
    snapshotSha256?: string;
    fileSha256: string;
  };
};

export type FinalIssueReview = { assignment: ApprovalEvent; decision: ApprovalEvent };

export type GeneratePgrDocxOptions = {
  purpose?: "preview" | "issue";
  expectedSourceSha256?: string;
  format?: PgrDocxFormat;
  overrides?: PgrDocxStoredOverrides;
};

export function getPgrDocxPdfProvider(): PgrDocxPdfProvider {
  return process.env.PGR_DOCX_PDF_PROVIDER?.trim().toLowerCase() === "google"
    ? "google"
    : "gotenberg";
}

/** "02/10/2026 09:30" no fuso do negócio (rodapé "Emitido em"). */
export function emittedAtInSaoPaulo(date = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

/**
 * `pgr-<empresa>-<obra>-<aaaa-mm-dd>` (sem extensão). Passa pelo `slugifyFileName` COM
 * extensão — sem ela um "S.A." no nome viraria a "extensão" do arquivo.
 */
export function pgrDocxBaseName(
  pgr: { companyName: string; workUnitName: string | null },
  emittedAt: string,
): string {
  const date = emittedAt.slice(0, 10).split("/").reverse().join("-");
  const parts = ["pgr", pgr.companyName, pgr.workUnitName, date].filter(
    (part): part is string => Boolean(part && part.trim()),
  );
  return slugifyFileName(`${parts.join(" ")}.docx`).replace(/\.docx$/, "");
}

/** "PGR — Empresa — Obra" (nome do documento no GED). */
export function pgrDocxTitle(pgr: {
  companyName: string;
  workUnitName: string | null;
}): string {
  return ["PGR", pgr.companyName, pgr.workUnitName]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(" — ");
}

let templateCache: Promise<Buffer> | null = null;

/**
 * Lido do disco uma vez por processo. `turbopackIgnore`: sem ele o bundler rastreia o
 * projeto inteiro; o arquivo entra no deploy pelo `outputFileTracingIncludes` do
 * `next.config.ts`.
 */
function loadTemplate(): Promise<Buffer> {
  const file = path.join(/*turbopackIgnore: true*/ process.cwd(), PGR_DOCX_TEMPLATE_FILE);
  templateCache ??= readFile(file).catch((error: unknown) => {
    templateCache = null;
    throw error;
  });
  return templateCache;
}

export async function pgrDocxTemplateSha256(): Promise<string> {
  const template = await loadTemplate().catch(() => {
    throw new ReportUnavailableError();
  });
  return createHash("sha256").update(template).digest("hex");
}

async function finalIssueReview(
  orgId: string,
  pgrId: string,
  snapshotSha256: string,
): Promise<FinalIssueReview | undefined> {
  const events = await listApprovalEvents(orgId, pgrId);
  if (events.length === 0) return undefined;
  const state = deriveApprovalState(events, {
    snapshotSha256,
    templateSha256: await pgrDocxTemplateSha256(),
  });
  const block = finalIssueBlock(state);
  if (block) throw new ValidationError(block);
  return state.status === "approved" ? state : undefined;
}

const FROZEN_REASON_TEXT = {
  signed: "na assinatura",
  published: "na publicação",
} as const;

/**
 * Aviso do documento gerado da versão congelada. Nunca diz "prévia": é o PGR emitido. A versão
 * registrada depois do fato (PGR travado antes do congelamento automático) diz isso.
 */
export function frozenNotice(version: PgrFrozenVersionMeta): string {
  const when = emittedAtInSaoPaulo(version.frozenAt);
  const code = version.snapshotSha256.slice(0, 12);
  if (version.reason === "backfill")
    return `Versão ${version.versionNumber} do PGR registrada em ${when} a partir dos dados vigentes nessa data: este PGR foi assinado ou publicado antes do congelamento automático das versões. Código da versão: ${code}.`;
  return `Documento da versão ${version.versionNumber} do PGR, congelada em ${when} ${FROZEN_REASON_TEXT[version.reason]}. Alterações posteriores no cadastro não fazem parte desta versão. Código da versão: ${code}.`;
}

function issueNotice(review: FinalIssueReview | undefined): string {
  if (!review)
    return "Documento gerado após conferência de preenchimento. A geração não substitui revisão técnica ou assinatura.";
  const { assignment, decision } = review;
  const reviewer = assignment.reviewerIdentity
    ? `${assignment.reviewerIdentity.fullName} (${assignment.reviewerIdentity.profession})`
    : assignment.reviewerUserId;
  return `Documento emitido após conferência de preenchimento e revisão de ${reviewer}, com parecer favorável em ${emittedAtInSaoPaulo(decision.createdAt)}. A emissão não substitui a assinatura.`;
}

async function toPdf(docx: Buffer, fileName: string): Promise<Buffer> {
  if (getPgrDocxPdfProvider() === "gotenberg") return docxToPdf(docx, fileName);
  const config = getGoogleDocsConfig();
  if (!config) throw new ReportUnavailableError();
  try {
    return await convertDocxWithGoogle(createGoogleDocsClient(config), docx, fileName);
  } catch {
    throw new ReportUnavailableError();
  }
}

export async function generatePgrDocx(
  orgId: string,
  pgrId: string,
  options: GeneratePgrDocxOptions = {},
): Promise<GeneratedPgrDocx> {
  // PGR assinado ou publicado: a fonte é a versão congelada, nunca os dados atuais.
  const source = await getPgrDocumentSource(orgId, pgrId);
  if (!source) throw new NotFoundError();
  const { snapshot, frozen } = source;
  const { consolidated, extras, methodology, textVersion } = snapshot;
  const adHoc = mergeOverrides(null, options.overrides);
  if (options.purpose === "issue" && Object.keys(adHoc).length > 0)
    throw new ValidationError(
      "A emissão final usa os textos salvos no PGR. Salve a alteração de texto antes de emitir.",
    );
  if (frozen && Object.keys(adHoc).length > 0)
    throw new ValidationError(
      "PGR assinado ou publicado: o documento sai da versão congelada e os textos não podem ser alterados.",
    );
  const overrides = mergeOverrides(textVersion?.overrides, adHoc);
  if (options.purpose === "issue") {
    await assertPgrEmissionAllowed({ orgId, pgrId });
    const head = await getPgrById(orgId, pgrId);
    const readiness = checkPgrReadiness(
      consolidated,
      extras,
      methodology.classificationBands,
      await pgrReadinessLinks(orgId, pgrId, head?.companyId ?? null),
    );
    if (
      !options.expectedSourceSha256 ||
      options.expectedSourceSha256 !== pgrSnapshotHash(snapshot)
    )
      throw new ValidationError(
        "Os dados mudaram ou ainda não foram conferidos. Atualize a conferência antes de emitir.",
      );
    if (!readiness.ready)
      throw new ValidationError(
        `Há ${readiness.blockingCount} pendência(s) de preenchimento. Confira o diagnóstico antes de emitir.`,
      );
  }
  const review =
    options.purpose === "issue"
      ? await finalIssueReview(orgId, pgrId, pgrSnapshotHash(snapshot))
      : undefined;

  const generatedAt = new Date();
  // A data de emissão impressa do PGR travado é a do congelamento (a mesma em todo download).
  const emittedAt = emittedAtInSaoPaulo(frozen?.frozenAt ?? generatedAt);
  const content = buildPgrDocxContent(consolidated, extras, {
    emittedAt,
    classificationBands: methodology.classificationBands,
  });
  const preview = options.purpose !== "issue" && !frozen;
  content.emissionNotice =
    options.purpose === "issue"
      ? issueNotice(review)
      : frozen
        ? frozenNotice(frozen)
        : "PRÉVIA PARA CONFERÊNCIA — não representa documento revisado ou assinado.";
  const filled = buildPgrDocxData(content, { overrides });
  const data = preview ? markPreviewOnEveryPage(filled) : filled;

  let template: Buffer;
  try {
    template = await loadTemplate();
  } catch {
    throw new ReportUnavailableError();
  }
  // `logoPath` veio da leitura `withOrg` deste tenant — o objeto é dele.
  const logo = extras.company.logoPath
    ? await downloadCompanyLogo(extras.company.logoPath)
    : null;
  const { buffer, missingTags } = renderDocxTemplate(template, data, {
    images: { [PGR_DOCX_LOGO_PLACEHOLDER]: logo },
  });
  if (options.purpose === "issue" && missingTags.length)
    throw new ValidationError(
      "O modelo contém campos sem preenchimento. Revise o mapeamento antes de emitir.",
    );

  const baseName = pgrDocxBaseName(consolidated.pgr, emittedAt);
  const title = pgrDocxTitle(consolidated.pgr);
  const pdf = options.format === "pdf";
  const file = pdf ? await toPdf(buffer, `${baseName}.docx`) : buffer;
  const sha256 = (value: Buffer | string) =>
    createHash("sha256").update(value).digest("hex");
  return {
    reviewSnapshot: snapshot,
    frozenVersion: frozen,
    review,
    fileName: `${baseName}.${pdf ? "pdf" : "docx"}`,
    title,
    contentType: pdf ? "application/pdf" : DOCX_MIME,
    file,
    missingTags,
    provenance: {
      pgrId,
      generatedAt: generatedAt.toISOString(),
      templateSha256: sha256(template),
      textsSha256: pgrDocxTextsSha256(overrides),
      snapshotSha256: pgrSnapshotHash(snapshot),
      // Hash exactly the input snapshot used by this generation, without emitting it.
      // Database readers share a repeatable-read snapshot; logo bytes/overrides are also identified.
      sourceSha256: sha256(
        JSON.stringify({
          pgrId,
          consolidated,
          extras,
          classificationBands: methodology.classificationBands,
          overrides: options.overrides ?? null,
          textVersionId: textVersion?.id,
          logoSha256: logo ? sha256(logo) : null,
        }),
      ),
      fileSha256: sha256(file),
    },
  };
}
