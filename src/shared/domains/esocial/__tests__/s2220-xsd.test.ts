/**
 * @jest-environment node
 */
import { buildS2220FromSignedAso } from "../s2220";
import { selectS2220Schema } from "../s2220-schema";
import { validateS2220Xml } from "@/shared/integrations/esocial/s2220-xsd";

import { AUDIOMETRY_ID, GENERIC_ID, s2220Source } from "./s2220-fixtures";

const pkg = selectS2220Schema("2026-12-10")!;

function completeXml(): string {
  const result = buildS2220FromSignedAso(
    s2220Source({
      environment: "production",
      procedures: [
        {
          id: AUDIOMETRY_ID,
          procedureCode: "0281",
          otherDescription: null,
          performedAt: "2026-11-28",
        },
        {
          id: GENERIC_ID,
          procedureCode: "9999",
          otherDescription: "Teste de acuidade cromática",
          performedAt: "2026-12-02",
        },
      ],
      audiometryOrders: [{ procedureId: AUDIOMETRY_ID, order: "initial" }],
      coordinator: {
        kind: "in_force",
        name: "Carla Exemplo Coordenadora",
        crm: "98765",
        uf: "RJ",
      },
    }),
  );
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.xml;
}

describe("validateS2220Xml (XSD oficial vendorizado, sem assinatura)", () => {
  it("exemplo fictício completo passa", async () => {
    await expect(validateS2220Xml(completeXml(), pkg)).resolves.toEqual([]);
  });

  it("XML quebrado devolve os erros do XSD", async () => {
    const broken = completeXml()
      .replace("<tpExameOcup>1</tpExameOcup>", "<tpExameOcup>7</tpExameOcup>")
      .replace(/<medico>.*<\/medico>/, "");
    const problems = await validateS2220Xml(broken, pkg);
    expect(problems.length).toBeGreaterThanOrEqual(2);
    expect(problems.some((p) => p.message.startsWith("Element 'tpExameOcup'"))).toBe(
      true,
    );
    // Sem `medico`, o `aso` termina onde o XSD ainda espera exame ou médico.
    expect(
      problems.some((p) => p.message.startsWith("Element 'aso': Missing child element")),
    ).toBe(true);
    expect(problems.every((p) => p.code.startsWith("xsd."))).toBe(true);
  });
});
