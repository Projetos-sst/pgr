/**
 * Registro clínico do atendimento ligado ao ASO do fluxo A (NOB-110, F2b, frente 3). Base: NR-7
 * 7.6.1 (os dados do exame clínico ficam no prontuário individual) e CEM art. 87 (cada avaliação
 * com data, hora, assinatura e CRM). O item da Res. CFM 2.323/2022 fica a conferir (D3.5); a regra
 * não depende dele.
 *
 * Conta como registro (D3.2) só a nota clínica (`origin = 'clinician'`) do médico EXAMINADOR atual
 * do exame, pela conta dele. Nota da coordenação e observação legada não contam. O conteúdo nunca
 * é lido nem medido: a regra é a existência (sigilo; a qualidade é auditoria médica).
 *
 * O sistema não cria registro: nada de texto automático, nota gerada ou autoria presumida. ASO
 * legado sem registro fica "ausente"; nota escrita depois da assinatura fica "posterior" (D3.3),
 * com a data real.
 */

export const EXAMINER_CLINICAL_RECORD_REFERENCE = "NR-7 7.6.1; CEM art. 87";

/** Código do aviso da conferência (prévia): o registro ainda não existe. */
export const EXAMINER_CLINICAL_RECORD_MISSING_CODE = "examiner_clinical_record_missing";

export const EXAMINER_CLINICAL_RECORD_WARNING =
  "O médico examinador ainda não registrou o atendimento no prontuário clínico deste exame. A prévia pode ser gerada, mas a confirmação de apto ou inapto e o registro do ASO assinado por ele só são aceitos depois desse registro.";

export const ASO_SIGNED_EXAMINER_RECORD_MISSING_MESSAGE =
  "O médico examinador ainda não registrou o atendimento no prontuário clínico deste exame: o ASO assinado por ele só é registrado depois desse registro (NR-7 7.6.1; CEM art. 87). Abra o prontuário do exame e registre o atendimento.";

export const ASO_CONCLUSION_EXAMINER_RECORD_MISSING_MESSAGE =
  "O médico examinador ainda não registrou o atendimento no prontuário clínico deste exame: a confirmação de apto ou inapto só é feita depois desse registro (NR-7 7.6.1; CEM art. 87). Abra o prontuário do exame e registre o atendimento.";

/** Recusas do banco (migration 0110), mapeadas para VALIDATION com a mensagem acima. */
export const EXAMINER_RECORD_CONSTRAINTS = {
  aso_signed_examiner_record: ASO_SIGNED_EXAMINER_RECORD_MISSING_MESSAGE,
  aso_conclusion_examiner_record: ASO_CONCLUSION_EXAMINER_RECORD_MISSING_MESSAGE,
} as const;

export type ExaminerClinicalRecordAct = "signed_aso" | "conclusion";

/**
 * Mensagem de bloqueio do ato do fluxo A sem o registro do examinador, ou `null`. `examinerRecordAt`
 * é a data da primeira nota do examinador atual (`health_exam_examiner_note_at`).
 */
export function examinerClinicalRecordProblem(
  examinerRecordAt: string | Date | null,
  act: ExaminerClinicalRecordAct,
): string | null {
  if (examinerRecordAt !== null) return null;
  return act === "signed_aso"
    ? ASO_SIGNED_EXAMINER_RECORD_MISSING_MESSAGE
    : ASO_CONCLUSION_EXAMINER_RECORD_MISSING_MESSAGE;
}

export const CLINICAL_RECORD_STATUSES = [
  "present",
  "late",
  "missing",
  "not_applicable",
] as const;
export type ClinicalRecordStatus = (typeof CLINICAL_RECORD_STATUSES)[number];

export const CLINICAL_RECORD_STATUS_LABELS: Record<ClinicalRecordStatus, string> = {
  present: "Registro clínico: presente",
  late: "Registro clínico: posterior à assinatura",
  missing: "Registro clínico: ausente (legado)",
  not_applicable: "Registro clínico: fica na clínica externa (fluxo B)",
};

const instant = (value: string | Date) =>
  value instanceof Date ? value.getTime() : Date.parse(value);

/**
 * Situação do registro clínico de um ASO assinado, derivada na leitura (nada é gravado):
 * - fluxo B (`external_clinic`): `not_applicable` — o prontuário fica na clínica externa;
 * - sem nota do examinador: `missing` (só alcançável pelo legado, antes da 0110);
 * - primeira nota até o registro do ASO (empate conta): `present`;
 * - só nota depois do registro do ASO: `late` (registro posterior, com a data real).
 */
export function clinicalRecordStatus(
  signed: { origin: "examiner" | "external_clinic"; registeredAt: string | Date },
  examinerRecordAt: string | Date | null,
): ClinicalRecordStatus {
  if (signed.origin !== "examiner") return "not_applicable";
  if (examinerRecordAt === null) return "missing";
  return instant(examinerRecordAt) <= instant(signed.registeredAt) ? "present" : "late";
}

/** Situação do registro do exame para a equipe (sem conteúdo): existe nota do examinador atual? */
export type ExaminerClinicalRecordView = {
  examinerRecord: "present" | "missing";
  /** Data da primeira nota do examinador atual; `null` sem nota. */
  firstRecordedAt: string | null;
  /** O exame tem médico examinador informado (sem ele, não há quem registre). */
  examinerAssigned: boolean;
};
