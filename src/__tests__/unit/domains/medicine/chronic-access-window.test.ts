/**
 * NOB-110 F2c (D4.1): janela do médico examinador para as condições crônicas. Datas civis de São
 * Paulo; o dia 30 depois do exame entra, o 31 não. Contrato: o número do app é o da função SQL
 * `chronic_examiner_window_days()` da 0111. Fictício.
 */
import { readFileSync } from "fs";
import { join } from "path";

import {
  CHRONIC_EXAMINER_WINDOW_DAYS,
  chronicAccessDeniedMessage,
  chronicAccessUntil,
  isWithinChronicExaminerWindow,
} from "@/shared/domains/medicine/chronic-conditions";

describe("janela do examinador (condições crônicas)", () => {
  it("30 dias de calendário a partir do exame", () => {
    expect(CHRONIC_EXAMINER_WINDOW_DAYS).toBe(30);
    expect(chronicAccessUntil("2026-11-12")).toBe("2026-12-12");
  });

  it("dia 30 dentro, dia 31 fora", () => {
    expect(isWithinChronicExaminerWindow("2026-11-12", "2026-12-12")).toBe(true);
    expect(isWithinChronicExaminerWindow("2026-11-11", "2026-12-12")).toBe(false);
    expect(isWithinChronicExaminerWindow("2026-12-12", "2026-12-12")).toBe(true);
  });

  it("virada de mês e de ano, fevereiro e ano bissexto", () => {
    expect(chronicAccessUntil("2026-01-31")).toBe("2026-03-02");
    expect(chronicAccessUntil("2028-01-31")).toBe("2028-03-01");
    expect(chronicAccessUntil("2026-12-15")).toBe("2027-01-14");
    expect(isWithinChronicExaminerWindow("2026-12-15", "2027-01-14")).toBe(true);
    expect(isWithinChronicExaminerWindow("2026-12-15", "2027-01-15")).toBe(false);
  });

  describe("fuso de São Paulo", () => {
    afterEach(() => jest.useRealTimers());
    it("às 22h30 de Brasília ainda é o mesmo dia (UTC já virou)", () => {
      jest.useFakeTimers({ now: new Date("2026-12-13T01:30:00Z") });
      expect(isWithinChronicExaminerWindow("2026-11-12")).toBe(true);
      jest.setSystemTime(new Date("2026-12-13T03:30:00Z"));
      expect(isWithinChronicExaminerWindow("2026-11-12")).toBe(false);
    });
  });

  it("mensagem de recusa: prazo encerrado em dd/mm/aaaa ou sem exame; o coordenador mantém", () => {
    const ended = chronicAccessDeniedMessage("2026-12-11");
    expect(ended).toMatch(/encerrado em 11\/12\/2026/);
    expect(ended).toMatch(/coordenador do PCMSO em vigor mantém o acesso/);
    expect(chronicAccessDeniedMessage(null)).toMatch(/não há exame não anulado seu/);
  });

  it("contrato TS x SQL: a 0111 define o mesmo número de dias", () => {
    const sql = readFileSync(
      join(process.cwd(), "src/shared/db/migrations/0111_cronicas_acesso_minimo.sql"),
      "utf8",
    );
    const match =
      /FUNCTION public\.chronic_examiner_window_days\(\)[\s\S]*?\$fn\$\s*SELECT\s+(\d+)\s*\$fn\$/.exec(
        sql,
      );
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBe(CHRONIC_EXAMINER_WINDOW_DAYS);
  });
});
