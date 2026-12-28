import { z } from "zod";

import {
  MAX_ERGONOMIC_NOTE_LENGTH,
  type ErgonomicEvaluationFillContext,
} from "@/shared/domains/pgr/ai-ergonomic-evaluation-fill";
import {
  ERGONOMIC_DIMENSIONS,
  ERGONOMIC_METHOD_SUGGESTIONS,
  ergonomicDimensionLabel,
} from "@/shared/domains/pgr/ergonomics";

import { flexibleOptionalText, flexibleText } from "../core/flexible-text";
import { line } from "../core/prompt-line";

export const ergonomicEvaluationOutputSchema = z.object({
  method: flexibleOptionalText(
    "Método ou instrumento de avaliação ergonômica adequado ao trabalho descrito.",
  ),
  dimensions: z
    .array(
      z.object({
        dimension: flexibleText(`Uma das dimensões: ${ERGONOMIC_DIMENSIONS.join(", ")}.`),
        adequacy: flexibleOptionalText(
          "inadequate quando o risco afirma o fator ergonômico nesta dimensão; vazio quando não afirma.",
        ),
        evidence: flexibleOptionalText(
          "Com inadequate: o trecho copiado literalmente da descrição, do perigo ou das fontes do risco que afirma o fator. Sem trecho, deixe adequacy vazio.",
        ),
        note: flexibleOptionalText(
          `O que observar nesta dimensão durante a avaliação, com no máximo ${MAX_ERGONOMIC_NOTE_LENGTH} caracteres.`,
        ),
      }),
    )
    .describe("Só as dimensões que o contexto sustenta. Lista vazia é resposta válida."),
  notes: flexibleOptionalText(
    "Recomendações gerais para a avaliação, em uma ou duas frases.",
  ),
});

export type ErgonomicEvaluationOutput = z.infer<typeof ergonomicEvaluationOutputSchema>;

const DIMENSIONS_GUIDE = ERGONOMIC_DIMENSIONS.map(
  (dimension) => `${dimension} = ${ergonomicDimensionLabel(dimension)}`,
).join("; ");

export const ERGONOMIC_EVALUATION_INSTRUCTIONS = [
  "Você é um especialista em ergonomia e Segurança e Saúde do Trabalho (SST) no Brasil, com domínio da NR-17 e da NR-01 (GRO/PGR).",
  "Sua tarefa é pré-preencher a avaliação ergonômica de UM risco, a partir do risco, do GES e das funções expostas. O profissional vai conferir no posto de trabalho e decidir.",
  "",
  "Regras:",
  `1. Em 'dimension', use exatamente um destes valores: ${DIMENSIONS_GUIDE}.`,
  "2. Em 'adequacy', use inadequate só quando a descrição, o perigo ou as fontes do RISCO afirmam o fator naquela dimensão (ex.: transporte manual de carga → physicalLoad). Copie em 'evidence' o trecho literal do risco que afirma o fator. Fator que só é possível, ou que você deduziu do ambiente, fica com 'adequacy' vazio e entra apenas na 'note'. Nunca declare adequate nem not_applicable: isso só se afirma depois de observar o posto.",
  "3. Em 'note', diga o que o profissional deve observar ou medir naquela dimensão. Não afirme resultado de inspeção que não aconteceu.",
  `4. Em 'method', escolha um método reconhecido e coerente com o fator, de preferência entre: ${ERGONOMIC_METHOD_SUGGESTIONS.join("; ")}.`,
  "5. Não invente escore, nível, valor medido nem conclusão geral: a NR-17 não fixa nenhum deles.",
  "6. Baseie-se APENAS no contexto fornecido. Nunca cite nome de pessoa, CPF, matrícula ou dado médico.",
  "7. Escreva em português do Brasil, em linguagem técnica de SST, objetiva. Em 'note' e 'notes', chame a dimensão pelo nome em português (postura, movimentos, carga física, ambiente físico, carga mental, organização do trabalho) e nunca cite nome técnico de campo (dimension, adequacy, evidence, physicalLoad e similares).",
].join("\n");

export function buildErgonomicEvaluationPrompt(
  ctx: ErgonomicEvaluationFillContext,
): string {
  const roles = ctx.roles.map((role) =>
    [
      `  - ${role.title}`,
      role.sector ? `setor ${role.sector}` : null,
      role.workSchedule ? `jornada ${role.workSchedule}` : null,
      role.description ? `atividades: ${role.description}` : null,
    ]
      .filter((part): part is string => part !== null)
      .join("; "),
  );
  return [
    "Pré-preencha a avaliação ergonômica do risco abaixo.",
    "",
    "Risco:",
    line("Grupo do agente", ctx.risk.agentType),
    line("Descrição", ctx.risk.description),
    line("Perigo", ctx.risk.hazard),
    line("Fontes geradoras", ctx.risk.sources),
    line("Tempo de exposição", ctx.risk.exposureTime),
    line("Possíveis danos à saúde", ctx.risk.possibleInjuries),
    "",
    "GES:",
    line("Nome", ctx.ges.name),
    line("Processo", ctx.ges.processDescription),
    line("Iluminação", ctx.ges.lighting),
    line("Ventilação", ctx.ges.ventilation),
    line("Outras características", ctx.ges.otherCharacteristics),
    roles.length > 0 ? "\nFunções expostas:" : null,
    roles.length > 0 ? roles.join("\n") : null,
  ]
    .filter((l): l is string => l !== null)
    .join("\n");
}
