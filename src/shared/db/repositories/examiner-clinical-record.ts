import "server-only";

import { sql } from "drizzle-orm";

import type { TenantTransaction } from "../with-org";

/**
 * NOB-110 (F2b, NR-7 7.6.1; CEM art. 87): data da primeira nota clínica do médico examinador ATUAL
 * do exame (`health_exam_examiner_note_at`, migration 0110), ou `null`. Só a existência e a data,
 * nunca o conteúdo; a função do banco responde só pelo tenant da sessão. As notas são só de
 * inclusão: o valor é monotônico (de `null` passa a uma data e não volta).
 */
export async function examinerNoteAtTx(
  tx: TenantTransaction,
  orgId: string,
  examId: string,
): Promise<Date | null> {
  const [row] = (await tx.execute(
    sql`select public.health_exam_examiner_note_at(${orgId}, ${examId}::uuid) as at`,
  )) as unknown as { at: Date | string | null }[];
  const at = row?.at ?? null;
  if (at === null) return null;
  return at instanceof Date ? at : new Date(at);
}
