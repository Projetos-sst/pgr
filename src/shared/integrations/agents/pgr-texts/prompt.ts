import { z } from "zod";

import {
  MAX_PGR_TEXT_LENGTH,
  OBJECTIVE_NORMATIVE_HEAD,
  type PgrTextsFillContext,
} from "@/shared/domains/pgr/ai-pgr-texts-fill";
import { PGR_DOCX_EDITABLE_DEFAULTS } from "@/shared/domains/pgr/pgr-docx/text-overrides";
import { WORK_UNIT_TYPE_LABELS } from "@/shared/domains/pgr/work-units";

import { line } from "../core/prompt-line";

function paragraphs(description: string) {
  return z.preprocess(
    (value) =>
      Array.isArray(value)
        ? value.filter((item) => typeof item === "string").join("\n")
        : value,
    z.string().trim().min(1).describe(description),
  );
}

export const pgrTextsOutputSchema = z.object({
  introduction: paragraphs(
    `Texto de introdução do PGR, um parágrafo por linha, com no máximo ${MAX_PGR_TEXT_LENGTH} caracteres. Começa por {empresa}.`,
  ),
  objectiveScope: paragraphs(
    `Parágrafos que completam o objetivo depois das alíneas da NR-01: onde e como o PGR se aplica nesta organização. Um parágrafo por linha, no máximo ${MAX_PGR_TEXT_LENGTH} caracteres.`,
  ),
});

export type PgrTextsOutput = z.infer<typeof pgrTextsOutputSchema>;

export const PGR_TEXTS_INSTRUCTIONS = [
  "Você é um especialista em Segurança e Saúde do Trabalho (SST) no Brasil, com domínio da NR-01 (GRO/PGR).",
  "Sua tarefa é adaptar dois textos do documento PGR à atividade desta organização: a introdução e a parte final do objetivo. Os dois são obrigatórios na resposta.",
  "",
  "Regras:",
  "1. Escreva sempre {empresa} no lugar do nome da organização. O sistema troca pelo nome no documento. Nunca invente nome, CNPJ, endereço ou cidade.",
  "2. Na 'introduction', apresente a organização pela atividade, o tipo de unidade e os processos, e mantenha a referência à NR-01 (Portaria SEPRT n.º 6.730, de 09 de março de 2020) como no texto padrão.",
  "3. Em 'objectiveScope', escreva só os parágrafos que vêm DEPOIS das alíneas normativas: em qual unidade o PGR é implementado, quais GES, processos e funções abrange e que ele se integra aos demais programas e documentos de SST da organização. Não diga quem elabora o PGR nem cite SESMT, profissional ou cargo: isso não está no contexto. Não repita as alíneas a) a f) nem I a IV: elas ficam no documento como estão.",
  "4. Cite exigência de outra NR (ex.: NR-18 para canteiro de obras) só quando a atividade descrita for daquele tipo. Nunca cite programa extinto (PPRA, PCMAT): hoje o PGR é o programa exigido, inclusive na obra.",
  "5. Não invente número de empregados, grau de risco diferente do informado, resultado de avaliação nem compromisso que não esteja no texto padrão.",
  "6. Nunca cite nome de pessoa, CPF, matrícula ou dado médico.",
  "7. Escreva em português do Brasil, em linguagem técnica de SST, objetiva e no mesmo tom do texto padrão.",
  "8. Cite só a unidade, os GES, os processos e as funções listados no contexto. Nunca escreva 'todos os setores' nem cite setor, área ou função que não está listado.",
  "9. GES é Grupo de Exposição Similar. Escreva só a sigla GES ou o nome completo correto, nunca outra expansão.",
].join("\n");

export function buildPgrTextsPrompt(ctx: PgrTextsFillContext): string {
  const ges = ctx.ges.map((item) =>
    item.processDescription
      ? `  - ${item.name}: ${item.processDescription}`
      : `  - ${item.name}`,
  );
  return [
    "Adapte os textos do PGR desta organização.",
    "",
    "Organização:",
    line("Atividade principal", ctx.company.mainActivity),
    line("CNAE", ctx.company.cnae),
    line(
      "Grau de risco",
      ctx.company.riskGrade === null ? null : String(ctx.company.riskGrade),
    ),
    line(
      "Unidade do PGR",
      ctx.workUnit?.type ? WORK_UNIT_TYPE_LABELS[ctx.workUnit.type] : null,
    ),
    line("Descrição da unidade", ctx.workUnit?.description),
    ges.length > 0 ? "\nGES do PGR:" : null,
    ges.length > 0 ? ges.join("\n") : null,
    line("Funções", ctx.roles.length > 0 ? ctx.roles.join(", ") : null),
    "",
    "Introdução padrão:",
    PGR_DOCX_EDITABLE_DEFAULTS.texts.introduction,
    "",
    "Alíneas normativas do objetivo (ficam como estão, não repita):",
    OBJECTIVE_NORMATIVE_HEAD,
  ]
    .filter((l): l is string => l !== null)
    .join("\n");
}
