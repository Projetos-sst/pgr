import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  clinicalPendenciesForViewer,
  procedureRowsForViewer,
  withoutInterpretation,
} from "@/shared/domains/medicine/procedure-interpretation-privacy";

import {
  addProcedure,
  canInterpretProcedureResults,
  listProcedures,
  setProcedureResultStatus,
} from "./aso-core";
import {
  listSignedAsos,
  previewExternalConference,
  registerSignedAso,
} from "./aso-signed-core";

/**
 * Fronteira única (Server Action e REST) das leituras e respostas que carregam a interpretação
 * individual do complementar (NOB-110, P2-01 reclassificado P1; regra em
 * `procedure-interpretation-privacy.ts`). Os núcleos continuam com o dado completo para as contas
 * internas (conferência, carimbo, S-2220); o que sai para a conta da sessão passa por aqui. Quem é
 * clínico para o exame é decidido no servidor, pela mesma regra de quem registra a interpretação.
 */
const clinicalViewer = (ctx: TenantContext, examId: string) =>
  canInterpretProcedureResults(ctx, examId);

export async function listProceduresForViewer(ctx: TenantContext, examId: string) {
  const rows = await listProcedures(ctx, examId);
  return procedureRowsForViewer(rows, await clinicalViewer(ctx, examId));
}

export async function addProcedureForViewer(
  ctx: TenantContext,
  examId: string,
  input: unknown,
) {
  const row = await addProcedure(ctx, examId, input);
  return (await clinicalViewer(ctx, examId)) ? row : withoutInterpretation(row);
}

export async function setProcedureResultStatusForViewer(
  ctx: TenantContext,
  examId: string,
  procedureId: string,
  input: unknown,
) {
  const row = await setProcedureResultStatus(ctx, examId, procedureId, input);
  return (await clinicalViewer(ctx, examId)) ? row : withoutInterpretation(row);
}

type WithPendencies = {
  clinicalPendencies: Parameters<typeof clinicalPendenciesForViewer>[0];
};

function signedForViewer<T extends WithPendencies>(item: T, clinical: boolean): T {
  return {
    ...item,
    clinicalPendencies: clinicalPendenciesForViewer(item.clinicalPendencies, clinical),
  };
}

export async function listSignedAsosForViewer(ctx: TenantContext, examId: string) {
  const items = await listSignedAsos(ctx, examId);
  const clinical = await clinicalViewer(ctx, examId);
  return items.map((item) => signedForViewer(item, clinical));
}

export async function registerSignedAsoForViewer(
  ctx: TenantContext,
  examId: string,
  fields: unknown,
  file: File | null,
) {
  const item = await registerSignedAso(ctx, examId, fields, file);
  return signedForViewer(item, await clinicalViewer(ctx, examId));
}

export async function previewExternalConferenceForViewer(
  ctx: TenantContext,
  examId: string,
  input: unknown,
) {
  const preview = await previewExternalConference(ctx, examId, input);
  const clinical = await clinicalViewer(ctx, examId);
  return {
    ...preview,
    divergences: clinicalPendenciesForViewer(preview.divergences, clinical),
  };
}
