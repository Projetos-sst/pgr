/**
 * NOB-110, F5b §8.1: PCMSO conteúdo v8. O cronograma anual de ações vem do ciclo cadastrado
 * (`registered_cycle`, só o programado, com o plano 5W1H); sem ciclo, a programação derivada da v7
 * com aviso (`derived`). Prova de que a v7 arquivada não muda: o conteúdo v7 composto ANTES da F5b
 * (HEAD 7d9639a2) tinha os hashes abaixo, e o mesmo conteúdo segue com o mesmo SHA-256 e gera o
 * mesmo HTML. Fictício (EXEMPLO).
 */
import { createHash } from "node:crypto";

import {
  composePcmso,
  PCMSO_CONTENT_SCHEMA_VERSION,
  pcmsoContentHash,
} from "@/shared/domains/medicine/pcmso-composition";
import {
  PCMSO_ANNUAL_SCHEDULE_DERIVED_NOTICE,
  PCMSO_ANNUAL_SCHEDULE_DRAFT_NOTICE,
} from "@/shared/domains/medicine/action-schedule-documents";
import {
  buildPcmsoPdfHtml,
  pcmsoTocAnchorIds,
  type ArchivedPcmsoContent,
} from "@/shared/domains/medicine/pcmso-pdf-template";

import {
  cycleScenario,
  pcmsoCycleSource,
  samplePcmsoInput,
} from "../../../fixtures/action-schedule-documents";

/** Conteúdo v7 e HTML gerados pelo código ANTES da F5b para `samplePcmsoInput()`. */
const V7_CONTENT_SHA256 =
  "944a1d04a0fd475b4cc0b4e2384cb11159047a4c5567dc9de9e10ce3fca92e54";
const V7_HTML_SHA256 = "e0373b683a6f61eb5b9b400241b6e068c2dac0340b538e6b349906b3b9491d82";

const options = {
  version: 4,
  contentSha256: "c".repeat(64),
  generatedAt: "2027-02-20T13:00:00.000Z",
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const html = (c: unknown) => buildPcmsoPdfHtml(c as ArchivedPcmsoContent, options);
/** Corpo da seção do cronograma anual (até a seção seguinte). */
const annualSection = (h: string) =>
  h.slice(h.indexOf('id="cronograma-anual"'), h.indexOf('id="consideracoes"'));

describe("PCMSO conteúdo v8: cronograma anual (F5b §8.1)", () => {
  it("versão 8; sem ciclo cadastrado: programação derivada da v7 com o aviso", () => {
    expect(PCMSO_CONTENT_SCHEMA_VERSION).toBe(8);
    const c = composePcmso(samplePcmsoInput());
    expect(c.schemaVersion).toBe(8);
    expect(c.annualActionSchedule.source).toBe("derived");
    expect(c.annualActionSchedule).toMatchObject({
      notice: PCMSO_ANNUAL_SCHEDULE_DERIVED_NOTICE,
    });
    const h = html(c);
    expect(annualSection(h)).toContain(PCMSO_ANNUAL_SCHEDULE_DERIVED_NOTICE);
    expect(h).toContain("Plano de ações do ciclo (5W1H)");
    expect(h).toContain("Sem ciclo cadastrado não há plano de ações 5W1H.");
  });

  it("v7 arquivada: mesmo SHA-256 do conteúdo e mesmo HTML de antes da F5b", () => {
    const v8 = composePcmso(samplePcmsoInput());
    // A v8 derivada é a v7 + `source` e `notice`; o resto do conteúdo não mudou.
    const { source, notice, ...v7Schedule } = v8.annualActionSchedule as Record<
      string,
      unknown
    >;
    expect([source, notice]).toEqual(["derived", PCMSO_ANNUAL_SCHEDULE_DERIVED_NOTICE]);
    const v7 = { ...v8, schemaVersion: 7, annualActionSchedule: v7Schedule };
    expect(pcmsoContentHash(v7 as never)).toBe(V7_CONTENT_SHA256);
    const v7Html = html(v7);
    expect(sha(v7Html)).toBe(V7_HTML_SHA256);
    expect(v7Html).not.toContain("Plano de ações do ciclo (5W1H)");
    expect(v7Html).not.toContain(PCMSO_ANNUAL_SCHEDULE_DERIVED_NOTICE);
    expect(pcmsoTocAnchorIds(v7 as ArchivedPcmsoContent)).not.toContain("plano-acoes");
  });

  it("ciclo cadastrado e aprovado: só o programado, mês a mês, com a marca da reprogramação", () => {
    const s = cycleScenario("2027-03");
    const c = composePcmso(samplePcmsoInput({ actionCycle: pcmsoCycleSource(s) }));
    const a = c.annualActionSchedule;
    expect(a.source).toBe("registered_cycle");
    if (a.source !== "registered_cycle") throw new Error("esperado ciclo cadastrado");
    expect(a.months.map((m) => m.label)).toEqual([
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
    expect(a).toMatchObject({
      startMonth: "2027-03",
      endMonth: "2028-02",
      cycleStatus: "baselined",
      baselineSha256: "e".repeat(64),
      notice: null,
    });
    const row = (item: number) => a.rows.find((r) => r.item === item)!;
    // Campanha: maio → junho.
    expect(row(7).cells).toEqual([
      "",
      "",
      "→06/27",
      "P*",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
    ]);
    expect(row(7).status).toBe("reprogramado para 06/27 (original 05/27)");
    // Exames clínicos: contagem das metas por mês (programado; o desligamento só pesa no realizado).
    expect(row(2).cells).toEqual(["", "1", "", "1", "", "1", "1", "", "", "1", "", ""]);
    expect(a.overdueNote).toContain(
      "1 meta(s) de exame vencida(s) antes do início do ciclo",
    );
    // Sob demanda e "a definir" em texto, sem mês inventado.
    expect(row(4).cells).toBeNull();
    expect(row(4).text).toContain("Sob demanda");
    // Só o programado: nenhum "R", "A", "E" ou "C" (realizado) nas células.
    for (const r of a.rows)
      for (const cell of r.cells ?? []) expect(cell).not.toMatch(/R|A|E|C/);
    // Inspeção cancelada aparece como marca da programação, não como realizado.
    expect(row(10).status).toBe("cancelado em 08/27");
    expect(row(14).status).toBe("acrescentada após a aprovação");
    expect(a.plan5w1h).toHaveLength(14);
    expect(a.plan5w1h[6]).toMatchObject({
      what: "Campanha EXEMPLO de saúde auditiva",
      when: "06/27 (programação original: 05/27)",
    });
  });

  it("PDF v8: seção do cronograma do ciclo, plano 5W1H e remissão nos blocos de texto", () => {
    const s = cycleScenario("2027-03");
    const c = composePcmso(samplePcmsoInput({ actionCycle: pcmsoCycleSource(s) }));
    const h = html(c);
    const section = annualSection(h);
    expect(section).toContain("Ciclo cadastrado:</strong> 03/2027 a 02/2028");
    expect(section).toContain("programação aprovada em");
    expect(section).toContain("reprogramado para 06/27 (original 05/27)");
    expect(section).toContain("Só a programação (NR-7 7.5.4)");
    expect(section).not.toContain("Programação não aprovada");
    expect(h).toContain(">18. Plano de ações do ciclo (5W1H)</h2>");
    expect(h).toContain("Palestras de ergonomia (EXEMPLO)");
    expect(
      h.match(/plano de ações do ciclo \(5W1H\) e no cronograma anual/g),
    ).toHaveLength(3);
    expect(pcmsoTocAnchorIds(c as unknown as ArchivedPcmsoContent)).toContain(
      "plano-acoes",
    );
    // Sem nome de trabalhador no cronograma anual nem no plano (o nominal tem nomes, por desenho).
    const plan = h.slice(h.indexOf('id="plano-acoes"'), h.indexOf('id="campanhas"'));
    for (const part of [section, plan]) {
      expect(part).not.toContain("Trabalhador EXEMPLO");
      expect(part).not.toMatch(/emp-\d/);
      expect(part).not.toMatch(/-t\d/);
    }
    expect(JSON.stringify(c.annualActionSchedule)).not.toMatch(
      /emp-\d|Lista de presença/,
    );
  });

  it("ciclo em rascunho: faixa 'Programação não aprovada' e contagem provisória das metas", () => {
    const s = cycleScenario("2027-03", { status: "draft" });
    const provisional = [
      { dueMonth: "2027-04-01", employeeId: "emp-01" },
      { dueMonth: "2027-04-01", employeeId: "emp-02" },
      { dueMonth: "2027-09-01", employeeId: "emp-03" },
    ].map((t, i) => ({
      id: `provisional-${i}`,
      actionId: s.actions[1].id,
      examType: "periodic" as const,
      procedureCode: "0295",
      otherDescription: null,
      occurrence: 0,
      basis: "last_exam" as const,
      basisDate: "2026-04-01",
      carriedOver: false,
      ...t,
    }));
    const c = composePcmso(
      samplePcmsoInput({
        actionCycle: { ...pcmsoCycleSource(s), targets: provisional },
      }),
    );
    const a = c.annualActionSchedule;
    if (a.source !== "registered_cycle") throw new Error("esperado ciclo cadastrado");
    expect(a.notice).toBe(PCMSO_ANNUAL_SCHEDULE_DRAFT_NOTICE);
    expect(a.baselinedAt).toBeNull();
    expect(a.rows.find((r) => r.item === 2)!.cells).toEqual([
      "",
      "2",
      "",
      "",
      "",
      "",
      "1",
      "",
      "",
      "",
      "",
      "",
    ]);
    // Sem meta provisória (complementares): texto, nunca mês inventado.
    expect(a.rows.find((r) => r.item === 3)!.text).toBe(
      "Metas calculadas na aprovação (cronograma nominal)",
    );
    const h = html(c);
    expect(annualSection(h)).toContain(
      '<div class="draft-band" role="note">Programação não aprovada</div>',
    );
    expect(h.slice(h.indexOf('id="plano-acoes"'))).toContain("Programação não aprovada");
    expect(h).toContain(".draft-band");
  });
});
