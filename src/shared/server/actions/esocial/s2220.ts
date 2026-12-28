"use server";

import { revalidatePath } from "next/cache";

import {
  generateS2220FromSignedAso,
  getS2220ForSignedAso,
  type S2220Draft,
  type S2220Generation,
} from "@/shared/server/esocial/s2220-core";
import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";

/**
 * S-2220 a partir do ASO assinado vigente (NOB-140): gera o XML, valida no XSD oficial e grava o
 * rascunho. Sem assinatura e sem transmissão. Equipe do escritório (obrigação do empregador); o
 * acesso ao ASO segue o módulo de Medicina da empresa (RLS).
 */
export async function generateS2220FromSignedAsoAction(
  examId: string,
  signedId: string,
  input: unknown = {},
): Promise<ActionResult<S2220Generation>> {
  return officeAction(
    "esocial.s2220.generate",
    async (ctx) => {
      const result = await generateS2220FromSignedAso(ctx, examId, signedId, input);
      revalidatePath(`/health-exams/${examId}/aso`);
      revalidatePath("/esocial");
      return result;
    },
    { audit: true },
  );
}

export async function getS2220ForSignedAsoAction(
  examId: string,
  signedId: string,
): Promise<ActionResult<S2220Draft | null>> {
  return officeAction("esocial.s2220.get", (ctx) =>
    getS2220ForSignedAso(ctx, examId, signedId),
  );
}
