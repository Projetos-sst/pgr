import {
  measurementUnitLabel,
  measurementUnitSchema,
  riskAgentTypeLabel,
  riskAgentTypeSchema,
  type MeasurementUnit,
  type RiskAgentType,
} from "./risks";

export type EsocialGap = "no_match" | "broad";

export type CatalogAgent = {
  name: string;
  units: readonly MeasurementUnit[];
  source: string;
  esocialCode: string | null;
  esocialGap?: EsocialGap;
};

const QUALITATIVE: readonly MeasurementUnit[] = ["qualitative_na"];
const UNITS = measurementUnitSchema.options;
const OUTSIDE_SUFFIX = "(fora do usual do grupo)";

export const RISK_AGENT_CATALOG: Record<RiskAgentType, readonly CatalogAgent[]> = {
  physical: [
    {
      name: "Ruído contínuo ou intermitente",
      units: ["db_a"],
      source: "NR-15, Anexo 1",
      esocialCode: "02.01.001",
    },
    {
      name: "Ruído de impacto",
      units: ["db_c"],
      source: "NR-15, Anexo 2",
      esocialCode: "02.01.001",
    },
    {
      name: "Vibração de mãos e braços",
      units: ["m_s2"],
      source: "NR-15, Anexo 8",
      esocialCode: "02.01.002",
    },
    {
      name: "Vibração de corpo inteiro",
      units: ["m_s2"],
      source: "NR-15, Anexo 8",
      esocialCode: "02.01.003",
    },
    {
      name: "Calor",
      units: ["celsius"],
      source: "NR-15, Anexo 3",
      esocialCode: "02.01.014",
    },
    {
      name: "Frio",
      units: QUALITATIVE,
      source: "NR-15, Anexo 9",
      esocialCode: null,
      esocialGap: "no_match",
    },
    {
      name: "Umidade",
      units: QUALITATIVE,
      source: "NR-15, Anexo 10",
      esocialCode: null,
      esocialGap: "no_match",
    },
    {
      name: "Radiações não ionizantes",
      units: QUALITATIVE,
      source: "NR-15, Anexo 7",
      esocialCode: null,
      esocialGap: "no_match",
    },
    {
      name: "Radiações ionizantes",
      units: QUALITATIVE,
      source: "NR-15, Anexo 5",
      esocialCode: "02.01.006",
    },
    {
      name: "Pressão atmosférica anormal",
      units: QUALITATIVE,
      source: "NR-15, Anexo 6",
      esocialCode: "02.01.015",
    },
  ],
  chemical: [
    {
      name: "Gases e vapores",
      units: ["ppm", "mg_m3"],
      source: "NR-15, Anexo 11",
      esocialCode: null,
      esocialGap: "broad",
    },
    {
      name: "Poeiras minerais com sílica livre",
      units: ["mg_m3", "percent"],
      source: "NR-15, Anexo 12",
      esocialCode: "01.18.001",
    },
    {
      name: "Fibras de asbesto",
      units: ["f_cm3"],
      source: "NR-15, Anexo 12",
      esocialCode: "01.02.001",
    },
    {
      name: "Fumos metálicos",
      units: ["mg_m3"],
      source: "NR-15, Anexos 11 e 12",
      esocialCode: null,
      esocialGap: "broad",
    },
    {
      name: "Benzeno",
      units: ["ppm", "mg_m3"],
      source: "NR-15, Anexo 13-A",
      esocialCode: "01.03.001",
    },
    {
      name: "Chumbo",
      units: ["mg_m3"],
      source: "NR-15, Anexo 11",
      esocialCode: "01.08.001",
    },
    {
      name: "Manganês",
      units: ["mg_m3"],
      source: "NR-15, Anexo 12",
      esocialCode: "01.14.001",
    },
    {
      name: "Óleo diesel e derivados de petróleo",
      units: QUALITATIVE,
      source: "NR-15, Anexo 13",
      esocialCode: "01.17.001",
    },
    {
      name: "Carvão mineral",
      units: ["mg_m3"],
      source: "NR-15, Anexo 12",
      esocialCode: "01.07.001",
    },
    {
      name: "n-Hexano",
      units: ["ppm", "mg_m3"],
      source: "NR-15, Anexo 11",
      esocialCode: "01.19.005",
    },
  ],
  biological: [
    {
      name: "Vírus, bactérias e fungos",
      units: QUALITATIVE,
      source: "NR-15, Anexo 14",
      esocialCode: null,
      esocialGap: "broad",
    },
    {
      name: "Parasitas e protozoários",
      units: QUALITATIVE,
      source: "NR-15, Anexo 14",
      esocialCode: null,
      esocialGap: "broad",
    },
    {
      name: "Esgoto (galerias, fossas e tanques)",
      units: QUALITATIVE,
      source: "NR-15, Anexo 14",
      esocialCode: "03.01.005",
    },
    {
      name: "Coleta e industrialização do lixo",
      units: QUALITATIVE,
      source: "NR-15, Anexo 14",
      esocialCode: "03.01.007",
    },
    {
      name: "Contato com pacientes com doença infectocontagiosa",
      units: QUALITATIVE,
      source: "NR-15, Anexo 14",
      esocialCode: "03.01.001",
    },
  ],
  ergonomic: [
    { name: "Postura inadequada", units: QUALITATIVE, source: "NR-17", esocialCode: null },
    {
      name: "Levantamento e transporte manual de cargas",
      units: QUALITATIVE,
      source: "NR-17",
      esocialCode: null,
    },
    {
      name: "Movimentos repetitivos",
      units: QUALITATIVE,
      source: "NR-17",
      esocialCode: null,
    },
    {
      name: "Iluminação inadequada",
      units: ["lux"],
      source: "NR-17 e NHO 11",
      esocialCode: null,
    },
    { name: "Ritmo excessivo", units: QUALITATIVE, source: "NR-17", esocialCode: null },
    { name: "Jornada prolongada", units: QUALITATIVE, source: "NR-17", esocialCode: null },
    { name: "Monotonia", units: QUALITATIVE, source: "NR-17", esocialCode: null },
  ],
  mechanical: [
    {
      name: "Máquinas e equipamentos sem proteção",
      units: QUALITATIVE,
      source: "NR-12",
      esocialCode: null,
    },
    {
      name: "Ferramentas manuais ou motorizadas",
      units: QUALITATIVE,
      source: "NR-12",
      esocialCode: null,
    },
  ],
  accident: [
    {
      name: "Queda de diferente nível",
      units: QUALITATIVE,
      source: "NR-35",
      esocialCode: null,
    },
    { name: "Choque elétrico", units: QUALITATIVE, source: "NR-10", esocialCode: null },
    {
      name: "Incêndio ou explosão",
      units: QUALITATIVE,
      source: "NR-23",
      esocialCode: null,
    },
    {
      name: "Colisão ou atropelamento",
      units: QUALITATIVE,
      source: "NR-11",
      esocialCode: null,
    },
    { name: "Queda de carga", units: QUALITATIVE, source: "NR-11", esocialCode: null },
    { name: "Tombamento", units: QUALITATIVE, source: "NR-11", esocialCode: null },
  ],
  psychosocial: [
    {
      name: "Sobrecarga de trabalho",
      units: QUALITATIVE,
      source: "NR-01 e NR-17",
      esocialCode: null,
    },
    {
      name: "Assédio e violência no trabalho",
      units: QUALITATIVE,
      source: "NR-01 e NR-17",
      esocialCode: null,
    },
    {
      name: "Baixa autonomia",
      units: QUALITATIVE,
      source: "NR-01 e NR-17",
      esocialCode: null,
    },
    {
      name: "Turno noturno",
      units: QUALITATIVE,
      source: "NR-01 e NR-17",
      esocialCode: null,
    },
    {
      name: "Trabalho isolado",
      units: QUALITATIVE,
      source: "NR-01 e NR-17",
      esocialCode: null,
    },
  ],
};

const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();

export type ObservedRiskGroup = {
  agentType: RiskAgentType;
  hazards: readonly string[];
};

export const OBSERVED_RISKS: readonly ObservedRiskGroup[] =
  riskAgentTypeSchema.options.map((agentType) => ({
    agentType,
    hazards: RISK_AGENT_CATALOG[agentType].map((agent) => agent.name),
  }));

export function normalizeRiskText(value: string | null | undefined): string {
  return normalize(value ?? "")
    .replace(/\s+/g, " ")
    .replace(/[\s.,;:!?]+$/u, "");
}

export type RiskKeyInput = {
  agentType: string;
  hazard?: string | null;
  description?: string | null;
};

export function riskKey(input: RiskKeyInput): string {
  const hazard = normalizeRiskText(input.hazard);
  const text = hazard !== "" ? hazard : normalizeRiskText(input.description);
  return `${input.agentType}|${text}`;
}

function categoryAgents(agentType: string): readonly CatalogAgent[] {
  const category = riskAgentTypeSchema.safeParse(agentType);
  return category.success ? RISK_AGENT_CATALOG[category.data] : [];
}

function exactAgent(
  agentType: string,
  hazard: string | null | undefined,
): CatalogAgent | undefined {
  const name = normalize(hazard ?? "");
  return categoryAgents(agentType).find((agent) => normalize(agent.name) === name);
}

function matchingAgents(
  agentType: string,
  hazard: string | null | undefined,
): readonly CatalogAgent[] {
  const named = exactAgent(agentType, hazard);
  return named ? [named] : categoryAgents(agentType);
}

export function catalogEsocialCode(
  agentType: string,
  hazard: string | null | undefined,
): string | null {
  return exactAgent(agentType, hazard)?.esocialCode ?? null;
}

export function catalogEsocialGap(
  agentType: string,
  hazard: string | null | undefined,
): EsocialGap | null {
  return exactAgent(agentType, hazard)?.esocialGap ?? null;
}

export function catalogAgentNames(agentType: string): string[] {
  return categoryAgents(agentType).map((agent) => agent.name);
}

export function usualUnits(agentType: string, hazard?: string | null): MeasurementUnit[] {
  const usual = new Set([
    ...QUALITATIVE,
    ...matchingAgents(agentType, hazard).flatMap((agent) => agent.units),
  ]);
  return UNITS.filter((unit) => usual.has(unit));
}

export type CatalogUnitCheck = {
  agentType: RiskAgentType;
  hazard: string | null;
  unit: MeasurementUnit | null;
};

export function isUsualUnit(check: CatalogUnitCheck): boolean {
  return (
    check.unit !== null && usualUnits(check.agentType, check.hazard).includes(check.unit)
  );
}

export function unitCatalogNotice(check: CatalogUnitCheck): string | null {
  if (check.unit === null || isUsualUnit(check)) return null;
  const usual = usualUnits(check.agentType, check.hazard)
    .map(measurementUnitLabel)
    .join(", ");
  return `A unidade ${measurementUnitLabel(check.unit)} não está entre as usuais do grupo ${riskAgentTypeLabel(check.agentType)} (${usual}). O registro continua válido; confira a unidade.`;
}

export function unitOptionsFor(agentType: string): { value: string; label: string }[] {
  const usual = categoryAgents(agentType).length > 0 ? usualUnits(agentType) : UNITS;
  const outside = UNITS.filter((unit) => !usual.includes(unit));
  return [
    ...usual.map((unit) => ({ value: unit, label: measurementUnitLabel(unit) })),
    ...outside.map((unit) => ({
      value: unit,
      label: `${measurementUnitLabel(unit)} ${OUTSIDE_SUFFIX}`,
    })),
  ];
}
