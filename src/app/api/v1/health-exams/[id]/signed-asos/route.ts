import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { signedAsoFields } from "@/shared/server/medicine/aso-signed-core";
import {
  listSignedAsosForViewer,
  registerSignedAsoForViewer,
} from "@/shared/server/medicine/clinical-interpretation-views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// ASOs assinados do exame, com a cadeia de substituição (NOB-163).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listSignedAsosForViewer(ctx, (await context.params).id),
  );
}

// Registro multipart: `file` (PDF assinado) + origin, previewDocumentId?, signatureMethod,
// verificationReference, signerName, signerRegistration, signerUf, conclusion, signedOn,
// replacesId?, replaceReason?; fluxo B (clínica externa) também docWorkerName, docWorkerCpf,
// docCompanyCnpj, docExamType, docExamDate (como impressos no documento; conferência de 6 campos)
// e, opcionais, as aptidões específicas impressas: docAptitude_height_work, docAptitude_confined_space,
// docAptitude_ionizing_radiation = fit|unfit (NR-7 7.5.19.2; exigidas quando o plano as declara).
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const form = await req.formData();
      const raw = form.get("file");
      return registerSignedAsoForViewer(
        ctx,
        (await context.params).id,
        signedAsoFields(form),
        raw instanceof File ? raw : null,
      );
    },
    { status: 201 },
  );
}
