import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { externalConferenceExam } from "@/shared/server/medicine/aso-signed-core";
import { previewExternalConferenceForViewer } from "@/shared/server/medicine/clinical-interpretation-views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Dados do exame para comparar com o ASO da clínica externa (CPF mascarado) (NOB-163, P4).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    externalConferenceExam(ctx, (await context.params).id),
  );
}

// Conferência prévia de 6 campos, sem gravar ({ docWorkerName*, docWorkerCpf*, docCompanyCnpj*,
// docExamType*, docExamDate*, signerName, signerRegistration, signerUf, conclusion* }): devolve as
// divergências (cadastro bloqueia; clínica exige liberação do coordenador).
export function POST(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    previewExternalConferenceForViewer(
      ctx,
      (await context.params).id,
      await readJsonBody(req),
    ),
  );
}
