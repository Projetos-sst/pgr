import { z } from "zod";

const apiErrorSchema = z.object({ error: z.object({ code: z.string() }) });

const REPORT_UNAVAILABLE_MESSAGE =
  "A geração de PDF está indisponível no momento. Baixe o DOCX ou tente de novo mais tarde.";

export function downloadErrorMessage(body: unknown, fallback: string): string {
  const code = apiErrorSchema.safeParse(body).data?.error.code;
  return code === "REPORT_UNAVAILABLE" ? REPORT_UNAVAILABLE_MESSAGE : fallback;
}
