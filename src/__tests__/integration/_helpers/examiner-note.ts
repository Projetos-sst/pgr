import type postgres from "postgres";

/**
 * Fixture sintética (NOB-110, F2b): o médico examinador ATUAL do exame registra o atendimento no
 * prontuário (nota `clinician` com a autoria dele), gravada direto pelo owner do banco. A partir da
 * 0110 é pré-requisito da confirmação de apto/inapto e do ASO assinado do fluxo A (NR-7 7.6.1; CEM
 * art. 87). Serve às suítes que testam OUTRA regra do fluxo A. Exame sem médico: nada é gravado.
 * Devolve quantas notas gravou (0 ou 1).
 */
export async function recordExaminerNote(
  admin: postgres.Sql,
  examId: string,
  recordedBy = "examiner",
): Promise<number> {
  const rows = await admin`insert into health_exam_clinical_notes
      (org_id, health_exam_id, origin, content, authored_by_medico_id, recorded_by)
    select org_id, id, 'clinician', 'Registro clínico fictício do atendimento (fixture de teste).',
      doctor_id, ${recordedBy}
      from health_exams where id = ${examId} and doctor_id is not null
    returning id`;
  return rows.length;
}
