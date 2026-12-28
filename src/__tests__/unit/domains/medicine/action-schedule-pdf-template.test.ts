/**
 * NOB-110, F5b §7.4: PDF de acompanhamento do cronograma anual (puro). Ciclo março/2027 a
 * fevereiro/2028 (fora de janeiro), rótulos em texto, indicadores com o denominador escrito,
 * pendências agregadas sem nome, marca de prévia e faixa de rascunho. Fictício (EXEMPLO).
 */
import {
  buildActionScheduleView,
  buildPending,
  matchExamTargets,
} from "@/shared/domains/medicine/action-schedule";
import { aggregatePending } from "@/shared/domains/medicine/action-schedule-documents";
import {
  ACTION_SCHEDULE_PDF_BANNER,
  ACTION_SCHEDULE_PDF_PAGE,
  actionSchedulePdfFileName,
  buildActionSchedulePdfFooterHtml,
  buildActionSchedulePdfHeaderHtml,
  buildActionSchedulePdfHtml,
} from "@/shared/domains/medicine/action-schedule-pdf-template";

import { createHash } from "node:crypto";

import { cycleScenario } from "../../../fixtures/action-schedule-documents";

const SECRET_NAME = "Fulana EXEMPLO Sigilosa";

function render(status: "baselined" | "draft" = "baselined") {
  const s = cycleScenario("2027-03", { status });
  const view = buildActionScheduleView({ ...s, basis: s.basis });
  const items = buildPending({
    view,
    targets: s.targets,
    match: matchExamTargets(s.targets, s.facts, s.asOf),
    employees: s.facts.employees,
    // Nomes chegam às pendências da tela; o PDF agrega e nunca os lê.
    people: Object.fromEntries(
      ["emp-02", "emp-03"].map((id) => [
        id,
        { name: SECRET_NAME, functionAndGes: "Soldador EXEMPLO" },
      ]),
    ),
    onDemand: [
      {
        kind: "return_to_work",
        employeeId: "emp-03",
        deadline: "2027-09-02",
        detail: "x",
      },
      { kind: "dismissal", employeeId: "emp-02", deadline: null, detail: "y" },
    ],
  });
  const input = {
    view,
    company: { razaoSocial: "Metalúrgica EXEMPLO <b>Ltda.</b>", cnpj: "00000000000000" },
    generatedOn: "2027-10-15",
    pending: aggregatePending(items),
  };
  return { view, items, input, html: buildActionSchedulePdfHtml(input) };
}

describe("PDF de acompanhamento do cronograma anual (F5b §7.4)", () => {
  it("A4 em paisagem, marca de prévia, aviso fixo e identificação escapada", () => {
    const { input, html } = render();
    expect(ACTION_SCHEDULE_PDF_PAGE).toMatchObject({
      paperWidth: "11.7",
      paperHeight: "8.27",
    });
    expect(html).toContain(ACTION_SCHEDULE_PDF_BANNER);
    expect(html).toContain('<div class="watermark" aria-hidden="true">PRÉVIA</div>');
    expect(html).toContain(
      "Documento de acompanhamento gerado em 15/10/2027. Não substitui o PCMSO nem o relatório analítico.",
    );
    expect(html).toContain("Metalúrgica EXEMPLO &lt;b&gt;Ltda.&lt;/b&gt;");
    expect(html).not.toContain("<b>Ltda.</b>");
    expect(html).toContain("03/2027 a 02/2028 (12 meses)");
    expect(html).toContain("Programação aprovada");
    expect(html).toContain(
      "Programação de exames calculada com os registros anteriores a 26/02/2027 e os trabalhadores ativos em 25/02/2027.",
    );
    expect(buildActionSchedulePdfHeaderHtml(input)).toContain(
      "Documento de acompanhamento gerado em 15/10/2027",
    );
    expect(buildActionSchedulePdfHeaderHtml(input)).toContain('class="pageNumber"');
    expect(buildActionSchedulePdfFooterHtml()).toContain(ACTION_SCHEDULE_PDF_BANNER);
    expect(actionSchedulePdfFileName(input.view)).toBe("cronograma-anual-2027-03.pdf");
  });

  it("grade mês a mês: 12 colunas de 03/27 a 02/28, duas linhas por ação e legenda em texto", () => {
    const { html } = render();
    const start = html.indexOf('<table class="grid">');
    const header = html.slice(start, html.indexOf("</thead>", start));
    const labels = [...header.matchAll(/<th class="m[^"]*">([^<]+)<\/th>/g)].map(
      (m) => m[1],
    );
    expect(labels).toEqual([
      "03/27",
      "04/27",
      "05/27",
      "06/27",
      "07/27",
      "08/27",
      "09/27",
      "10/27",
      "11/27",
      "12/27",
      "01/28",
      "02/28",
    ]);
    // Metas de exame: "0" só em mês já passado (09/27); mês futuro (12/27) fica em branco.
    const clinical = render().view.rows.find((r) => r.item === 2)!;
    expect(clinical.cells.map((c) => c.realized)).toEqual([
      "",
      "1",
      "",
      "1",
      "",
      "",
      "0",
      "",
      "",
      "",
      "",
      "",
    ]);
    expect(html).toContain('<td class="ln">Programado</td>');
    expect(html).toContain('<td class="ln">Realizado</td>');
    // Campanha reprogramada maio → junho: "→06/27" em maio, "P*" em junho, realizada em junho.
    expect(html).toContain("→06/27");
    expect(html).toContain("P*");
    expect(html).toContain("Realizado no mês reprogramado");
    expect(html).toContain("Atrasado sem justificativa");
    expect(html).toContain("Atrasado com justificativa");
    expect(html).toContain("Cancelado");
    expect(html).toContain("Legenda (texto, nunca só cor)");
    expect(html).toContain("Sem cor como único sinal.");
  });

  it("reprogramação com motivo, evidência e plano 5W1H", () => {
    const { html } = render();
    expect(html).toContain("05/27 → 06/27");
    expect(html).toContain("Fornecedor EXEMPLO remarcou o material da campanha.");
    expect(html).toContain("Lista de presença EXEMPLO nº 12");
    for (const h of ["O quê", "Quem", "Como", "Onde", "Por quê", "Quando (original)"])
      expect(html).toContain(`<th scope="col">${h}</th>`);
    expect(html).toContain("acrescentada após a aprovação");
  });

  it("indicadores com numerador, denominador e o nome do denominador", () => {
    const { html, view } = render();
    const text = (key: string) => view.indicators.find((i) => i.key === key)!.text;
    expect(text("I1")).toBe(
      "66,7 % (4 ÷ 6, sobre ações da programação original com mês original até 10/2027, exceto canceladas)",
    );
    expect(text("I2")).toMatch(/^50,0 % \(3 ÷ 6, sobre /);
    expect(text("I3")).toMatch(/^66,7 % \(4 ÷ 6, sobre /);
    expect(text("I4")).toMatch(/^66,7 % \(2 ÷ 3, sobre metas de exame clínico/);
    expect(text("I5")).toMatch(/^50,0 % \(1 ÷ 2, sobre /);
    expect(text("I6")).toMatch(/^100,0 % \(1 ÷ 1, sobre /);
    expect(text("I7")).toMatch(/^100,0 % \(2 ÷ 2, sobre /);
    expect(text("I8")).toMatch(/^1 ação\(ões\) atrasada/);
    // O desligado só tinha meta clínica: a nota "à parte" é do I4, não do I5.
    const apart = (key: string) => view.indicators.find((i) => i.key === key)!.apart;
    expect(apart("I4")).toEqual([
      "1 meta(s) de desligados antes do mês previsto, fora do denominador",
    ]);
    expect(apart("I5")).toEqual([]);
    for (const i of view.indicators)
      expect(html).toContain(i.text.replace(/'/g, "&#39;"));
    expect(html).toContain("1 slot(s) cancelado(s) com motivo, fora do denominador");
    expect(html).toContain("1 meta(s) de desligados antes do mês previsto");
    expect(html).toContain("2 clínico(s) e 0 complementar(es)");
  });

  it("pendências agregadas: contagens por tipo, sem nome, função ou id de trabalhador", () => {
    const { html, input, items } = render();
    // A tela recebe o nome; o PDF não.
    expect(items.some((i) => i.worker === SECRET_NAME)).toBe(true);
    expect(input.pending.map((r) => [r.key, r.count])).toEqual([
      ["overdue_unjustified", 1],
      ["overdue_justified", 1],
      ["exam_target", 2],
      ["return_to_work", 1],
      ["dismissal", 1],
    ]);
    expect(JSON.stringify(input.pending)).not.toMatch(/emp-|Fulana|Soldador/);
    expect(html).not.toContain(SECRET_NAME);
    expect(html).not.toContain("Soldador EXEMPLO");
    expect(html).not.toMatch(/emp-\d/);
    expect(html).toContain("Por mês previsto: 06/2027: 1; 09/2027: 1.");
    expect(html).toContain("1 sem data conhecida");
  });

  it("ciclo em rascunho: aviso de programação não aprovada e indicadores I1/I2 'não se aplica'", () => {
    const { html } = render("draft");
    expect(html).toContain("Rascunho (programação não aprovada)");
    expect(html).toContain(
      "Programação não aprovada: o programado original só fica guardado",
    );
    expect(html).toContain("não se aplica (programação não aprovada)");
    expect(html).toContain("Sem linha de base de exames");
  });
});

describe("inscrição da empresa (NOB-110 F6c1)", () => {
  const sha = (html: string) => createHash("sha256").update(html).digest("hex");

  it("empresa com CAEPF escolhido: identificação diz CAEPF e o número, sem CNPJ vazio", () => {
    const { input } = render();
    const html = buildActionSchedulePdfHtml({
      ...input,
      company: {
        razaoSocial: "Produtor EXEMPLO",
        cnpj: null,
        registrationType: "caepf",
        caepf: "12345678901234",
      },
    });
    expect(html).toMatch(/>CAEPF<\/t[hd]><td>12345678901234</);
    expect(html).not.toMatch(/>CNPJ</);
  });

  it("empresa com CNPJ: HTML byte a byte igual ao de antes da F6c1 (medido)", () => {
    const { input, html } = render();
    expect(sha(html)).toBe(
      "80da06a55da6a09389e1c079fecee824c58d429747d2ff04c294208767354efb",
    );
    expect(sha(buildActionSchedulePdfHeaderHtml(input))).toBe(
      "e3365c57886acc43024ec77c6dd9131536ed47da8abd016c87050f5106b4d180",
    );
  });
});
