import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import {
  generateS2220FromSignedAso,
  getS2220ForSignedAso,
} from "@/shared/server/esocial/s2220-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; signedId: string }> };

// S-2220 atual do ASO assinado (rascunho ou evento já em outra situação), como gravado; `null` sem
// evento (NOB-140). Rascunho que o ASO de hoje não geraria (desatualizado, não efetivo,
// substituído) sai com `stale: true` e os motivos em `staleReasons` (NOB-110, A2).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, signedId } = await context.params;
    return getS2220ForSignedAso(ctx, id, signedId);
  });
}

// Gera o S-2220 do ASO assinado vigente, valida no XSD e grava o rascunho (idempotente por ASO).
// Corpo opcional: { audiometryOrders: [{ procedureId, order: "initial" | "sequential" }] }.
// SEM assinatura e SEM transmissão ao eSocial. Pendência de elegibilidade ou de dado → 422.
export function POST(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, signedId } = await context.params;
    const text = await req.text();
    let body: unknown = undefined;
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text; // JSON inválido: o schema recusa (422), nunca vira corpo vazio.
      }
    }
    return generateS2220FromSignedAso(ctx, id, signedId, body);
  });
}
