/**
 * NOB-110 (F6c1): o recibo de entrega do resultado (NR-7 7.5.19.3) passa à v2, com o tipo e o número
 * da inscrição da empresa (CNPJ ou CAEPF). O recibo v1 ARQUIVADO mantém o mesmo hash e a mesma
 * renderização: valores medidos antes da mudança (topo da F6b, 7b99d956). Fictício.
 */
import { createHash } from "node:crypto";

import {
  resultReceiptContentHash,
  type ResultReceiptContent,
} from "@/shared/domains/medicine/result-receipt-content";
import { buildResultReceiptHtml } from "@/shared/domains/medicine/result-receipt-template";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const options = { contentSha256: "b".repeat(64), recordedAt: "2026-11-03T14:00:00.000Z" };

const archivedV1 = {
  schemaVersion: 1,
  worker: { fullName: "Pessoa Fictícia", cpf: "00000000191" },
  company: { razaoSocial: "Empresa Fictícia Ltda", cnpj: "11222333000181" },
  procedure: {
    code: "0281",
    name: "Audiometria tonal ocupacional",
    performedAt: "2026-10-18",
  },
  delivery: {
    occurredAt: "2026-11-03T13:30:00.000Z",
    method: "in_person",
    methodLabel: "Entrega presencial",
    channelDescription: null,
    deliveredByKind: "staff",
    deliveredByKindLabel: "Equipe",
    deliveredByName: "Atendente Fictícia",
  },
  statement: "Recebi o resultado do exame acima.",
  normativeReference: "NR-7, item 7.5.19.3",
};

describe("recibo de resultado v1 arquivado (F6c1)", () => {
  it("mesmo hash de conteúdo e mesma renderização", () => {
    const measured = {
      content: resultReceiptContentHash(archivedV1 as unknown as ResultReceiptContent),
      html: sha256(buildResultReceiptHtml(archivedV1 as never, options)),
    };
    // eslint-disable-next-line no-console
    if (process.env.ASO_HASH_DUMP) console.log("receipt", JSON.stringify(measured));
    expect(measured).toEqual({
      content: "622d9dca211c48d023da9d45eae0def33341bed0fa0b122cb81ae89068f34c56",
      html: "775050a27bc9dd955fd8b418b3d3522ec716fdb90d49ca3bf1f5c69d76021714",
    });
  });
});
