import type { RiskControlContext } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import type { RiskAssessmentFillContext } from "@/shared/domains/pgr/ai-risk-assessment-fill";
import type { GesRiskContext } from "@/shared/domains/pgr/ai-risk-suggestion";

import type { BenchCase, ScenarioKey } from "./types";

type Scenario = {
  key: ScenarioKey;
  ges: GesRiskContext;
  assessment: RiskAssessmentFillContext;
  control: RiskControlContext;
};

const SCENARIOS: Scenario[] = [
  {
    key: "vibracao",
    ges: {
      name: "Operação de ferramentas pneumáticas",
      processDescription:
        "Perfuração e rompimento de piso de concreto com martelete pneumático durante a maior parte do turno.",
      constructionType: "Galpão industrial",
      ceilingHeight: "8 m",
      floor: "Concreto",
      roof: "Telha metálica",
      lighting: "Natural e artificial",
      ventilation: "Natural",
      otherCharacteristics: null,
      roles: [
        { title: "Operador de martelete", workerCount: 4 },
        { title: "Ajudante de obras", workerCount: 3 },
      ],
    },
    assessment: {
      agentType: "physical",
      hazard: "Vibração de mãos e braços",
      description:
        "Exposição à vibração transmitida às mãos e aos braços pelo uso contínuo de martelete pneumático.",
      sources: "Martelete pneumático, rompedor de concreto",
      propagation: "Contato direto das mãos com o cabo da ferramenta",
      exposureTime: "4_7h",
      possibleInjuries:
        "Síndrome do túnel do carpo, formigamento e perda de sensibilidade nas mãos",
      hasMeasuredValue: false,
      nr09Eligible: true,
    },
    control: {
      agentType: "physical",
      hazard: "Vibração de mãos e braços",
      description:
        "Exposição à vibração transmitida às mãos e aos braços pelo uso contínuo de martelete pneumático.",
      sources: "Martelete pneumático, rompedor de concreto",
      possibleInjuries:
        "Síndrome do túnel do carpo, formigamento e perda de sensibilidade nas mãos",
      gesName: "Operação de ferramentas pneumáticas",
      processDescription:
        "Perfuração e rompimento de piso de concreto com martelete pneumático durante a maior parte do turno.",
      environment: "Galpão industrial com piso de concreto e ventilação natural",
      roleTitles: ["Operador de martelete", "Ajudante de obras"],
      classification: "substantial",
      riskLevel: 15,
      existingMeasures: [],
    },
  },
  {
    key: "ruido",
    ges: {
      name: "Prensas e estamparia",
      processDescription:
        "Estampagem de chapas metálicas em prensas excêntricas, com operação contínua em dois turnos.",
      constructionType: "Alvenaria",
      ceilingHeight: "6 m",
      floor: "Cimento queimado",
      roof: "Laje de concreto",
      lighting: "Artificial",
      ventilation: "Exaustores",
      otherCharacteristics: "Equipamentos agrupados em um único salão",
      roles: [
        { title: "Operador de prensa", workerCount: 8 },
        { title: "Abastecedor de linha", workerCount: 2 },
      ],
    },
    assessment: {
      agentType: "physical",
      hazard: "Ruído contínuo",
      description:
        "Exposição a ruído contínuo gerado pelo impacto das prensas excêntricas durante toda a jornada.",
      sources: "Prensas excêntricas, esteiras de transporte",
      propagation: "Propagação aérea no salão de produção",
      exposureTime: "gt_7h",
      possibleInjuries: "Perda auditiva induzida por ruído, zumbido, estresse",
      hasMeasuredValue: true,
      nr09Eligible: true,
    },
    control: {
      agentType: "physical",
      hazard: "Ruído contínuo",
      description:
        "Exposição a ruído contínuo gerado pelo impacto das prensas excêntricas durante toda a jornada.",
      sources: "Prensas excêntricas, esteiras de transporte",
      possibleInjuries: "Perda auditiva induzida por ruído, zumbido, estresse",
      gesName: "Prensas e estamparia",
      processDescription:
        "Estampagem de chapas metálicas em prensas excêntricas, com operação contínua em dois turnos.",
      environment: "Salão único de alvenaria, com equipamentos agrupados",
      roleTitles: ["Operador de prensa", "Abastecedor de linha"],
      classification: "intolerable",
      riskLevel: 20,
      existingMeasures: [],
    },
  },
  {
    key: "ergonomico",
    ges: {
      name: "Expedição e movimentação de cargas",
      processDescription:
        "Carga e descarga manual de caixas de até 25 kg em paletes, com empilhamento até a altura dos ombros.",
      constructionType: "Galpão logístico",
      ceilingHeight: "10 m",
      floor: "Piso industrial liso",
      roof: "Telha metálica",
      lighting: "Artificial",
      ventilation: "Natural",
      otherCharacteristics: "Docas com desnível em relação ao piso",
      roles: [
        { title: "Auxiliar de expedição", workerCount: 12 },
        { title: "Conferente", workerCount: 3 },
      ],
    },
    assessment: {
      agentType: "ergonomic",
      hazard: "Levantamento manual de carga",
      description:
        "Levantamento e transporte manual de caixas pesadas com flexão frequente do tronco.",
      sources: "Caixas de 15 a 25 kg, paletes baixos",
      propagation: "Esforço físico direto sobre a coluna e os membros",
      exposureTime: "habitual",
      possibleInjuries: "Lombalgia, hérnia de disco, distensões musculares",
      hasMeasuredValue: false,
      nr09Eligible: false,
    },
    control: {
      agentType: "ergonomic",
      hazard: "Levantamento manual de carga",
      description:
        "Levantamento e transporte manual de caixas pesadas com flexão frequente do tronco.",
      sources: "Caixas de 15 a 25 kg, paletes baixos",
      possibleInjuries: "Lombalgia, hérnia de disco, distensões musculares",
      gesName: "Expedição e movimentação de cargas",
      processDescription:
        "Carga e descarga manual de caixas de até 25 kg em paletes, com empilhamento até a altura dos ombros.",
      environment: "Galpão logístico com docas desniveladas",
      roleTitles: ["Auxiliar de expedição", "Conferente"],
      classification: "substantial",
      riskLevel: 16,
      existingMeasures: [],
    },
  },
  {
    key: "psicossocial",
    ges: {
      name: "Central de atendimento ao cliente",
      processDescription:
        "Atendimento telefônico receptivo com metas de produtividade, monitoramento de ligações e escalas rotativas.",
      constructionType: "Edifício comercial",
      ceilingHeight: "3 m",
      floor: "Carpete",
      roof: "Forro de gesso",
      lighting: "Artificial",
      ventilation: "Ar-condicionado central",
      otherCharacteristics: "Baias compartilhadas e ruído de fundo constante",
      roles: [
        { title: "Atendente", workerCount: 40 },
        { title: "Supervisor de atendimento", workerCount: 4 },
      ],
    },
    assessment: {
      agentType: "psychosocial",
      hazard: "Sobrecarga e pressão por metas",
      description:
        "Pressão por metas de produtividade, tempo de ligação monitorado e contato frequente com clientes em conflito.",
      sources: "Metas individuais, monitoramento de ligações, escalas rotativas",
      propagation: "Organização do trabalho e relações interpessoais",
      exposureTime: "habitual",
      possibleInjuries:
        "Estresse, ansiedade, distúrbios do sono, esgotamento profissional",
      hasMeasuredValue: false,
      nr09Eligible: false,
    },
    control: {
      agentType: "psychosocial",
      hazard: "Sobrecarga e pressão por metas",
      description:
        "Pressão por metas de produtividade, tempo de ligação monitorado e contato frequente com clientes em conflito.",
      sources: "Metas individuais, monitoramento de ligações, escalas rotativas",
      possibleInjuries:
        "Estresse, ansiedade, distúrbios do sono, esgotamento profissional",
      gesName: "Central de atendimento ao cliente",
      processDescription:
        "Atendimento telefônico receptivo com metas de produtividade, monitoramento de ligações e escalas rotativas.",
      environment: "Andar comercial com baias compartilhadas e ruído de fundo",
      roleTitles: ["Atendente", "Supervisor de atendimento"],
      classification: "moderate",
      riskLevel: 9,
      existingMeasures: [],
    },
  },
];

export function buildCases(): BenchCase[] {
  return SCENARIOS.flatMap((scenario): BenchCase[] => [
    {
      id: `${scenario.key}-risk-suggestion`,
      agent: "risk-suggestion",
      scenario: scenario.key,
      input: scenario.ges,
    },
    {
      id: `${scenario.key}-risk-assessment`,
      agent: "risk-assessment",
      scenario: scenario.key,
      input: scenario.assessment,
    },
    {
      id: `${scenario.key}-control-measure`,
      agent: "control-measure",
      scenario: scenario.key,
      input: scenario.control,
    },
  ]);
}

export const BENCH_CASES: readonly BenchCase[] = buildCases();
