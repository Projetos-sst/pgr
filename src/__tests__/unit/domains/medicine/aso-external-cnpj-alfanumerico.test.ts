/**
 * NOB-110 (§13, resíduo 14): CNPJ alfanumérico (IN RFB 2.229/2024) no ASO de clínica externa
 * (fluxo B). O número do documento é normalizado sem perder as letras: comparar só os dígitos
 * apagava a diferença entre duas empresas e recusava o CNPJ alfanumérico como "14 dígitos".
 * Empresa com CNPJ numérico e com CAEPF seguem como antes. Fictício.
 */
import {
  externalAsoDivergences,
  externalDocFieldsSchema,
  formatCnpj,
  type ExternalAsoDocFacts,
  type ExternalAsoExamFacts,
} from "@/shared/domains/medicine/aso-external-conference";

const exam: ExternalAsoExamFacts = {
  workerName: "Trabalhadora Fictícia",
  workerCpf: "123.456.789-01",
  companyCnpj: "12ABC34501DE35",
  examType: "periodic",
  performedAt: "2026-10-20",
  aptitude: "fit",
  examiner: { name: "Dra. Clínica Externa", crm: "88.001", uf: "PI" },
};
const doc: ExternalAsoDocFacts = {
  workerName: "trabalhadora ficticia",
  workerCpf: "12345678901",
  companyCnpj: "12.abc.345/01de-35",
  examType: "periodic",
  examDate: "2026-10-20",
  signerName: "Dra. Clínica Externa",
  signerRegistration: "88001",
  signerUf: "PI",
  conclusion: "fit",
};
const companyField = (d: ExternalAsoDocFacts, e: ExternalAsoExamFacts) =>
  externalAsoDivergences(d, e).filter((x) => x.field === "companyCnpj");

describe("ASO externo com CNPJ alfanumérico", () => {
  it("mesmo CNPJ alfanumérico (máscara e minúsculas toleradas): sem divergência", () => {
    expect(companyField(doc, exam)).toEqual([]);
  });

  it("letras diferentes com os mesmos dígitos: diverge (não compara só os dígitos)", () => {
    const other = { ...doc, companyCnpj: "12.XYZ.345/01DE-35" };
    expect(companyField(other, exam)).toEqual([
      expect.objectContaining({
        expected: "12.ABC.345/01DE-35",
        found: "12.XYZ.345/01DE-35",
      }),
    ]);
  });

  it("formata o CNPJ alfanumérico com as letras", () => {
    expect(formatCnpj("12abc34501de35")).toBe("12.ABC.345/01DE-35");
    expect(formatCnpj("11222333000181")).toBe("11.222.333/0001-81");
  });

  it("o campo do documento aceita o CNPJ alfanumérico e o guarda sem máscara, em maiúsculas", () => {
    expect(
      externalDocFieldsSchema.parse({ docCompanyCnpj: "12.abc.345/01de-35" })
        .docCompanyCnpj,
    ).toBe("12ABC34501DE35");
    // Numérico e CAEPF (14 dígitos) como antes.
    expect(
      externalDocFieldsSchema.parse({ docCompanyCnpj: "11.222.333/0001-81" })
        .docCompanyCnpj,
    ).toBe("11222333000181");
    // Dígitos verificadores são sempre numéricos; tamanho errado é recusado.
    expect(
      externalDocFieldsSchema.safeParse({ docCompanyCnpj: "12ABC34501DEXY" }).success,
    ).toBe(false);
    expect(externalDocFieldsSchema.safeParse({ docCompanyCnpj: "12ABC" }).success).toBe(
      false,
    );
  });
});
