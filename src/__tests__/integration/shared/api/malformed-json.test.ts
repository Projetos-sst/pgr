/**
 * §16 F7 (Q-07 generalizado): corpo JSON malformado numa rota `restHandler` é erro do cliente
 * (`422 VALIDATION`, "Corpo JSON inválido."), nunca `500`. O Q-07 corrigiu só clínicas, médicos
 * e coordenadores com `readJsonBody`; as demais rotas ainda liam `req.json()` cru e o
 * `SyntaxError` virava "Erro inesperado". O `restHandler` passa a ler o corpo pelo mesmo
 * `readJsonBody`, então a correção vale para todas, sem tocar rota por rota.
 * A amostra cobre domínios diferentes; nenhuma chega ao banco (o corpo falha antes).
 *
 * Revisão (P3): corpo vazio continua sendo JSON inválido nas rotas que exigem corpo; nas duas
 * rotas de assinatura (PGR e OS), cujo POST sempre aceitou ir sem corpo, vazio continua valendo
 * `{}`, mas JSON malformado passa a ser `422` (antes o `.catch(() => ({}))` o engolia). Rotas
 * `formData()` (multipart) não passam pelo leitor de JSON.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { POST as actionPlansPost } from "@/app/api/v1/action-plans/route";
import { POST as epiDeliveriesPost } from "@/app/api/v1/epi-deliveries/route";
import { POST as formControlsPost } from "@/app/api/v1/form-controls/route";
import { POST as pgrSignaturePost } from "@/app/api/v1/pgr/[id]/signature/route";
import { POST as serviceOrderSignaturePost } from "@/app/api/v1/service-orders/[id]/signature/route";
import { POST as vehiclePhotoPost } from "@/app/api/v1/vehicles/photo/route";
import { PUT as incidentPut } from "@/app/api/v1/incidents/[id]/route";
import { POST as incidentsPost } from "@/app/api/v1/incidents/route";
import { POST as riskAuditsPost } from "@/app/api/v1/risk-audits/route";
import { POST as workPermitsPost } from "@/app/api/v1/work-permits/route";

import { adminClient, applyMigrations } from "../../_helpers/db";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const ID = "00000000-0000-4000-8000-000000000001";

const DEV_HEADERS = {
  "x-dev-tenant": "org_a",
  "x-dev-user": "malformed-json-owner",
  "x-dev-role": "owner",
};

function withBody(path: string, body: string | null, method = "POST") {
  return new NextRequest(`http://localhost/api/v1/${path}`, {
    method,
    ...(body === null ? {} : { body }),
    headers: { "content-type": "application/json", ...DEV_HEADERS },
  });
}
const broken = (path: string, method = "POST") =>
  withBody(path, "{ isto não é JSON", method);
const params = { params: Promise.resolve({ id: ID }) };

(shouldRun ? describe : describe.skip)(
  "REST: JSON malformado → 422 em toda rota do restHandler",
  () => {
    const oldEnv = { ...process.env };
    let admin: ReturnType<typeof postgres>;
    beforeAll(async () => {
      // As rotas de assinatura chegam ao banco (procuram o documento): schema aplicado.
      admin = adminClient();
      await applyMigrations(admin);
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
    });
    afterAll(async () => {
      process.env = oldEnv;
      await admin?.end({ timeout: 5 });
    });

    it.each([
      ["POST /incidents", () => incidentsPost(broken("incidents"))],
      [
        "PUT /incidents/{id}",
        () =>
          incidentPut(broken(`incidents/${ID}`, "PUT"), {
            params: Promise.resolve({ id: ID }),
          }),
      ],
      ["POST /action-plans", () => actionPlansPost(broken("action-plans"))],
      ["POST /risk-audits", () => riskAuditsPost(broken("risk-audits"))],
      ["POST /form-controls", () => formControlsPost(broken("form-controls"))],
      ["POST /epi-deliveries", () => epiDeliveriesPost(broken("epi-deliveries"))],
      ["POST /work-permits", () => workPermitsPost(broken("work-permits"))],
      [
        "POST /pgr/{id}/signature",
        () => pgrSignaturePost(broken(`pgr/${ID}/signature`), params),
      ],
      [
        "POST /service-orders/{id}/signature",
        () => serviceOrderSignaturePost(broken(`service-orders/${ID}/signature`), params),
      ],
    ])("%s", async (_name, call) => {
      const res = await call();
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({
        error: { code: "VALIDATION", message: "Corpo JSON inválido." },
      });
    });

    it("JSON válido continua chegando ao handler (a validação do schema responde)", async () => {
      const res = await incidentsPost(
        new NextRequest("http://localhost/api/v1/incidents", {
          method: "POST",
          body: JSON.stringify({}),
          headers: {
            "content-type": "application/json",
            "x-dev-tenant": "org_a",
            "x-dev-user": "malformed-json-owner",
            "x-dev-role": "owner",
          },
        }),
      );
      expect(res.status).toBe(422);
      const body = await res.json();
      expect(body.error.code).toBe("VALIDATION");
      expect(body.error.message).not.toBe("Corpo JSON inválido.");
    });

    it("corpo vazio numa rota que exige corpo → 422 'Corpo JSON inválido.'", async () => {
      for (const body of ["", null]) {
        const res = await incidentsPost(withBody("incidents", body));
        expect(res.status).toBe(422);
        expect((await res.json()).error.message).toBe("Corpo JSON inválido.");
      }
    });

    it.each([
      [
        "PGR",
        (b: string | null) =>
          pgrSignaturePost(withBody(`pgr/${ID}/signature`, b), params),
      ],
      [
        "OS",
        (b: string | null) =>
          serviceOrderSignaturePost(
            withBody(`service-orders/${ID}/signature`, b),
            params,
          ),
      ],
    ])(
      "assinatura (%s): POST sem corpo continua aceito (chega ao documento → 404)",
      async (_n, call) => {
        for (const body of ["", "  ", null]) {
          const res = await call(body);
          expect(res.status).toBe(404);
        }
        // Campo desconhecido continua recusado pelo schema `.strict()`.
        const extra = await call(JSON.stringify({ intruso: 1 }));
        expect(extra.status).toBe(422);
        expect((await extra.json()).error.message).not.toBe("Corpo JSON inválido.");
      },
    );

    it("multipart: rota formData() continua lendo o formulário (não passa pelo leitor de JSON)", async () => {
      const form = new FormData();
      form.set("outro", "campo");
      const res = await vehiclePhotoPost(
        new NextRequest("http://localhost/api/v1/vehicles/photo", {
          method: "POST",
          body: form,
          headers: DEV_HEADERS,
        }),
      );
      // Formulário lido: falta o arquivo → a validação da rota responde (não "JSON inválido").
      expect(res.status).toBe(422);
      expect((await res.json()).error.message).toBe("Selecione uma imagem.");
    });
  },
);
