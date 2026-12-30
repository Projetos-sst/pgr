import type { ExternalAsoDivergence } from "@/shared/domains/medicine/aso-external-conference";
import {
  clinicalPendenciesForViewer,
  INTERPRETATION_RESTRICTED_LABEL,
  procedureRowsForViewer,
  withoutInterpretation,
} from "@/shared/domains/medicine/procedure-interpretation-privacy";

const row = {
  id: "p1",
  procedureCode: "0281",
  performedAt: "2026-10-19",
  resultStatus: "available" as const,
  resultInterpretation: "altered" as const,
};

describe("sigilo da interpretação do complementar (NOB-110, P2-01)", () => {
  it("sem papel clínico: a linha sai sem a interpretação e marcada como restrita", () => {
    expect(withoutInterpretation(row)).toEqual({
      ...row,
      resultInterpretation: null,
      interpretationRestricted: true,
    });
    expect(procedureRowsForViewer([row], false)).toEqual([
      { ...row, resultInterpretation: null, interpretationRestricted: true },
    ]);
  });

  it("clínico autorizado: a linha sai como está", () => {
    expect(procedureRowsForViewer([row], true)).toEqual([row]);
  });

  it("pendência clínica: sem papel clínico, fica a pendência e some o motivo; o resto não muda", () => {
    const list: ExternalAsoDivergence[] = [
      {
        field: "alteredResult",
        kind: "clinical",
        expected: "0281 Audiometria",
        found: "resultado alterado",
      },
      {
        field: "alteredResult",
        kind: "clinical",
        expected: "0693 Hemograma",
        found: "interpretação do resultado não informada",
      },
      {
        field: "examDate",
        kind: "registration",
        expected: "2026-10-20",
        found: "2026-10-21",
      },
    ];
    const staff = clinicalPendenciesForViewer(list, false);
    expect(staff.map((d) => d.found)).toEqual([
      INTERPRETATION_RESTRICTED_LABEL,
      INTERPRETATION_RESTRICTED_LABEL,
      "2026-10-21",
    ]);
    expect(staff.map((d) => [d.field, d.kind, d.expected])).toEqual(
      list.map((d) => [d.field, d.kind, d.expected]),
    );
    expect(clinicalPendenciesForViewer(list, true)).toEqual(list);
  });
});
