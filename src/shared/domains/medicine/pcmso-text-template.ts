import { createHash } from "node:crypto";

import { z } from "zod";

/**
 * Texto-base do PCMSO (NOB-109; questionário do médico, P2 e página 1). Catálogo de blocos de texto
 * do documento, em ordem:
 * - `fixed`: texto do modelo, igual para todas as empresas; não é editável.
 * - `editable`: o médico coordenador do PCMSO em vigor pode substituir o texto padrão por um próprio
 *   (versões só inclusão em `pcmso_text_blocks`) ou adotar o padrão de forma expressa.
 *
 * Os textos são ORIGINAIS deste sistema (não reproduzem modelos de terceiros). Não há texto clínico
 * individual nem critério de interpretação aqui: critérios e condutas por exame são sempre do
 * coordenador (DT-23) e ficam na seção própria. Mudar qualquer texto padrão exige trocar
 * `PCMSO_TEXT_TEMPLATE_VERSION` (a versão vai para o conteúdo arquivado da prévia).
 */
export const PCMSO_TEXT_TEMPLATE_VERSION = "pcmso-texto-2026.12-4";

export type PcmsoTextBlockKind = "fixed" | "editable";

export type PcmsoTextBlockDefinition = {
  key: string;
  kind: PcmsoTextBlockKind;
  title: string;
  /** Referência normativa resumida; `null` quando o texto é organizacional. */
  reference: string | null;
  defaultBody: string;
};

export const PCMSO_TEXT_BLOCKS = [
  {
    key: "objective",
    kind: "fixed",
    title: "Objetivo do programa",
    reference: "NR-7",
    defaultBody:
      "Este Programa de Controle Médico de Saúde Ocupacional (PCMSO) tem por objetivo proteger e preservar a saúde dos empregados da organização em relação aos riscos ocupacionais identificados e classificados no Programa de Gerenciamento de Riscos (PGR). O programa organiza o acompanhamento médico ocupacional de forma planejada, com foco na prevenção, no rastreamento e na detecção precoce de agravos relacionados ao trabalho.\n\nO PCMSO faz parte das iniciativas da organização em saúde e segurança no trabalho e deve ser articulado com as demais normas regulamentadoras aplicáveis às atividades da empresa.",
  },
  {
    key: "program_scope",
    kind: "editable",
    title: "Abrangência do programa",
    reference: "NR-7",
    defaultBody:
      "Este PCMSO abrange todos os empregados da organização identificada neste documento, nos estabelecimentos e frentes de trabalho em que atuam, considerando os grupos de exposição e as funções descritos no inventário de riscos do PGR. Empregados admitidos durante o ciclo de planejamento passam a ser acompanhados a partir do exame admissional.",
  },
  {
    key: "responsibilities_employer",
    kind: "fixed",
    title: "Responsabilidades da organização",
    reference: "NR-7",
    defaultBody:
      "Cabe à organização garantir a elaboração e a efetiva implantação deste PCMSO, custear sem ônus para o empregado todos os procedimentos relacionados ao programa e indicar o médico do trabalho responsável pelo PCMSO. Cabe também à organização manter o inventário de riscos do PGR atualizado e informar ao médico responsável as mudanças em processos, ambientes ou organização do trabalho que possam alterar os riscos ocupacionais.",
  },
  {
    key: "responsibilities_physician",
    kind: "fixed",
    title: "Responsabilidades do médico responsável pelo PCMSO",
    reference: "NR-7",
    defaultBody:
      "Cabe ao médico responsável elaborar o PCMSO com base nos riscos do PGR, definir os exames e as respectivas periodicidades, estabelecer os critérios de interpretação dos resultados e o planejamento das condutas, realizar os exames clínicos ou encarregar médicos familiarizados com os princípios da patologia ocupacional de realizá-los, indicar profissionais ou serviços capacitados para os exames complementares e elaborar o relatório analítico do programa.\n\nAo identificar inconsistências no inventário de riscos, o médico responsável as reavalia com os responsáveis pelo PGR.",
  },
  {
    key: "methodology",
    kind: "editable",
    title: "Metodologia e base de riscos do PGR",
    reference: "NR-7 7.5.1",
    defaultBody:
      "O planejamento deste programa parte dos riscos ocupacionais identificados e classificados no PGR da organização, considerando somente os riscos validados tecnicamente para uso no PCMSO. Para cada grupo de exposição e função, foram considerados os possíveis agravos à saúde descritos no PGR e definidos os exames médicos e as periodicidades aprovados pelo médico responsável. Riscos ainda não validados não entram no programa até a conclusão da validação.",
  },
  {
    key: "clinical_exam_guidelines",
    kind: "editable",
    title: "Diretrizes do exame clínico",
    reference: "NR-7",
    defaultBody:
      "Os exames ocupacionais deste programa (admissional, periódico, de retorno ao trabalho, de mudança de risco ocupacional e demissional) compreendem o exame clínico, com anamnese ocupacional e exame físico e mental, e os exames complementares definidos no plano aprovado. O exame clínico é realizado por médico familiarizado com os princípios da patologia ocupacional e com os riscos do trabalho na organização. A conclusão de cada exame é registrada no prontuário e no Atestado de Saúde Ocupacional (ASO).",
  },
  {
    key: "interpretation_reference",
    kind: "fixed",
    title: "Critérios de interpretação e planejamento das condutas",
    reference: "NR-7 7.5.4 c",
    defaultBody:
      "Os critérios de interpretação dos resultados e o planejamento das condutas são definidos pelo médico responsável para cada exame do plano aprovado e constam da seção de critérios deste documento, com autoria e versão. Exames ainda sem critério definido aparecem como pendentes. O sistema não gera nem sugere texto clínico.",
  },
  {
    key: "health_actions",
    kind: "editable",
    title: "Planejamento das ações de saúde",
    reference: "NR-7",
    defaultBody:
      "As ações de saúde do ciclo de planejamento, como campanhas, ações educativas e acompanhamentos coletivos, são definidas a partir dos riscos do PGR e dos resultados agregados do programa. As campanhas planejadas pela empresa para este ciclo, com tema, período, público-alvo, responsável e situação, constam da seção de campanhas de saúde deste documento, e a realização de cada uma é registrada no sistema. O calendário de campanhas do Ministério da Saúde serve de sugestão: a empresa escolhe as campanhas adequadas aos seus trabalhadores.",
  },
  {
    key: "first_aid",
    kind: "editable",
    title: "Primeiros socorros e encaminhamentos",
    reference: null,
    defaultBody:
      "A organização mantém meios para o atendimento inicial de emergências compatíveis com os riscos das atividades e com o porte dos estabelecimentos, com pessoas orientadas para o primeiro atendimento. Casos que exijam avaliação médica são encaminhados ao serviço de saúde de referência, e o médico responsável pelo PCMSO é informado dos agravos relacionados ao trabalho para as providências cabíveis, inclusive a avaliação da necessidade de emissão da Comunicação de Acidente de Trabalho (CAT).",
  },
  {
    key: "medical_records",
    kind: "fixed",
    title: "Prontuário médico e sigilo",
    reference: "NR-7 7.6.1; 7.6.1.1; Anexo V 4.1 e 5.4",
    defaultBody:
      "Os dados dos exames clínicos e complementares são registrados em prontuário médico individual, sob a responsabilidade do médico responsável pelo PCMSO. O prontuário é mantido pela organização por, no mínimo, 20 (vinte) anos após o desligamento do empregado, salvo prazos maiores previstos nos Anexos da NR-7: por exemplo, no mínimo 40 anos após o desligamento para agentes cancerígenos (Anexo V, item 4.1) e, para radiação ionizante, até o empregado completar 75 anos e por no mínimo 30 anos após o desligamento (Anexo V, item 5.4). O acesso às informações de saúde observa o sigilo médico e a legislação de proteção de dados pessoais. Este documento não contém informação clínica individual.",
  },
  {
    key: "analytical_report_scope",
    kind: "fixed",
    title: "Relatório analítico",
    reference: "NR-7 7.6.2; 7.6.5",
    defaultBody:
      "O relatório analítico do PCMSO é um documento próprio, elaborado anualmente pelo médico responsável a partir dos dados do programa, considerando a data do último relatório. Ele não integra o corpo deste documento: aqui consta apenas a referência ao último relatório finalizado. O relatório é apresentado e discutido com os responsáveis pela segurança e saúde no trabalho da organização, incluindo a CIPA, quando existente (NR-7 7.6.5).",
  },
  {
    key: "program_review",
    kind: "editable",
    title: "Revisão do programa",
    reference: "NR-7 7.5.1; 7.5.5",
    defaultBody:
      "O PCMSO é revisto sempre que houver mudança nos riscos identificados e classificados no PGR, quando o médico responsável identificar inconsistências no inventário de riscos ou quando os resultados do programa indicarem a necessidade de ajuste. Regra deste sistema: a troca do médico responsável é registrada como atualização administrativa do PCMSO, e não como revisão do programa. Cada revisão gera nova versão deste documento, e as versões anteriores são preservadas.",
  },
  // Blocos do PCMSO definitivo (modelo `pcmso-texto-2026.12-4`; estrutura da matriz dos modelos do
  // médico, seção 6). Textos originais e não clínicos: nenhum exame, vacina, periodicidade ou
  // número é afirmado aqui; o que depende do médico fica para o texto dele.
  {
    key: "introduction",
    kind: "editable",
    title: "Introdução",
    reference: "NR-7",
    defaultBody:
      'Este documento apresenta o Programa de Controle Médico de Saúde Ocupacional (PCMSO) da organização identificada, elaborado pelo médico responsável a partir dos riscos ocupacionais identificados e classificados no Programa de Gerenciamento de Riscos (PGR). O programa é custeado pela organização, sem ônus para o empregado.\n\nO documento reúne o texto-base do programa, os dados da organização e da sua estrutura, o planejamento dos exames por tipo de exame ocupacional, os critérios e as condutas definidos pelo médico responsável, as ações de saúde do ciclo e, em anexo, um quadro por grupo de exposição similar (GES) com as funções, os riscos e os exames previstos. Os dados vêm dos cadastros do sistema na data de emissão; o que não estiver cadastrado aparece como "sem dado" ou "não se aplica", sem conteúdo presumido.',
  },
  {
    key: "normative_references",
    kind: "editable",
    title: "Referências normativas",
    reference: null,
    defaultBody:
      "NR-7 — Programa de Controle Médico de Saúde Ocupacional (redação da Portaria SEPRT nº 6.734/2020 e alterações posteriores).\nNR-1 — Disposições gerais e gerenciamento de riscos ocupacionais, que institui o Programa de Gerenciamento de Riscos (PGR).\nNR-4 — Serviços especializados em segurança e em medicina do trabalho, quanto ao grau de risco da atividade (Anexo I).\nResolução CFM nº 2.323/2022 — normas de atuação do médico na atenção à saúde do trabalhador.\nResolução CFM nº 2.217/2018 — Código de Ética Médica, quanto ao sigilo e ao prontuário.\nLei nº 13.787/2018 — digitalização e guarda de prontuário.\nLei nº 13.709/2018 — Lei Geral de Proteção de Dados Pessoais.\n\nAs normas citadas valem na redação vigente na data de emissão deste documento.",
  },
  {
    key: "preventive_actions",
    kind: "editable",
    title: "Ações preventivas",
    reference: "NR-7",
    defaultBody:
      "As ações preventivas do PCMSO têm caráter de rastreamento e de detecção precoce dos agravos à saúde relacionados ao trabalho. Compreendem os exames ocupacionais planejados por tipo de exame, a análise coletiva dos resultados, as ações de saúde do ciclo e a comunicação aos responsáveis pelo PGR das situações que indiquem a necessidade de reavaliar os riscos ou as medidas de prevenção. As medidas de prevenção dos riscos ocupacionais são as do PGR da organização.",
  },
  {
    key: "immunization",
    kind: "editable",
    title: "Imunização ligada a riscos ocupacionais",
    reference: "NR-7 7.3.2 l",
    defaultBody:
      "O PCMSO controla a imunização ativa dos empregados relacionada aos riscos ocupacionais sempre que houver recomendação do Ministério da Saúde. As vacinas indicadas são definidas pelo médico responsável para cada GES, a partir dos riscos do PGR e da recomendação vigente; não há vacinação genérica para todos os empregados. Este documento não contém dado individual de vacinação.\n\nEnquanto o médico responsável não descrever neste texto as vacinas indicadas por GES, o programa não lista vacina.",
  },
  {
    key: "educational_actions",
    kind: "editable",
    title: "Ações educativas",
    reference: "NR-1 1.4.1 b",
    defaultBody:
      "As ações educativas informam os empregados sobre os riscos ocupacionais dos seus locais de trabalho, as medidas de prevenção adotadas, os objetivos do PCMSO e os exames a que serão submetidos, e sobre o direito de conhecer os resultados dos próprios exames. Os temas, o público e a forma de cada ação são definidos pelo médico responsável e pela organização.",
  },
  {
    key: "workplace_inspections",
    kind: "editable",
    title: "Visitas e inspeções aos locais de trabalho",
    reference: "Resolução CFM nº 2.323/2022, art. 5º",
    defaultBody:
      "O médico responsável pelo PCMSO comparece aos locais de trabalho da organização com a regularidade necessária para conhecer os processos, os ambientes e os riscos das atividades. As visitas planejadas para o ciclo e as observações relevantes ao controle médico são descritas pelo médico responsável neste texto. Condições sanitárias e de conforto dos locais de trabalho são tratadas nas normas próprias e no PGR, e não neste programa.",
  },
  {
    key: "final_considerations",
    kind: "editable",
    title: "Considerações finais",
    reference: null,
    defaultBody:
      "Este PCMSO deve ser conhecido e atendido por todos os médicos que realizam os exames ocupacionais da organização (NR-7 7.5.4 d). Dúvidas sobre o programa, os exames ou as condutas são encaminhadas ao médico responsável. O programa é revisto nas situações descritas no controle de revisões, e cada versão assinada substitui a anterior, que permanece arquivada.",
  },
] as const satisfies readonly PcmsoTextBlockDefinition[];

export type PcmsoTextBlockKey = (typeof PCMSO_TEXT_BLOCKS)[number]["key"];

export const PCMSO_EDITABLE_TEXT_BLOCK_KEYS = PCMSO_TEXT_BLOCKS.filter(
  (block) => block.kind === "editable",
).map((block) => block.key) as [
  PcmsoEditableTextBlockKey,
  ...PcmsoEditableTextBlockKey[],
];

export type PcmsoEditableTextBlockKey = Extract<
  (typeof PCMSO_TEXT_BLOCKS)[number],
  { kind: "editable" }
>["key"];

export function getPcmsoTextBlock(key: string): PcmsoTextBlockDefinition | null {
  return PCMSO_TEXT_BLOCKS.find((block) => block.key === key) ?? null;
}

export const PCMSO_TEXT_BLOCK_BODY_MAX = 8000;

const editableKeySchema = z.enum(PCMSO_EDITABLE_TEXT_BLOCK_KEYS, {
  error: "Bloco de texto do PCMSO inválido ou não editável.",
});

/** Chave de bloco editável (rota de histórico). */
export const pcmsoTextBlockKeySchema = editableKeySchema;

/**
 * Nova versão de um bloco editável: texto próprio do coordenador (`body`) ou adoção expressa do
 * texto padrão do modelo (`revertToDefault: true`, sem `body`).
 */
export const pcmsoTextBlockInputSchema = z
  .object({
    key: editableKeySchema,
    body: z
      .string({ error: "Informe o texto do bloco." })
      .trim()
      .max(
        PCMSO_TEXT_BLOCK_BODY_MAX,
        `Máximo de ${PCMSO_TEXT_BLOCK_BODY_MAX.toLocaleString("pt-BR")} caracteres.`,
      )
      .optional(),
    revertToDefault: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.revertToDefault && value.body)
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: "Para voltar ao texto padrão, não envie texto próprio.",
      });
    if (!value.revertToDefault && !value.body)
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: "Informe o texto do bloco.",
      });
  })
  .transform((value) => ({
    key: value.key,
    body: value.revertToDefault ? null : (value.body ?? null),
    revertToDefault: value.revertToDefault,
  }));
export type PcmsoTextBlockValues = z.output<typeof pcmsoTextBlockInputSchema>;

/** Versão vigente (a mais recente) de um bloco editável, como lida do banco. */
export type CurrentPcmsoTextBlock = {
  key: string;
  version: number;
  body: string | null;
  revertedToDefault: boolean;
  /** SHA-256 do texto padrão adotado (só na adoção expressa; `null` em texto próprio). */
  adoptedDefaultSha256: string | null;
  templateVersion: string;
  authorName: string;
  authoredAt: string;
};

/** SHA-256 (hex) de um texto padrão, para saber se o modelo mudou desde a adoção. */
export function pcmsoTextSha256(body: string): string {
  return createHash("sha256").update(body, "utf8").digest("hex");
}

/**
 * Origem do texto efetivo:
 * - `fixed`: texto fixo do modelo;
 * - `default`: texto padrão de bloco editável que o coordenador ainda não revisou;
 * - `default_adopted`: o coordenador adotou expressamente o texto padrão, igual ao modelo atual;
 * - `default_adopted_outdated`: o coordenador adotou um texto padrão que o modelo já mudou; o
 *   documento segue com o texto ADOTADO (não troca sozinho) e a conferência volta a avisar;
 * - `edited`: texto próprio do coordenador.
 */
export type PcmsoTextSource =
  | "fixed"
  | "default"
  | "default_adopted"
  | "default_adopted_outdated"
  | "edited";

export type ResolvedPcmsoTextBlock = {
  key: string;
  kind: PcmsoTextBlockKind;
  title: string;
  reference: string | null;
  body: string;
  source: PcmsoTextSource;
  /** Versão do bloco no banco; `null` para fixo e padrão não revisado. */
  version: number | null;
  authorName: string | null;
  authoredAt: string | null;
};

/** Todos os blocos do catálogo, em ordem, com o texto efetivo e a proveniência. */
export function resolvePcmsoTextBlocks(
  current: readonly CurrentPcmsoTextBlock[],
): ResolvedPcmsoTextBlock[] {
  const byKey = new Map(current.map((row) => [row.key, row]));
  return PCMSO_TEXT_BLOCKS.map((block): ResolvedPcmsoTextBlock => {
    const base = {
      key: block.key,
      kind: block.kind,
      title: block.title,
      reference: block.reference,
    };
    const row = block.kind === "editable" ? byKey.get(block.key) : undefined;
    if (!row)
      return {
        ...base,
        body: block.defaultBody,
        source: block.kind === "fixed" ? "fixed" : "default",
        version: null,
        authorName: null,
        authoredAt: null,
      };
    const provenance = {
      version: row.version,
      authorName: row.authorName || null,
      authoredAt: row.authoredAt,
    };
    if (row.revertedToDefault) {
      const outdated = row.adoptedDefaultSha256 !== pcmsoTextSha256(block.defaultBody);
      const adopted = row.body?.trim();
      return {
        ...base,
        body: outdated && adopted ? adopted : block.defaultBody,
        source: outdated ? "default_adopted_outdated" : "default_adopted",
        ...provenance,
      };
    }
    const own = row.body?.trim();
    return {
      ...base,
      body: own ? own : block.defaultBody,
      source: own ? "edited" : "default",
      ...provenance,
    };
  });
}

export type PcmsoTextBlockPending = {
  key: string;
  title: string;
  /** `not_reviewed`: nunca revisado; `template_updated`: modelo atualizado desde a adoção. */
  reason: "not_reviewed" | "template_updated";
};

/**
 * Blocos editáveis que pedem revisão do coordenador: ainda no texto padrão sem revisão, ou com
 * texto padrão adotado que o modelo já atualizou.
 */
export function pcmsoTextBlocksOnDefault(
  current: readonly CurrentPcmsoTextBlock[],
): PcmsoTextBlockPending[] {
  return resolvePcmsoTextBlocks(current).flatMap(
    ({ key, title, source }): PcmsoTextBlockPending[] =>
      source === "default"
        ? [{ key, title, reason: "not_reviewed" }]
        : source === "default_adopted_outdated"
          ? [{ key, title, reason: "template_updated" }]
          : [],
  );
}

export const PCMSO_TEXT_SOURCE_LABELS: Record<PcmsoTextSource, string> = {
  fixed: "Texto fixo do modelo",
  default: "Texto padrão do modelo, ainda não revisado pelo médico responsável",
  default_adopted: "Texto padrão do modelo, adotado pelo médico responsável",
  default_adopted_outdated:
    "Texto padrão adotado pelo médico responsável; o modelo foi atualizado desde a adoção",
  edited: "Texto do médico responsável",
};

/**
 * Texto padrão do bloco `health_actions` até o modelo `pcmso-texto-2026.12-2`, quando ainda não
 * havia cadastro de campanhas (dizia que a seção de campanhas constava como pendente).
 */
export const PCMSO_HEALTH_ACTIONS_DEFAULT_BEFORE_CAMPAIGNS =
  "As ações de saúde do ciclo de planejamento, como campanhas, ações educativas e acompanhamentos coletivos, são definidas pelo médico responsável a partir dos riscos do PGR e dos resultados agregados do programa. O registro dessas ações no sistema ainda não está disponível: enquanto isso, a seção de campanhas consta como pendente neste documento.";

/** Primeiro modelo de texto com a seção de campanhas de saúde (NOB-108). */
export const PCMSO_TEXT_TEMPLATE_WITH_CAMPAIGNS = "pcmso-texto-2026.12-3";

/** Ordem de versões `pcmso-texto-AAAA.MM-N` (N numérico); formato desconhecido → `null`. */
function templateVersionOrder(version: string): [number, number, number] | null {
  const match = /^pcmso-texto-(\d{4})\.(\d{2})-(\d+)$/.exec(version.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function templateBefore(version: string, reference: string): boolean {
  const a = templateVersionOrder(version);
  const b = templateVersionOrder(reference);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/**
 * O bloco `health_actions` vigente da empresa (editado ou adotado) foi gravado num modelo anterior
 * às campanhas de saúde e ainda fala em "pendente": a conferência pede revisão (aviso, não
 * bloqueia). O texto do médico nunca é reescrito.
 */
export function healthActionsTextPredatesCampaigns(
  current: readonly CurrentPcmsoTextBlock[],
): boolean {
  const row = current.find((block) => block.key === "health_actions");
  const body = row?.body?.trim();
  return (
    !!row &&
    !!body &&
    /pendente/i.test(body) &&
    templateBefore(row.templateVersion, PCMSO_TEXT_TEMPLATE_WITH_CAMPAIGNS)
  );
}

/**
 * Conteúdo v6: se o texto efetivo de `health_actions` é EXATAMENTE o padrão antigo (que dizia
 * "pendente"), usa o padrão atual, que remete à seção de campanhas. Texto editado pelo médico com
 * qualquer diferença fica como está.
 */
export function withCurrentHealthActionsDefault<T extends { key: string; body: string }>(
  blocks: readonly T[],
): T[] {
  const current = getPcmsoTextBlock("health_actions")!.defaultBody;
  return blocks.map((block) =>
    block.key === "health_actions" &&
    block.body.trim() === PCMSO_HEALTH_ACTIONS_DEFAULT_BEFORE_CAMPAIGNS
      ? { ...block, body: current }
      : block,
  );
}
