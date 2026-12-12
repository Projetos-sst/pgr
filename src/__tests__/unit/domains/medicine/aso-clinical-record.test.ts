/**
 * NOB-110 (F2b, NR-7 7.6.1; CEM art. 87): situação do registro clínico do ASO assinado (derivada
 * na leitura) e o bloqueio dos atos do fluxo A sem o registro do examinador. Dados fictícios.
 */
import {
  ASO_CONCLUSION_EXAMINER_RECORD_MISSING_MESSAGE,
  ASO_SIGNED_EXAMINER_RECORD_MISSING_MESSAGE,
  clinicalRecordStatus,
  EXAMINER_CLINICAL_RECORD_MISSING_CODE,
  examinerClinicalRecordProblem,
} from "@/shared/domains/medicine/aso-clinical-record";

const signedAt = "2026-10-21T12:00:00.000Z";

describe("clinicalRecordStatus", () => {
  it("fluxo B: não se aplica (o prontuário fica na clínica externa), com ou sem nota", () => {
    expect(
      clinicalRecordStatus({ origin: "external_clinic", registeredAt: signedAt }, null),
    ).toBe("not_applicable");
    expect(
      clinicalRecordStatus(
        { origin: "external_clinic", registeredAt: signedAt },
        "2026-10-20T12:00:00.000Z",
      ),
    ).toBe("not_applicable");
  });

  it("fluxo A sem nota do examinador: ausente (legado)", () => {
    expect(
      clinicalRecordStatus({ origin: "examiner", registeredAt: signedAt }, null),
    ).toBe("missing");
  });

  it("nota antes do registro do ASO: presente; empate de horário conta como presente", () => {
    expect(
      clinicalRecordStatus(
        { origin: "examiner", registeredAt: signedAt },
        "2026-10-21T11:59:59.999Z",
      ),
    ).toBe("present");
    expect(
      clinicalRecordStatus({ origin: "examiner", registeredAt: signedAt }, signedAt),
    ).toBe("present");
    expect(
      clinicalRecordStatus(
        { origin: "examiner", registeredAt: new Date(signedAt) },
        new Date(signedAt),
      ),
    ).toBe("present");
  });

  it("só nota depois do registro do ASO: posterior à assinatura", () => {
    expect(
      clinicalRecordStatus(
        { origin: "examiner", registeredAt: signedAt },
        "2026-10-21T12:00:00.001Z",
      ),
    ).toBe("late");
  });
});

describe("examinerClinicalRecordProblem", () => {
  it("sem nota: mensagem própria de cada ato; com nota: nada", () => {
    expect(examinerClinicalRecordProblem(null, "signed_aso")).toBe(
      ASO_SIGNED_EXAMINER_RECORD_MISSING_MESSAGE,
    );
    expect(examinerClinicalRecordProblem(null, "conclusion")).toBe(
      ASO_CONCLUSION_EXAMINER_RECORD_MISSING_MESSAGE,
    );
    expect(examinerClinicalRecordProblem(signedAt, "signed_aso")).toBeNull();
    expect(examinerClinicalRecordProblem(new Date(signedAt), "conclusion")).toBeNull();
  });

  it("a mensagem cita a norma e não traz conteúdo clínico", () => {
    expect(ASO_SIGNED_EXAMINER_RECORD_MISSING_MESSAGE).toContain("NR-7 7.6.1");
    expect(ASO_SIGNED_EXAMINER_RECORD_MISSING_MESSAGE).toContain("CEM art. 87");
    expect(EXAMINER_CLINICAL_RECORD_MISSING_CODE).toBe(
      "examiner_clinical_record_missing",
    );
  });
});
