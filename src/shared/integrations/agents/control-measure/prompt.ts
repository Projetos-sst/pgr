import { z } from "zod";

import { measureStatusLabel } from "@/shared/domains/pgr/control-measure";
import {
  MAX_MEASURE_SUGGESTIONS,
  measureKey,
  controlLevelLabel,
  riskClassificationLabel,
  type ControlMeasureFillFocus,
  type RiskControlContext,
} from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { riskClassificationGuidance } from "@/shared/domains/pgr/methodology";
import type { ControlLevel } from "@/shared/domains/pgr/risks";

import { flexibleOptionalText, flexibleText } from "../core/flexible-text";
import { line } from "../core/prompt-line";

/**
 * Instruções, schema de saída e montagem da mensagem do agente de **medidas de controle** —
 * **puro** (sem `server-only`, sem rede). É o que os testes unitários exercitam para
 * garantir que só o contexto permitido entra no prompt.
 */

const LEVELS: ControlLevel[] = [
  "elimination",
  "substitution",
  "collective_protection",
  "administrative",
  "ppe",
];

/**
 * Schema **tolerante**: valida a forma do envelope, não o conteúdo. A validação de verdade
 * (enum do nível, campos obrigatórios) é do domínio, que descarta item a item — uma medida
 * malformada não pode derrubar as outras três. `flexibleText` porque 'como' costuma vir em
 * lista de passos, e um `string[]` reprovaria aqui, jogando fora a resposta inteira.
 */
export const controlMeasureOutputSchema = z.object({
  measures: z
    .array(
      z.object({
        controlLevel: flexibleText(
          `Nível da hierarquia de controle (NR-01). Um de: ${LEVELS.join(", ")}.`,
        ),
        actionWhat: flexibleText("O que será feito — a medida, no infinitivo."),
        actionWhy: flexibleOptionalText(
          "Por que a ação é necessária — o motivo técnico ligado a este risco.",
        ),
        actionHow: flexibleText("Como implementar — passos concretos e verificáveis."),
        actionTracking: flexibleOptionalText(
          "Formas de acompanhamento da execução da ação. Só no pedido de UMA medida; no pedido de várias, omita.",
        ),
        actionMeasurement: flexibleOptionalText(
          "Como aferir o resultado da ação. Só no pedido de UMA medida; no pedido de várias, omita.",
        ),
        monitoring: flexibleOptionalText(
          "Como verificar se a medida segue eficaz ao longo do tempo.",
        ),
        justification: flexibleOptionalText(
          "Por que este nível de controle cabe neste risco.",
        ),
      }),
    )
    .describe(
      `Medidas de controle, no máximo ${MAX_MEASURE_SUGGESTIONS}; pode haver mais de uma por nível quando forem medidas diferentes e úteis. Lista vazia é resposta válida quando o contexto não sustenta nenhuma medida.`,
    ),
});

export type ControlMeasureOutput = z.infer<typeof controlMeasureOutputSchema>;

/**
 * Papel e regras. Numeradas porque modelos pequenos (os gratuitos que usamos) seguem
 * instrução enumerada melhor do que parágrafo corrido.
 */
export const CONTROL_MEASURE_INSTRUCTIONS = [
  "Você é um especialista em Segurança e Saúde do Trabalho (SST) no Brasil, com domínio da NR-01 e do Gerenciamento de Riscos Ocupacionais (GRO).",
  "Sua tarefa é propor medidas de controle para UM risco ocupacional já identificado.",
  "",
  "Regras:",
  `1. Respeite a hierarquia de controle da NR-01, nesta ordem de preferência: ${LEVELS.map((l) => `${l} (${controlLevelLabel(l)})`).join(" > ")}.`,
  "2. Comece SEMPRE pelo nível mais eficaz que for tecnicamente viável para este risco. EPI é o último recurso, nunca a primeira proposta.",
  `3. Pode propor mais de uma medida no mesmo nível, desde que sejam medidas diferentes e úteis. No máximo ${MAX_MEASURE_SUGGESTIONS} medidas no total; poucas medidas boas valem mais que muitas para preencher a lista.`,
  "4. Complemente as medidas já cadastradas no risco (listadas na mensagem), nunca as repita.",
  "5. 'Como' deve ser acionável: passos concretos e verificáveis, não intenção genérica.",
  "6. Em 'monitoramento', diga como verificar que a medida continua eficaz (inspeção, medição, checklist, periodicidade).",
  "7. Não defina responsável nem prazo: são compromisso de pessoa, e quem preenche é o usuário.",
  "8. Baseie-se APENAS no contexto fornecido. Não invente equipamento, norma, medição ou valor que não esteja no texto.",
  "9. Nunca cite nome de pessoa, CPF ou dado médico.",
  "10. Escreva em português do Brasil, em linguagem técnica de SST, objetiva e sem rodeios.",
  "11. Em 'actionWhy', diga por que a ação é necessária, ligando-a ao perigo e às fontes deste risco. Sem base no contexto, deixe vazio.",
].join("\n");

function focusIntro(focus: ControlMeasureFillFocus): string {
  const level = `${focus.controlLevel} (${controlLevelLabel(focus.controlLevel)})`;
  const status = focus.status
    ? `, coerente com o status "${measureStatusLabel(focus.status)}"`
    : "";
  return `Proponha exatamente UMA medida de controle, no nível ${level}${status}, para o risco ocupacional abaixo. Complete o que já foi digitado, sem contrariá-lo, e proponha também as formas de acompanhamento e de aferição do resultado. O nível foi escolhido pelo usuário: responda nesse nível mesmo que exista nível mais eficaz e, nesse caso, cite o mais eficaz em 'justification'. Escreva tudo em português do Brasil, sem termos em inglês. No campo 'controlLevel', devolva exatamente o código ${focus.controlLevel}; nos textos ('justification', 'actionWhy' e os outros), cite o nível pelo nome ("${controlLevelLabel(focus.controlLevel)}"), nunca pelo código.`;
}

function focusLines(focus: ControlMeasureFillFocus): (string | null)[] {
  return [
    line("Já digitado — o quê", focus.actionWhat),
    line("Já digitado — por quê", focus.actionWhy),
    line("Já digitado — como", focus.actionHow),
    line("Já digitado — acompanhamento", focus.actionTracking),
    line("Já digitado — aferição", focus.actionMeasurement),
    line("Já digitado — monitoramento", focus.monitoring),
  ];
}

/**
 * Monta a mensagem **exclusivamente** a partir do contexto não-PII do risco: o risco, o
 * ambiente do GES e a classificação vigente. Nunca dados de funcionários.
 *
 * A orientação normativa da classificação (`riskClassificationGuidance`) entra no prompt
 * porque é a regra que a própria plataforma aplica — o agente deve propor medida coerente
 * com o que o sistema já exige naquele nível de risco.
 */
export function buildControlMeasurePrompt(ctx: RiskControlContext): string {
  const focus = ctx.focus;
  const classificacao = ctx.classification
    ? `${riskClassificationLabel(ctx.classification)}${ctx.riskLevel != null ? ` (nível ${ctx.riskLevel})` : ""} — ${riskClassificationGuidance(ctx.classification)}`
    : null;

  const focusKey = focus ? measureKey(focus.controlLevel, focus.actionWhat ?? "") : null;
  const listMeasures = (applicable: boolean) => {
    const measures = ctx.existingMeasures.filter(
      (m) =>
        m.applicable === applicable &&
        m.text !== "" &&
        !(focus && measureKey(m.controlLevel, m.text) === focusKey),
    );
    return measures.length > 0
      ? measures
          .map(
            (m) => `${m.controlLevel} (${controlLevelLabel(m.controlLevel)}): ${m.text}`,
          )
          .join("; ")
      : null;
  };

  return [
    focus
      ? focusIntro(focus)
      : "Proponha as medidas de controle para o risco ocupacional abaixo.",
    "",
    line("Grupo do agente", ctx.agentType),
    line("Descrição do risco", ctx.description),
    line("Perigo", ctx.hazard),
    line("Fontes geradoras", ctx.sources),
    line("Possíveis lesões (genérico)", ctx.possibleInjuries),
    line("GES", ctx.gesName),
    line("Descrição do processo", ctx.processDescription),
    line("Ambiente", ctx.environment),
    ctx.roleTitles.length > 0 ? `- Funções expostas: ${ctx.roleTitles.join("; ")}` : null,
    line("Classificação vigente", classificacao),
    line("Medidas JÁ cadastradas (complemente, não repita)", listMeasures(true)),
    line("Medidas avaliadas como inviáveis (não proponha de novo)", listMeasures(false)),
    ...(focus ? focusLines(focus) : []),
  ]
    .filter((l): l is string => l !== null)
    .join("\n");
}
