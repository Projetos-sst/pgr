"use server";

import { revalidatePath } from "next/cache";

import { NotFoundError } from "@/shared/errors/not-found-error";
import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";
import {
  createSignatureRequestSchema,
  signManuallySchema,
  type CreateSignatureRequestInput,
  type SignManuallyInput,
} from "@/shared/domains/signatures/schemas";
import { isExpired } from "@/shared/domains/signatures/token";
import type { SignatureStatusView } from "@/shared/domains/signatures/types";
import { createSignatureRequestCore } from "@/shared/server/signatures/create-request-core";
import { assertSignatureTargetVisible } from "@/shared/server/signatures/target-guard";
import * as repo from "@/shared/db/repositories/signature-requests";

const BASE_PATH = "/signatures";

export type CreateSignatureRequestResult = {
  requestId: string;
  publicUrl: string;
  qrCodeDataUrl: string;
};

export async function createSignatureRequest(
  input: CreateSignatureRequestInput,
): Promise<ActionResult<CreateSignatureRequestResult>> {
  return officeAction(
    "signatures.create",
    async (ctx) => {
      const data = createSignatureRequestSchema.parse(input);
      await assertSignatureTargetVisible(ctx.tenantId, data.targetType, data.targetId);
      // Cota, token, hash, TTL, persistência e URL vivem no núcleo compartilhado (regra única).
      const result = await createSignatureRequestCore(ctx, {
        targetType: data.targetType,
        targetId: data.targetId,
        payload: data.payload,
        ttlSeconds: data.ttlSeconds,
      });
      revalidatePath(BASE_PATH);
      return result;
    },
    { audit: true },
  );
}

export type SignatureStatusResult = {
  status: SignatureStatusView;
  signedAt?: string;
};

export async function getSignatureStatus(
  requestId: string,
): Promise<ActionResult<SignatureStatusResult>> {
  return officeAction("signatures.get_status", async ({ tenantId }) => {
    const row = await repo.getRequestStatusById(tenantId, requestId);
    if (!row) throw new NotFoundError();
    await assertSignatureTargetVisible(tenantId, row.targetType, row.targetId);
    const status: SignatureStatusView = isExpired(row.expiresAt, row.status)
      ? "expired"
      : row.status;
    return { status, signedAt: row.signedAt?.toISOString() };
  });
}

export async function signManually(
  requestId: string,
  input: SignManuallyInput,
): Promise<ActionResult<void>> {
  return officeAction(
    "signatures.sign_manually",
    async ({ tenantId }) => {
      const data = signManuallySchema.parse(input);
      // O alvo vem da solicitação gravada, nunca do cliente: OS fora do escopo → 404.
      const target = await repo.getRequestStatusById(tenantId, requestId);
      if (!target) throw new NotFoundError();
      await assertSignatureTargetVisible(tenantId, target.targetType, target.targetId);
      const done = await repo.signManually(tenantId, {
        requestId,
        signerName: data.signerName,
      });
      if (!done) throw new NotFoundError();
      revalidatePath(BASE_PATH);
    },
    { audit: true },
  );
}
