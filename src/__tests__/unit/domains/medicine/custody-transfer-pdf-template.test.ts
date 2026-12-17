/**
 * §13, resíduo 8 (NOB-110): HTML do PDF do termo de transferência de prontuários (NR-7 7.6.1.2).
 * Só os dados do termo (partes, data, contagens, situação); nunca a lista nominal, as notas dos
 * eventos ou qualquer dado clínico de trabalhador. Dados fictícios.
 */
import type { CustodyTransferView } from "@/shared/domains/medicine/custody-transfer";
import {
  buildCustodyTransferPdfHtml,
  custodyTransferPdfFileName,
  type CustodyTransferPdfInput,
} from "@/shared/domains/medicine/custody-transfer-pdf-template";

/** A view traz a nota do evento; o template recebe e não a imprime. */
const fullEvents: CustodyTransferView["events"] = [
  {
    kind: "accepted_with_reservations",
    label: "Aceito com ressalvas",
    note: "Faltou a ficha de Fulano Fictício, audiometria alterada.",
    recordedAt: "2026-12-02T15:30:00.000Z",
  },
];

const base: CustodyTransferPdfInput = {
  company: {
    razaoSocial: "Empresa Fictícia & Cia",
    cnpj: "12ABC34501DE35",
    registrationType: "cnpj",
    caepf: null,
  },
  transfer: {
    id: "aaaaaaaa-0000-4000-8000-0000000000f1",
    fromMedicoName: "Dra. Anterior Fictícia",
    toMedicoName: "Dr. Sucessor Fictício",
    transferOn: "2026-12-01",
    counts: { employees: 2, exams: 5 },
    inventorySha256: "a".repeat(64),
    physicalArchiveNote: "Fichas em papel no arquivo da clínica, 1 caixa.",
    custodianNote: null,
    openedAt: "2026-12-01T13:00:00.000Z",
    statusLabel: "Aceito com ressalvas",
    events: fullEvents,
  },
  generatedOn: "2026-12-17",
};

describe("buildCustodyTransferPdfHtml", () => {
  it("imprime partes, data, contagens, inventário e situação", () => {
    const html = buildCustodyTransferPdfHtml(base);
    expect(html).toContain("Termo de transferência de prontuários");
    expect(html).toContain("NR-7 7.6.1.2");
    expect(html).toContain("Empresa Fictícia &amp; Cia");
    expect(html).toContain("12.ABC.345/01DE-35");
    expect(html).toContain("Dra. Anterior Fictícia");
    expect(html).toContain("Dr. Sucessor Fictício");
    expect(html).toContain("01/12/2026");
    expect(html).toMatch(/2 trabalhador\(es\)/);
    expect(html).toMatch(/5 exame\(s\)/);
    expect(html).toContain("a".repeat(64));
    expect(html).toContain("Fichas em papel no arquivo da clínica, 1 caixa.");
    expect(html).toContain("Aceito com ressalvas");
    expect(html).toContain("02/12/2026");
  });

  it("sem nota de evento, lista nominal ou dado clínico", () => {
    const html = buildCustodyTransferPdfHtml({
      ...base,
      // Mesmo que a view traga a lista nominal, o template não a recebe nem imprime.
      transfer: {
        ...base.transfer,
        items: [{ employeeId: "e1", employeeName: "Fulano Fictício", examCount: 3 }],
      } as never,
    });
    expect(html).not.toContain("Fulano");
    expect(html).not.toContain("audiometria");
    expect(html).not.toMatch(/aptid|CID|diagn/i);
  });

  it("sem sucessor: guarda pela organização; CAEPF quando é a inscrição", () => {
    const html = buildCustodyTransferPdfHtml({
      ...base,
      company: {
        razaoSocial: "Produtor Fictício",
        cnpj: null,
        registrationType: "caepf",
        caepf: "12345678901234",
      },
      transfer: {
        ...base.transfer,
        toMedicoName: null,
        custodianNote: "Guarda pela organização no arquivo central.",
        statusLabel: "Sem sucessor: aguardando a declaração de guarda",
        events: [],
      },
    });
    expect(html).toContain("CAEPF");
    expect(html).toContain("12345678901234");
    expect(html).not.toContain("CNPJ");
    expect(html).toContain("sem sucessor");
    expect(html).toContain("Guarda pela organização no arquivo central.");
    expect(html).toContain("Nenhum evento registrado.");
  });

  it("escapa HTML dos textos livres", () => {
    const html = buildCustodyTransferPdfHtml({
      ...base,
      transfer: { ...base.transfer, physicalArchiveNote: "<script>x</script>" },
    });
    expect(html).not.toContain("<script>x");
    expect(html).toContain("&lt;script&gt;");
  });

  it("nome do arquivo pela data do termo", () => {
    expect(custodyTransferPdfFileName(base.transfer)).toBe(
      "termo-transferencia-prontuarios-2026-12-01-aaaaaaaa.pdf",
    );
  });
});
