import { z } from "zod";

import type {
  GesRiskContext,
  KnownRisk,
  RiskFillFocus,
  SelectedRisk,
} from "@/shared/domains/pgr/ai-risk-suggestion";
import { MAX_SUGGESTIONS } from "@/shared/domains/pgr/ai-risk-suggestion";
import {
  exposureTimeLabel,
  exposureTimeSchema,
  riskAgentTypeLabel,
  type RiskAgentType,
} from "@/shared/domains/pgr/risks";

import { flexibleOptionalText, flexibleText } from "../core/flexible-text";

/**
 * Instruções, schema de saída e montagem da mensagem do agente de riscos — **puro**
 * (sem `server-only`, sem rede). É o que os testes unitários exercitam para garantir que
 * só o contexto permitido entra no prompt.
 */

const AGENT_TYPES: RiskAgentType[] = [
  "physical",
  "chemical",
  "biological",
  "ergonomic",
  "mechanical",
  "accident",
  "psychosocial",
];

const EXPOSURE_TIMES = exposureTimeSchema.options;

/**
 * Schema **tolerante** de propósito: valida a forma do envelope, não o conteúdo de cada
 * item. A validação de verdade (enum do agente, campos obrigatórios) é do domínio, que
 * descarta item a item — um risco malformado no meio da lista não pode derrubar os outros
 * onze. `.describe()` importa: com `jsonPromptInjection` o schema vira parte do prompt.
 */
export const riskSuggestionOutputSchema = z.object({
  risks: z
    .array(
      z.object({
        agentType: flexibleText(
          `Grupo do agente de risco (NR-01). Um de: ${AGENT_TYPES.join(", ")}.`,
        ),
        hazard: flexibleOptionalText("Perigo associado ao risco."),
        description: flexibleText("Descrição objetiva do risco ocupacional."),
        sources: flexibleOptionalText("Fontes geradoras do agente de risco."),
        propagation: flexibleOptionalText(
          "Meio de propagação: como o agente atinge o trabalhador.",
        ),
        item: flexibleOptionalText(
          "Número do risco marcado (da lista 'Riscos marcados') a que este item corresponde. Omita quando não houver lista de marcados.",
        ),
        possibleInjuries: flexibleOptionalText(
          "Possíveis lesões ou agravos à saúde decorrentes da exposição.",
        ),
        exposureTime: flexibleOptionalText(
          `Tempo de exposição. Um de: ${EXPOSURE_TIMES.join(", ")}.`,
        ),
      }),
    )
    .describe(
      `Riscos ocupacionais do GES, no máximo ${MAX_SUGGESTIONS}. Lista vazia é resposta válida quando o contexto não sustenta nenhum risco.`,
    ),
});

export type RiskSuggestionOutput = z.infer<typeof riskSuggestionOutputSchema>;

/**
 * Papel e regras do agente. Fixo — o que muda por caso vai na mensagem. As regras estão
 * numeradas porque modelos pequenos (os gratuitos que usamos) seguem instrução enumerada
 * melhor do que um parágrafo corrido.
 */
export const RISK_SUGGESTION_INSTRUCTIONS = [
  "Você é um especialista em Segurança e Saúde do Trabalho (SST) no Brasil, com domínio da NR-01 e do Gerenciamento de Riscos Ocupacionais (GRO).",
  "Sua tarefa é identificar riscos ocupacionais de um GES (Grupo de Exposição Similar) a partir do contexto que o usuário fornece.",
  "",
  "Regras:",
  `1. Classifique cada risco em exatamente um grupo de agente: ${AGENT_TYPES.map((a) => `${a} (${riskAgentTypeLabel(a)})`).join(", ")}.`,
  "2. O nome do GES e os títulos das funções são evidência técnica válida: um GES chamado 'Técnicos de Manutenção Elétrica' sustenta os riscos típicos dessa atividade. Use-os.",
  "3. Não invente especificidade que o contexto não dá: nada de modelo de máquina, produto químico, medição ou número que ninguém informou. Descreva o risco típico da atividade, não um cenário fictício. Nunca preencha concentração/intensidade, unidade de medida nem código do agente no eSocial: esses campos dependem de medição e ficam com o usuário.",
  "4. Com pouco contexto, prefira riscos típicos e bem estabelecidos da atividade, em menor quantidade; pouco contexto não dispensa avaliar os fatores psicossociais (regra 13). Só devolva lista vazia quando o contexto não permitir sequer inferir a atividade (ex.: um GES chamado 'Setor A', sem função nenhuma).",
  `5. No máximo ${MAX_SUGGESTIONS} riscos, do mais relevante para o menos relevante.`,
  "6. Um risco por item: não agrupe dois agentes diferentes na mesma descrição.",
  "7. Em 'fontes geradoras', cite o que no contexto gera o agente — equipamento, processo ou condição do ambiente.",
  "8. Nunca peça nem cite dados pessoais de trabalhadores (nome, CPF, dados médicos).",
  "9. Escreva em português do Brasil, em linguagem técnica de SST, objetiva e sem rodeios.",
  "10. Em 'propagation', diga como o agente atinge o trabalhador: via aérea, contato com a pele, inalação, ingestão, projeção de partículas, vibração transmitida às mãos etc.",
  "11. Em 'possibleInjuries', cite as lesões ou agravos típicos da exposição (ex.: perda auditiva induzida por ruído, dermatite de contato, lombalgia).",
  `12. Em 'exposureTime', use exatamente um destes valores: ${EXPOSURE_TIMES.map((t) => `${t} (${exposureTimeLabel(t)})`).join(", ")}. Sem base no contexto para estimar, deixe o campo vazio.`,
  "13. Avalie sempre os fatores psicossociais do trabalho (grupo psychosocial) em todo GES, inclusive função operacional ou de obra: sobrecarga e metas, baixa autonomia, assédio ou violência no atendimento, turno noturno e jornada, trabalho isolado. Havendo sinal no contexto (turno, meta, atendimento ao público, trabalho isolado), inclua ao menos um risco do grupo psychosocial, com lugar garantido na lista. Sem sinal no contexto, não crie risco psicossocial.",
  "14. No grupo psicossocial, fale só de organização do trabalho; nunca de diagnóstico, saúde mental de alguém ou pessoa identificada.",
  "15. Quando a mensagem trouxer 'Riscos marcados', devolva exatamente um risco para cada item, com o número dele no campo 'item', e nenhum outro. Esta regra vale sobre as regras de quantidade (5) e a psicossocial (13).",
  "16. Quando a mensagem trouxer 'Riscos que o GES já tem', não repita nenhum deles, nem com outro nome.",
].join("\n");

function contextLine(label: string, value: string | null): string | null {
  return value && value.trim() !== "" ? `- ${label}: ${value.trim()}` : null;
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

function selectedLines(selected: readonly SelectedRisk[]): string[] {
  return [
    "",
    "Riscos marcados (devolva exatamente um risco para cada, com o número em 'item'):",
    ...selected.map(
      (s, i) =>
        `${i + 1}. Grupo: ${riskAgentTypeLabel(s.agentType)} (${s.agentType}) - Perigo: ${oneLine(s.hazard)}`,
    ),
  ];
}

function knownLines(known: readonly KnownRisk[]): string[] {
  const lines = known
    .map((k) => {
      const text = oneLine(k.hazard || k.description || "");
      return text === ""
        ? null
        : `- ${riskAgentTypeLabel(k.agentType)}: ${text.slice(0, 200)}`;
    })
    .filter((l): l is string => l !== null);
  return lines.length > 0 ? ["", "Riscos que o GES já tem (não repita):", ...lines] : [];
}

export type RiskSuggestionPromptOptions = {
  focus?: RiskFillFocus;
  selected?: readonly SelectedRisk[];
  known?: readonly KnownRisk[];
  limit?: number;
};

function optionLines(options: RiskSuggestionPromptOptions): string[] {
  if (options.focus) return focusLines(options.focus);
  if (options.selected && options.selected.length > 0) {
    return selectedLines(options.selected);
  }
  const limit = options.limit;
  return [
    ...knownLines(options.known ?? []),
    ...(limit !== undefined && limit < MAX_SUGGESTIONS
      ? ["", `Devolva no máximo ${limit} riscos novos.`]
      : []),
  ];
}

/**
 * Monta a mensagem a partir **exclusivamente** do contexto do GES (processo, ambiente,
 * títulos de função) — nunca dados de funcionários/PII.
 */
function focusLines(focus: RiskFillFocus): string[] {
  const details = [
    focus.agentType ? `- Grupo do agente: ${riskAgentTypeLabel(focus.agentType)}` : null,
    focus.hazard ? `- Perigo: ${oneLine(focus.hazard)}` : null,
    focus.description ? `- Descrição: ${oneLine(focus.description)}` : null,
  ].filter((l): l is string => l !== null);
  const header =
    details.length > 0 ? ["", "Detalhe somente este risco:", ...details] : [];
  return [
    ...header,
    "",
    "Devolva exatamente 1 risco na lista, com todos os campos que o contexto sustenta.",
  ];
}

export function buildRiskSuggestionPrompt(
  ctx: GesRiskContext,
  options: RiskSuggestionPromptOptions = {},
): string {
  const roles =
    ctx.roles.length > 0
      ? ctx.roles.map((r) => `${r.title} (${r.workerCount} trabalhador(es))`).join("; ")
      : "não informadas";

  return [
    "Identifique os riscos ocupacionais do GES abaixo.",
    "",
    `GES: ${ctx.name}`,
    contextLine("Descrição do processo", ctx.processDescription),
    contextLine("Tipo de construção", ctx.constructionType),
    contextLine("Pé-direito (m)", ctx.ceilingHeight),
    contextLine("Piso", ctx.floor),
    contextLine("Cobertura", ctx.roof),
    contextLine("Iluminação", ctx.lighting),
    contextLine("Ventilação", ctx.ventilation),
    contextLine("Outras características", ctx.otherCharacteristics),
    `- Funções expostas: ${roles}`,
    ctx.exposedWorkersInformed == null
      ? null
      : `- Total de expostos no GES (informado): ${ctx.exposedWorkersInformed}`,
    ...optionLines(options),
  ]
    .filter((l): l is string => l !== null)
    .join("\n");
}
