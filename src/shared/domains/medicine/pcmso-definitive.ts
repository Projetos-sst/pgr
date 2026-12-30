import { EXAM_TYPE_LABELS, EXAM_TYPES, type ExamType } from "../pgr/health-exams";
import {
  riskAgentTypeLabel,
  riskAgentTypeSchema,
  type RiskAgentType,
} from "../pgr/risks";
import {
  WORK_UNIT_STATUS_LABELS,
  WORK_UNIT_TYPE_LABELS,
  type WorkUnitStatus,
  type WorkUnitType,
} from "../pgr/work-units";
import { dateInSaoPaulo } from "@/shared/dates";
import { HEALTH_RECORDS_FLOOR_MONTHS } from "../retention/health-record-guard";
import { typePeriodicity } from "./exam-plan";
import { getProcedure } from "./procedure-catalog";
import { addMonths } from "./nr7-schedule-rules";
import { PCMSO_CHANGE_KIND_LABELS, type PcmsoChangeKindValue } from "./pcmso-signed";
import { sourceIsLive, type RiskAbsenceDeclarationView } from "./risk-absence";
import type { SourceFreshness } from "./risk-sources";

/**
 * Seções do PCMSO definitivo (conteúdo v7; estrutura da matriz dos modelos do médico, seção 6),
 * montadas só a partir de dados do sistema: cadastro da empresa e da estrutura (unidades, GES,
 * funções, jornada e efetivo), riscos validados do PGR, plano de exames aprovado, campanhas,
 * cronograma nominal e PCMSOs assinados. Puro: sem rede nem banco. O que não existe no cadastro
 * sai como "sem dado" ou "não se aplica"; nenhum número, exame, vacina ou regra é presumido.
 */

/**
 * Texto do anexo para GES com a inexistência de riscos FORMALMENTE declarada (NR-7 7.5.19.1 c, por
 * analogia ao ASO; declaração NOB-156). Nunca sai só da falta de risco validado.
 */
export const NO_SPECIFIC_RISKS_TEXT = "Inexistência de riscos ocupacionais específicos";

/**
 * Situação do inventário de riscos de cada GES no PCMSO (v7):
 * - `validated`: há riscos validados e nada pendente no GES;
 * - `absence_declared` (A): inexistência de riscos declarada pelo profissional autorizado, na
 *   fonte vigente, para o grupo todo ou para todas as funções do GES;
 * - `not_validated` (B): nenhum risco validado e nenhuma declaração (inventário não preenchido);
 * - `awaiting_validation` (C): só riscos aguardando a validação técnica;
 * - `no_source` (D): a empresa não tem fonte de riscos do PGR registrada;
 * - `incomplete` (E): parte do GES avaliada, parte não (risco pendente, função sem risco validado
 *   nem declaração, ou declaração só para algumas funções).
 * Só `absence_declared` gera {@link NO_SPECIFIC_RISKS_TEXT}.
 */
export type GesRiskStatus =
  | "validated"
  | "absence_declared"
  | "not_validated"
  | "awaiting_validation"
  | "no_source"
  | "incomplete";

export const GES_RISK_STATUS_LABELS: Record<GesRiskStatus, string> = {
  validated: "Riscos validados no PGR",
  absence_declared: NO_SPECIFIC_RISKS_TEXT,
  not_validated: "Inventário de riscos do GES ainda não validado",
  awaiting_validation: "Riscos do GES aguardando validação técnica",
  no_source: "Fonte de riscos do PGR ausente",
  incomplete: "Avaliação de riscos do GES incompleta",
};

/** Situações que são pendência do inventário (na conferência e no documento). */
export const GES_RISK_PENDING_STATUSES: readonly GesRiskStatus[] = [
  "not_validated",
  "awaiting_validation",
  "no_source",
  "incomplete",
];

/**
 * Inventário de riscos além dos riscos validados (v7): quantas fontes não substituídas existem, os
 * riscos aguardando validação e as declarações de inexistência de riscos de fonte vigente.
 */
export type PcmsoRiskInventorySource = {
  /** Fontes de riscos não substituídas (a base da proposta de exames); 0 = fonte ausente. */
  sourceCount: number;
  pendingRisks: readonly {
    exposureGroup: string;
    jobRole: string;
    gesId: string | null;
  }[];
  absenceDeclarations: readonly PcmsoAbsenceDeclaration[];
};

export type PcmsoAbsenceDeclaration = {
  gesId: string;
  exposureGroup: string;
  /** Título da função declarada; vazio = grupo todo. */
  jobRole: string;
  jobRoleId: string | null;
  sourceTitle: string;
  sourceVersion: string;
  declaredByName: string | null;
  /** AAAA-MM-DD no fuso do negócio. */
  declaredOn: string | null;
};

/**
 * Inventário a partir das fontes da empresa e das declarações de inexistência (NOB-156): pendentes
 * de fonte não substituída e declarações só de fonte vigente (as mesmas regras do ASO). Puro.
 */
export function pcmsoRiskInventory(
  sources: readonly {
    id: string;
    title: string;
    version: string;
    superseded: boolean;
    freshness: SourceFreshness;
    risks: readonly {
      status: string;
      content: { exposureGroup: string; jobRole?: string; originGesId?: string };
    }[];
  }[],
  declarations: readonly RiskAbsenceDeclarationView[],
): PcmsoRiskInventorySource {
  const notSuperseded = sources.filter((source) => !source.superseded);
  const live = new Map(sources.filter(sourceIsLive).map((source) => [source.id, source]));
  return {
    sourceCount: notSuperseded.length,
    pendingRisks: notSuperseded.flatMap((source) =>
      source.risks
        .filter((risk) => risk.status === "pending")
        .map((risk) => ({
          exposureGroup: risk.content.exposureGroup,
          jobRole: risk.content.jobRole?.trim() ?? "",
          gesId: risk.content.originGesId ?? null,
        })),
    ),
    absenceDeclarations: declarations
      .filter((d) => live.has(d.sourceId))
      // Declaração antiga só com o título (sem a função cadastrada) não vale, como no ASO.
      .filter((d) => d.jobRole === "" || !!d.jobRoleId)
      .map((d) => {
        const source = live.get(d.sourceId)!;
        return {
          gesId: d.gesId,
          exposureGroup: d.exposureGroup,
          jobRole: d.jobRole,
          jobRoleId: d.jobRoleId,
          sourceTitle: source.title,
          sourceVersion: source.version,
          declaredByName: d.declaredByName,
          declaredOn: dateInSaoPaulo(d.declaredAt),
        };
      }),
  };
}

/** Ordem das categorias de risco no anexo: a do modelo de risco do PGR-e. */
export const RISK_CATEGORY_ORDER: readonly RiskAgentType[] = [
  "physical",
  "chemical",
  "biological",
  "ergonomic",
  "psychosocial",
  "mechanical",
  "accident",
];

export const ANALYTICAL_REPORT_OWNERSHIP =
  "O relatório analítico é documento da organização, mantido com ela e com o médico responsável. Ele não é transmitido ao Ministério da Saúde nem a outro órgão: as obrigações de informação (eSocial S-2220 e S-2210, Comunicação de Acidente de Trabalho e notificações compulsórias) seguem fluxos próprios, com leiaute e regra próprios, e o relatório trabalha só com dados agregados.";

// ── Entradas ────────────────────────────────────────────────────────────────

export type PcmsoStructureSources = {
  workUnits: readonly {
    name: string;
    type: string | null;
    status: string;
    city: string | null;
    state: string | null;
  }[];
  ges: readonly {
    id: string;
    name: string;
    workUnitName: string | null;
    exposedWorkersInformed?: number | null;
  }[];
  gesJobRoles: readonly {
    gesId: string;
    /** Função cadastrada (id); ausente nas fontes antigas. */
    jobRoleId?: string | null;
    jobRoleTitle: string;
    workerCount: number;
    /** Jornada do vínculo GES × função; sem ela, a jornada cadastrada na função. */
    workSchedule: string | null;
  }[];
  /**
   * Empregados ativos e afastados no cadastro de trabalhadores, só com a classificação (situação,
   * GES, função e unidade do GES): nenhum nome, documento ou dado de saúde. Ausente = efetivo pelo
   * cronograma nominal (só ativos), sem a contagem de afastados.
   */
  employees?: readonly PcmsoWorkforceEmployee[];
};

export type PcmsoWorkforceEmployee = {
  status: "active" | "on_leave";
  gesName: string | null;
  jobRoleTitle: string | null;
  workUnitName: string | null;
};

export type PcmsoIdentificationSource = {
  nomeFantasia: string | null;
  phone: string | null;
  address: {
    street: string | null;
    number: string | null;
    complement: string | null;
    district: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
  } | null;
};

export type PcmsoSignedRevisionSource = {
  previewVersion: number;
  signedOn: string;
  signerName: string;
  signerRegistration: string;
  signerUf: string;
  replacesId: string | null;
  changeKind: string | null;
  replaceReason: string | null;
};

type RiskInput = {
  exposureGroup: string;
  jobRole: string;
  description: string;
  agentType: string;
  possibleInjuries: string | null;
};

type PlanItemInput = {
  exposureGroup: string;
  jobRole: string;
  procedureCode: string;
  otherDescription: string | null;
  decision: "kept" | "removed";
  examTypes?: readonly ExamType[] | null;
  periodicityMonths?: number | null;
};

type EmployeeInput = {
  gesName: string | null;
  jobRoleTitle: string | null;
};

// ── Identificação ───────────────────────────────────────────────────────────

const clean = (value: string | null | undefined) => {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || null;
};

/** Endereço em uma linha; `null` quando nada do endereço está cadastrado. */
export function formatCompanyAddress(
  address: PcmsoIdentificationSource["address"],
): string | null {
  if (!address) return null;
  const streetLine = [clean(address.street), clean(address.number)]
    .filter(Boolean)
    .join(", ");
  const cityLine = [clean(address.city), clean(address.state)].filter(Boolean).join("/");
  const zip = clean(address.zipCode)?.replace(/\D/g, "") ?? "";
  const parts = [
    [streetLine, clean(address.complement)].filter(Boolean).join(" — "),
    clean(address.district),
    cityLine,
    zip.length === 8 ? `CEP ${zip.slice(0, 5)}-${zip.slice(5)}` : clean(address.zipCode),
  ].filter((part): part is string => !!part);
  return parts.length ? parts.join(" · ") : null;
}

export function pcmsoIdentification(
  source: PcmsoIdentificationSource | null | undefined,
) {
  return {
    nomeFantasia: clean(source?.nomeFantasia),
    address: formatCompanyAddress(source?.address ?? null),
    phone: clean(source?.phone),
  };
}

// ── Unidades, jornadas e efetivo ────────────────────────────────────────────

const byPt = (a: string, b: string) => a.localeCompare(b, "pt-BR");
const norm = (value: string | null | undefined) =>
  (value ?? "").trim().toLocaleLowerCase("pt-BR");

export function pcmsoEstablishments(structure: PcmsoStructureSources) {
  return {
    reference: "NR-1 1.5 (caracterização dos estabelecimentos no PGR)",
    items: [...structure.workUnits]
      .sort((a, b) => byPt(a.name, b.name))
      .map((unit) => ({
        name: unit.name,
        typeLabel:
          unit.type && unit.type in WORK_UNIT_TYPE_LABELS
            ? WORK_UNIT_TYPE_LABELS[unit.type as WorkUnitType]
            : null,
        statusLabel:
          WORK_UNIT_STATUS_LABELS[unit.status as WorkUnitStatus] ?? unit.status,
        location: [clean(unit.city), clean(unit.state)].filter(Boolean).join("/") || null,
      })),
  };
}

export function pcmsoWorkSchedules(structure: PcmsoStructureSources) {
  const gesById = new Map(structure.ges.map((g) => [g.id, g]));
  const items = structure.gesJobRoles
    .map((link) => ({
      ges: gesById.get(link.gesId)?.name ?? "—",
      jobRole: link.jobRoleTitle,
      schedule: clean(link.workSchedule),
    }))
    .sort((a, b) => byPt(a.ges, b.ges) || byPt(a.jobRole, b.jobRole));
  return {
    reference: "NR-1 1.5 (caracterização das atividades no PGR)",
    items,
    missing: items.filter((item) => !item.schedule).length,
  };
}

export const WORKFORCE_SOURCE_REGISTRY =
  "Cadastro de trabalhadores (situação ativo ou afastado)";
export const WORKFORCE_SOURCE_PLANNED =
  "Estrutura do PGR (número de trabalhadores por GES e função)";
export const WORKFORCE_SOURCE_CHARACTERIZATION =
  "Caracterização da empresa (contagem de ativos e afastados no cadastro)";
export const WORKFORCE_SOURCE_SCHEDULE = "Cronograma nominal desta prévia (só ativos)";
const NO_GES_UNIT = "Sem unidade identificada (trabalhador sem GES)";
const GES_WITHOUT_UNIT = "GES sem unidade cadastrada";

/**
 * Efetivo reconciliável (v7): cada número com a fonte e a data de referência. Fontes:
 * - cadastro de trabalhadores (ativos e afastados, com GES, função e unidade do GES);
 * - efetivo previsto na estrutura do PGR (`ges_job_roles.worker_count`);
 * - a contagem da caracterização da empresa (consulta própria do cadastro);
 * - os ativos do cronograma nominal congelado.
 * Distribuição por unidade, por GES e função e os sem classificação (sem GES ou sem função) somam
 * o total do cadastro. Quando duas fontes divergem, as duas aparecem e a divergência é sinalizada;
 * nenhum número é ajustado para fechar o total.
 */
export function pcmsoHeadcount(input: {
  structure: PcmsoStructureSources;
  /** Ativos do cronograma nominal: usados quando a estrutura não traz o cadastro (`employees`). */
  scheduleEmployees: readonly EmployeeInput[] | null;
  /** Contagem da caracterização da empresa (ativos e afastados); `null` = sem dado. */
  characterizationCount?: number | null;
  /** Trabalhadores ativos no cronograma nominal congelado; `null` = sem cronograma. */
  scheduleActiveCount?: number | null;
  /** Data de referência (AAAA-MM-DD) das contagens: a data da prévia. */
  referenceDate?: string | null;
}) {
  const { structure } = input;
  const referenceDate = input.referenceDate ?? null;
  const gesById = new Map(structure.ges.map((g) => [g.id, g]));
  const unitByGes = new Map(structure.ges.map((g) => [norm(g.name), g.workUnitName]));
  // Cadastro: a lista própria (ativos e afastados) ou, sem ela, os ativos do cronograma.
  const registry: PcmsoWorkforceEmployee[] | null = structure.employees
    ? [...structure.employees]
    : input.scheduleEmployees
      ? input.scheduleEmployees.map((e) => ({
          status: "active" as const,
          gesName: e.gesName,
          jobRoleTitle: e.jobRoleTitle,
          workUnitName: null,
        }))
      : null;
  const onLeaveKnown = !!structure.employees;
  type Count = { active: number | null; onLeave: number | null };
  const zero = (): Count => ({
    active: registry ? 0 : null,
    onLeave: registry && onLeaveKnown ? 0 : null,
  });
  const bump = (count: Count, status: string) => {
    if (status === "on_leave") count.onLeave = (count.onLeave ?? 0) + 1;
    else count.active = (count.active ?? 0) + 1;
  };
  type Row = {
    ges: string;
    unit: string | null;
    jobRole: string;
    planned: number | null;
  } & Count;
  const rows = new Map<string, Row>();
  const key = (ges: string, role: string) => `${norm(ges)}\u0000${norm(role)}`;
  for (const link of structure.gesJobRoles) {
    const g = gesById.get(link.gesId);
    const name = g?.name ?? "—";
    rows.set(key(name, link.jobRoleTitle), {
      ges: name,
      unit: g?.workUnitName ?? null,
      jobRole: link.jobRoleTitle,
      planned: link.workerCount,
      ...zero(),
    });
  }
  const withoutGes = zero();
  const withoutJobRole = zero();
  const units = new Map<string, { unit: string } & Count>();
  for (const employee of registry ?? []) {
    const ges = clean(employee.gesName);
    const role = clean(employee.jobRoleTitle);
    const unitName = !ges
      ? NO_GES_UNIT
      : (clean(employee.workUnitName) ?? unitByGes.get(norm(ges)) ?? GES_WITHOUT_UNIT);
    const unit = units.get(unitName) ?? { unit: unitName, ...zero() };
    bump(unit, employee.status);
    units.set(unitName, unit);
    if (!ges) {
      bump(withoutGes, employee.status);
      continue;
    }
    if (!role) {
      bump(withoutJobRole, employee.status);
      continue;
    }
    const k = key(ges, role);
    const row = rows.get(k) ?? {
      ges,
      unit: unitByGes.get(norm(ges)) ?? null,
      jobRole: role,
      planned: null,
      ...zero(),
    };
    bump(row, employee.status);
    rows.set(k, row);
  }
  const list = [...rows.values()].sort(
    (a, b) => byPt(a.ges, b.ges) || byPt(a.jobRole, b.jobRole),
  );
  const byUnit = [...units.values()].sort(
    (a, b) =>
      Number(a.unit === NO_GES_UNIT) - Number(b.unit === NO_GES_UNIT) ||
      byPt(a.unit, b.unit),
  );
  const sum = (values: (number | null)[]) =>
    values.some((v) => v === null) ? null : values.reduce<number>((s, v) => s + v!, 0);
  const active = registry ? registry.filter((e) => e.status !== "on_leave").length : null;
  const onLeave =
    registry && onLeaveKnown
      ? registry.filter((e) => e.status === "on_leave").length
      : null;
  const total = registry ? (onLeaveKnown ? registry.length : null) : null;
  const exposedAdjustment = structure.ges.reduce((acc, g) => {
    if (g.exposedWorkersInformed == null) return acc;
    const calculated = structure.gesJobRoles
      .filter((link) => link.gesId === g.id)
      .reduce((s, link) => s + link.workerCount, 0);
    return acc + g.exposedWorkersInformed - calculated;
  }, 0);
  const totalPlanned =
    list.reduce((s, row) => s + (row.planned ?? 0), 0) + exposedAdjustment;
  const unclassified = sum([
    withoutGes.active,
    withoutGes.onLeave,
    withoutJobRole.active,
    withoutJobRole.onLeave,
  ]);
  const unclassifiedActive = sum([withoutGes.active, withoutJobRole.active]);
  const characterization = input.characterizationCount ?? null;
  const scheduleActive = input.scheduleActiveCount ?? null;

  const divergences: string[] = [];
  // Total do cadastro: com afastados (lista própria) ou, sem ela, só os ativos.
  const registryTotal = total ?? active;
  if (
    characterization !== null &&
    registryTotal !== null &&
    characterization !== registryTotal
  )
    divergences.push(
      `Caracterização da empresa: ${characterization} empregado(s) ativos e afastados; cadastro de trabalhadores lido para o efetivo: ${registryTotal}${
        total === null ? " ativo(s) (afastados não carregados)" : ""
      }. Os dois números são mostrados; nenhum foi ajustado.`,
    );
  if (scheduleActive !== null && active !== null && scheduleActive !== active)
    divergences.push(
      `Cronograma nominal: ${scheduleActive} trabalhador(es) ativo(s); cadastro de trabalhadores: ${active} ativo(s).`,
    );
  if (
    registryTotal !== null &&
    list.some((r) => r.planned !== null) &&
    totalPlanned !== registryTotal
  )
    divergences.push(
      `Efetivo previsto na estrutura do PGR: ${totalPlanned}; empregados no cadastro de trabalhadores: ${registryTotal}${
        total === null ? " ativo(s)" : " (ativos e afastados)"
      }.`,
    );
  if (registry)
    for (const row of list) {
      const registered = sum([row.active, row.onLeave]) ?? row.active ?? 0;
      if (row.planned === registered) continue;
      divergences.push(
        row.planned === null
          ? `${row.ges} · ${row.jobRole}: ${registered} empregado(s) no cadastro sem a função vinculada ao GES na estrutura do PGR.`
          : `${row.ges} · ${row.jobRole}: ${row.planned} previsto(s) na estrutura do PGR e ${registered} no cadastro de trabalhadores${
              onLeaveKnown ? " (ativos e afastados)" : " (ativos)"
            }.`,
      );
    }
  const unclassifiedCount = unclassified ?? unclassifiedActive;
  if (unclassifiedCount)
    divergences.push(
      `${unclassifiedCount} empregado(s) sem GES ou sem função no cadastro: não entram na distribuição por GES e função nem no previsto do PGR.`,
    );

  const sources = [
    {
      key: "total",
      label: "Total de empregados (ativos e afastados)",
      value: total,
      source: WORKFORCE_SOURCE_REGISTRY,
    },
    { key: "active", label: "Ativos", value: active, source: WORKFORCE_SOURCE_REGISTRY },
    {
      key: "on_leave",
      label: "Afastados",
      value: onLeave,
      source: WORKFORCE_SOURCE_REGISTRY,
    },
    {
      key: "unclassified",
      label: "Sem classificação (sem GES ou sem função)",
      value: unclassified ?? unclassifiedActive,
      source: WORKFORCE_SOURCE_REGISTRY,
    },
    {
      key: "planned",
      label: "Efetivo previsto no PGR",
      value: totalPlanned,
      source: WORKFORCE_SOURCE_PLANNED,
    },
    {
      key: "characterization",
      label: "Empregados na caracterização da empresa",
      value: characterization,
      source: WORKFORCE_SOURCE_CHARACTERIZATION,
    },
    {
      key: "schedule",
      label: "Trabalhadores no cronograma nominal",
      value: scheduleActive,
      source: WORKFORCE_SOURCE_SCHEDULE,
    },
  ].map((s) => ({ ...s, referenceDate }));

  return {
    referenceDate,
    basis:
      "Cada número indica a fonte e a data de referência. Previsto: número de trabalhadores por GES e função na estrutura do PGR. Cadastro: empregados com situação ativo ou afastado no cadastro de trabalhadores, classificados pelo GES e pela função do cadastro; a unidade é a do GES. Quando duas fontes divergem, as duas aparecem e a divergência é sinalizada; nenhum número é ajustado.",
    sources,
    byUnit,
    rows: list,
    unclassified: { withoutGes, withoutJobRole },
    totalPlanned,
    totalActive: active,
    totalOnLeave: onLeave,
    total,
    withoutGes: sum([withoutGes.active, withoutGes.onLeave]) ?? withoutGes.active,
    withoutJobRole:
      sum([withoutJobRole.active, withoutJobRole.onLeave]) ?? withoutJobRole.active,
    divergences,
  };
}

/**
 * Totais que precisam fechar entre as seções do efetivo (v7): distribuição por GES e função mais
 * os sem classificação, e distribuição por unidade, contra o total do cadastro; e as fontes
 * externas (caracterização, cronograma, previsto no PGR) contra o cadastro, que só podem divergir
 * com a divergência sinalizada. Lista vazia = reconciliável. Puro; usado nos testes e nas amostras.
 */
export function headcountReconciliationProblems(
  headcount: ReturnType<typeof pcmsoHeadcount>,
): string[] {
  const problems: string[] = [];
  const n = (v: number | null | undefined) => v ?? 0;
  const registryActive = headcount.totalActive;
  const registryOnLeave = headcount.totalOnLeave;
  if (registryActive === null) return problems;
  const rowsActive =
    headcount.rows.reduce((s, r) => s + n(r.active), 0) +
    n(headcount.unclassified.withoutGes.active) +
    n(headcount.unclassified.withoutJobRole.active);
  if (rowsActive !== registryActive)
    problems.push(
      `Ativos por GES e função (${rowsActive}) não fecham com o total de ativos (${registryActive}).`,
    );
  const unitsActive = headcount.byUnit.reduce((s, u) => s + n(u.active), 0);
  if (unitsActive !== registryActive)
    problems.push(
      `Ativos por unidade (${unitsActive}) não fecham com o total de ativos (${registryActive}).`,
    );
  if (registryOnLeave !== null) {
    const rowsOnLeave =
      headcount.rows.reduce((s, r) => s + n(r.onLeave), 0) +
      n(headcount.unclassified.withoutGes.onLeave) +
      n(headcount.unclassified.withoutJobRole.onLeave);
    const unitsOnLeave = headcount.byUnit.reduce((s, u) => s + n(u.onLeave), 0);
    if (rowsOnLeave !== registryOnLeave || unitsOnLeave !== registryOnLeave)
      problems.push(
        `Afastados por GES/função (${rowsOnLeave}) ou por unidade (${unitsOnLeave}) não fecham com o total de afastados (${registryOnLeave}).`,
      );
    if (headcount.total !== registryActive + registryOnLeave)
      problems.push(
        `Total (${headcount.total}) diferente de ativos (${registryActive}) mais afastados (${registryOnLeave}).`,
      );
  }
  const registryTotal = headcount.total ?? registryActive;
  const value = (key: string) =>
    headcount.sources.find((s) => s.key === key)?.value ?? null;
  const flagged = (needle: string) =>
    headcount.divergences.some((d) => d.startsWith(needle));
  const characterization = value("characterization");
  if (
    characterization !== null &&
    characterization !== registryTotal &&
    !flagged("Caracterização")
  )
    problems.push(
      `Caracterização (${characterization}) diverge do cadastro (${registryTotal}) sem sinalização.`,
    );
  const schedule = value("schedule");
  if (schedule !== null && schedule !== registryActive && !flagged("Cronograma nominal"))
    problems.push(
      `Cronograma nominal (${schedule}) diverge dos ativos (${registryActive}) sem sinalização.`,
    );
  const planned = value("planned");
  if (
    planned !== null &&
    headcount.rows.some((r) => r.planned !== null) &&
    planned !== registryTotal &&
    !flagged("Efetivo previsto")
  )
    problems.push(
      `Previsto no PGR (${planned}) diverge do cadastro (${registryTotal}) sem sinalização.`,
    );
  return problems;
}

// ── Anexos por GES ──────────────────────────────────────────────────────────

/**
 * Um quadro por GES, com a fonte no PGR e no plano aprovado: unidade, funções, riscos validados por
 * categoria (com o possível agravo) e exames do plano por tipo de exame, com a periodicidade. A
 * situação do inventário de riscos de cada GES ({@link GesRiskStatus}) vem dos riscos validados,
 * dos pendentes e das declarações de inexistência: só a inexistência declarada gera
 * {@link NO_SPECIFIC_RISKS_TEXT}; a falta de risco validado, sozinha, nunca. Exame só do plano
 * aprovado: GES sem item no plano sai sem exame, com o aviso, nunca com exame presumido.
 */
export function pcmsoGesAnnexes(input: {
  structure: PcmsoStructureSources | null;
  risks: readonly RiskInput[];
  planItems: readonly PlanItemInput[];
  /** Pendentes e declarações; ausente = nenhum conhecido (nunca vira inexistência). */
  inventory?: PcmsoRiskInventorySource | null;
}) {
  type Annex = {
    ges: string;
    gesId: string | null;
    unit: string | null;
    jobRoles: Set<string>;
    /** Funções vinculadas ao GES na estrutura do PGR (id quando houver e título). */
    structureRoles: { id: string | null; title: string }[];
    risks: RiskInput[];
    items: PlanItemInput[];
    inStructure: boolean;
  };
  const annexes = new Map<string, Annex>();
  const annex = (name: string) => {
    const k = norm(name);
    if (!annexes.has(k))
      annexes.set(k, {
        ges: name.trim(),
        gesId: null,
        unit: null,
        jobRoles: new Set(),
        structureRoles: [],
        risks: [],
        items: [],
        inStructure: false,
      });
    return annexes.get(k)!;
  };
  const structure = input.structure;
  for (const g of structure?.ges ?? []) {
    const a = annex(g.name);
    a.ges = g.name.trim();
    a.gesId = g.id;
    a.unit = g.workUnitName;
    a.inStructure = true;
    for (const link of structure!.gesJobRoles.filter((l) => l.gesId === g.id)) {
      a.jobRoles.add(link.jobRoleTitle.trim());
      a.structureRoles.push({
        id: link.jobRoleId ?? null,
        title: link.jobRoleTitle.trim(),
      });
    }
  }
  const inventory = input.inventory ?? null;
  // Sem inventário informado: nenhum pendente nem declaração conhecidos; a fonte conta como
  // presente (a falta dela é bloqueio próprio da conferência).
  const sourceCount = inventory ? inventory.sourceCount : 1;
  const sameGes = (a: Annex, gesId: string | null, name: string) =>
    a.gesId && gesId ? a.gesId === gesId : norm(a.ges) === norm(name);
  for (const risk of input.risks) {
    if (!risk.exposureGroup.trim()) continue;
    const a = annex(risk.exposureGroup);
    a.risks.push(risk);
    if (risk.jobRole.trim()) a.jobRoles.add(risk.jobRole.trim());
  }
  for (const item of input.planItems) {
    if (item.decision !== "kept" || !item.exposureGroup.trim()) continue;
    const a = annex(item.exposureGroup);
    a.items.push(item);
    if (item.jobRole.trim()) a.jobRoles.add(item.jobRole.trim());
  }

  const items = [...annexes.values()]
    .sort((a, b) => byPt(a.ges, b.ges))
    .map((a) => {
      const riskCategories: {
        category: RiskAgentType | "other";
        label: string;
        risks: ReturnType<typeof groupRisks>;
      }[] = RISK_CATEGORY_ORDER.map((category) => ({
        category,
        label: riskAgentTypeLabel(category),
        risks: groupRisks(
          a.risks.filter(
            (r) => riskAgentTypeSchema.safeParse(r.agentType).data === category,
          ),
        ),
      })).filter((c) => c.risks.length);
      const otherRisks = groupRisks(
        a.risks.filter((r) => !riskAgentTypeSchema.safeParse(r.agentType).success),
      );
      if (otherRisks.length)
        riskCategories.push({
          category: "other",
          label: "Outros (categoria não informada no PGR)",
          risks: otherRisks,
        });
      const exams = EXAM_TYPES.map((type) => {
        const rows = new Map<
          string,
          {
            procedureCode: string;
            description: string;
            periodicity: string;
            jobRoles: Set<string>;
            allRoles: boolean;
          }
        >();
        for (const item of a.items) {
          if (!item.examTypes?.includes(type)) continue;
          const description =
            item.otherDescription ??
            getProcedure(item.procedureCode)?.description ??
            item.procedureCode;
          const periodicity = typePeriodicity(type, item.periodicityMonths);
          const k = `${item.procedureCode}\u0000${description}\u0000${periodicity}`;
          const row = rows.get(k) ?? {
            procedureCode: item.procedureCode,
            description,
            periodicity,
            jobRoles: new Set<string>(),
            allRoles: false,
          };
          if (item.jobRole.trim()) row.jobRoles.add(item.jobRole.trim());
          else row.allRoles = true;
          rows.set(k, row);
        }
        return {
          type,
          label: EXAM_TYPE_LABELS[type],
          procedures: [...rows.values()]
            .sort(
              (x, y) =>
                x.procedureCode.localeCompare(y.procedureCode) ||
                byPt(x.description, y.description),
            )
            .map(({ jobRoles, allRoles, ...row }) => ({
              ...row,
              jobRoles:
                allRoles || !jobRoles.size
                  ? "Todas as funções do GES"
                  : [...jobRoles].sort(byPt).join("; "),
            })),
        };
      }).filter((t) => t.procedures.length);
      const examsToDefine = a.items
        .filter((item) => !item.examTypes?.length)
        .map((item) => ({
          procedureCode: item.procedureCode,
          description:
            item.otherDescription ??
            getProcedure(item.procedureCode)?.description ??
            item.procedureCode,
        }));
      const riskStatus = gesRiskStatus(a, {
        sourceCount,
        pending: (inventory?.pendingRisks ?? []).filter((r) =>
          sameGes(a, r.gesId, r.exposureGroup),
        ),
        declarations: (inventory?.absenceDeclarations ?? []).filter((d) =>
          sameGes(a, d.gesId, d.exposureGroup),
        ),
      });
      return {
        ges: a.ges,
        unit: a.unit,
        source: a.inStructure
          ? "Estrutura do PGR (GES cadastrado)"
          : "Riscos validados ou plano aprovado (GES sem cadastro na estrutura)",
        jobRoles: [...a.jobRoles].sort(byPt),
        noRisks: a.risks.length === 0,
        ...(riskStatus.status === "absence_declared"
          ? { noRisksText: NO_SPECIFIC_RISKS_TEXT }
          : {}),
        riskStatus: riskStatus.status,
        riskStatusLabel: GES_RISK_STATUS_LABELS[riskStatus.status],
        riskStatusDetails: riskStatus.details,
        riskCategories,
        exams,
        examsToDefine,
        ...(exams.length || examsToDefine.length
          ? {}
          : {
              noExamsNote:
                "Sem exame no plano aprovado para este GES. Os exames são definidos pelo médico responsável no plano de exames; nenhum exame é presumido.",
            }),
      };
    });
  return {
    reference: "NR-7 7.5.4 a e b; 7.5.19.1 c",
    basis:
      "Quadros montados do PGR (riscos validados para o PCMSO) e do plano de exames aprovado pelo médico responsável, na data da prévia. A inexistência de riscos só consta quando declarada formalmente pelo profissional responsável pela validação dos riscos; a falta de risco validado é pendência do inventário, não inexistência. O exame clínico integra todos os exames ocupacionais (NR-7 7.5.6 e 7.5.7); a periodicidade de cada exame é a do plano aprovado.",
    items,
    /** GES com pendência no inventário de riscos (B a E), na ordem dos anexos. */
    pendingGes: items
      .filter((a) => GES_RISK_PENDING_STATUSES.includes(a.riskStatus))
      .map((a) => ({ ges: a.ges, status: a.riskStatus, label: a.riskStatusLabel })),
  };
}

const brDay = (iso: string | null) =>
  iso
    ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
    : "data não registrada";

/** Situação do inventário de riscos de um GES (ver {@link GesRiskStatus}) e o texto de apoio. */
function gesRiskStatus(
  a: {
    risks: readonly RiskInput[];
    structureRoles: readonly { id: string | null; title: string }[];
    inStructure: boolean;
  },
  context: {
    sourceCount: number;
    pending: readonly { jobRole: string }[];
    declarations: readonly PcmsoAbsenceDeclaration[];
  },
): { status: GesRiskStatus; details: string[] } {
  const { pending, declarations } = context;
  if (context.sourceCount === 0 && !a.risks.length)
    return {
      status: "no_source",
      details: [
        "Nenhuma fonte de riscos do PGR (da plataforma ou externa) registrada para a empresa: os riscos do GES não podem ser descritos.",
      ],
    };
  const groupWide = declarations.filter((d) => d.jobRole === "" && !d.jobRoleId);
  const byRole = declarations.filter((d) => !!d.jobRoleId);
  const declarationText = (d: PcmsoAbsenceDeclaration) =>
    `Declaração de inexistência de riscos ${
      d.jobRole ? `para a função ${d.jobRole}` : "para o grupo todo"
    }: ${d.declaredByName ?? "profissional responsável pela validação dos riscos"}, em ${brDay(
      d.declaredOn,
    )}, sobre a fonte ${d.sourceTitle} (versão ${d.sourceVersion}).`;
  // Funções da estrutura sem risco validado (risco sem função vale para o GES todo) nem declaração.
  const riskRoles = new Set(a.risks.map((r) => norm(r.jobRole)));
  const declaredIds = new Set(byRole.map((d) => d.jobRoleId));
  const declaredTitles = new Set(byRole.map((d) => norm(d.jobRole)));
  const uncovered =
    riskRoles.has("") || groupWide.length
      ? []
      : a.structureRoles.filter(
          (role) =>
            !riskRoles.has(norm(role.title)) &&
            !(role.id ? declaredIds.has(role.id) : declaredTitles.has(norm(role.title))),
        );
  const uncoveredText = uncovered.length
    ? `Funções sem risco validado nem declaração de inexistência de riscos: ${uncovered
        .map((r) => r.title)
        .sort(byPt)
        .join("; ")}.`
    : null;
  const pendingText = pending.length
    ? `${pending.length} risco(s) registrado(s) no PGR para este GES aguardando a validação técnica: não entram no PCMSO até serem validados.`
    : null;
  if (a.risks.length) {
    const details = [pendingText, uncoveredText].filter((d): d is string => !!d);
    return details.length
      ? { status: "incomplete", details: [...details, ...byRole.map(declarationText)] }
      : { status: "validated", details: byRole.map(declarationText) };
  }
  if (pending.length)
    return {
      status: "awaiting_validation",
      details: [pendingText!, ...declarations.map(declarationText)],
    };
  // Inexistência formal: para o grupo todo ou para cada função do GES na estrutura.
  if (groupWide.length || (byRole.length && a.structureRoles.length && !uncovered.length))
    return { status: "absence_declared", details: declarations.map(declarationText) };
  if (byRole.length)
    return {
      status: "incomplete",
      details: [
        ...byRole.map(declarationText),
        uncoveredText ??
          "A declaração não cobre todas as funções do GES: as demais funções não têm avaliação de riscos registrada.",
      ],
    };
  return {
    status: "not_validated",
    details: [
      "Nenhum risco validado e nenhuma declaração de inexistência de riscos para este GES na fonte de riscos vigente. A falta de risco validado não comprova a inexistência de riscos: o inventário do GES precisa ser concluído e validado.",
    ],
  };
}

/**
 * Um risco por linha do anexo: o mesmo risco (descrição e agravo) repetido em várias funções do GES
 * vira uma linha com as funções; risco sem função no PGR vale para todas as funções do GES.
 */
function groupRisks(risks: readonly RiskInput[]) {
  const rows = new Map<
    string,
    {
      description: string;
      possibleInjuries: string | null;
      jobRoles: Set<string>;
      allRoles: boolean;
    }
  >();
  for (const risk of risks) {
    const injuries = clean(risk.possibleInjuries);
    const k = `${norm(risk.description)}\u0000${norm(injuries)}`;
    const row = rows.get(k) ?? {
      description: risk.description.trim(),
      possibleInjuries: injuries,
      jobRoles: new Set<string>(),
      allRoles: false,
    };
    if (risk.jobRole.trim()) row.jobRoles.add(risk.jobRole.trim());
    else row.allRoles = true;
    rows.set(k, row);
  }
  return [...rows.values()].map(({ jobRoles, allRoles, ...row }) => ({
    ...row,
    jobRoles: allRoles || !jobRoles.size ? null : [...jobRoles].sort(byPt).join("; "),
  }));
}

// ── Controle de revisões ────────────────────────────────────────────────────

export function pcmsoRevisionHistory(signed: readonly PcmsoSignedRevisionSource[]) {
  return {
    reference: "NR-7 7.5.1; 7.5.5",
    note: "Versões do PCMSO assinadas pelo médico responsável e registradas no sistema. Cada versão assinada substitui a anterior, que permanece arquivada.",
    items: signed.map((s) => ({
      previewVersion: s.previewVersion,
      signedOn: s.signedOn,
      nature: !s.replacesId
        ? "Emissão"
        : s.changeKind && s.changeKind in PCMSO_CHANGE_KIND_LABELS
          ? PCMSO_CHANGE_KIND_LABELS[s.changeKind as PcmsoChangeKindValue]
          : "Substituição",
      reason: clean(s.replaceReason),
      signer: `${s.signerName} · CRM ${s.signerRegistration}/${s.signerUf}`,
    })),
  };
}

// ── Guarda da documentação ──────────────────────────────────────────────────

export function pcmsoRecordRetention() {
  return {
    floorMonths: HEALTH_RECORDS_FLOOR_MONTHS,
    reference: "NR-7 7.6.1.1",
    text: `Piso de guarda aplicado pelo sistema aos registros de saúde: no mínimo ${HEALTH_RECORDS_FLOOR_MONTHS} meses (20 anos) após o desligamento do empregado (NR-7 7.6.1.1), contados do último registro quando ele for mais tardio (Lei nº 13.787/2018, art. 6º), salvo prazo maior previsto nos Anexos da NR-7. O sistema recusa a exclusão de registro de saúde antes desse prazo.`,
  };
}

// ── Cronograma anual de ações ───────────────────────────────────────────────

type ScheduleRowInput = {
  kind: string;
  status: string;
  dueMonth: string | null;
  /** Tipos de exame da linha do cronograma nominal (NOB-110, D1: só `periodic` conta como periódico). */
  examTypes: readonly string[];
};
type CampaignInput = {
  theme: string;
  periodStart: string;
  periodEnd: string;
  responsibleName: string;
  statusLabel: string;
};

const monthKey = (iso: string) => iso.slice(0, 7);

/** Meses do ciclo de planejamento (AAAA-MM), do mês da data-base ao do fim do ciclo. */
export function cycleMonths(cycle: { start: string; end: string }) {
  const months: { key: string; label: string }[] = [];
  let cursor = `${monthKey(cycle.start)}-01`;
  const last = monthKey(cycle.end);
  while (monthKey(cursor) <= last && months.length < 13) {
    months.push({
      key: monthKey(cursor),
      label: `${cursor.slice(5, 7)}/${cursor.slice(2, 4)}`,
    });
    cursor = addMonths(cursor, 1);
  }
  return months;
}

/**
 * Cronograma anual de ações (programado), mês a mês no ciclo. Só o que tem data no sistema entra
 * em mês: periódicos do cronograma nominal (contagem por mês), campanhas da empresa (período) e o
 * próximo relatório analítico (12 meses após o fim do período do último finalizado, NR-7 7.6.2).
 * O resto sai em texto ("sob demanda", "a definir"). Rótulo em texto, nunca só cor.
 */
export function pcmsoAnnualActionSchedule(input: {
  cycle: { start: string; end: string };
  scheduleRows: readonly ScheduleRowInput[] | null;
  campaigns: readonly CampaignInput[];
  lastFinalizedReportPeriodEnd: string | null;
}) {
  const months = cycleMonths(input.cycle);
  const inCycle = new Set(months.map((m) => m.key));
  type Row = {
    action: string;
    responsible: string;
    cells: string[] | null;
    text: string | null;
    status: string | null;
  };
  const rows: Row[] = [];
  // D1 (NOB-110): a linha e a nota são de exames PERIÓDICOS; admissional previsto ou atrasado (do
  // cronograma nominal) não entra na contagem nem na nota. Só composições novas: o conteúdo
  // arquivado guarda o cronograma calculado e não é recomposto.
  const plannedPeriodic =
    input.scheduleRows?.filter(
      (r) => r.kind === "planned" && r.examTypes.includes("periodic"),
    ) ?? null;
  const periodic = plannedPeriodic?.filter(
    (r) => r.status !== "overdue" && r.dueMonth && inCycle.has(r.dueMonth),
  );
  const overdue = plannedPeriodic?.filter((r) => r.status === "overdue").length ?? 0;
  rows.push(
    periodic && periodic.length
      ? {
          action: "Exames periódicos (cronograma nominal)",
          responsible: "Organização e médicos examinadores",
          cells: months.map((m) => {
            const n = periodic.filter((r) => r.dueMonth === m.key).length;
            return n ? String(n) : "";
          }),
          text: null,
          status: null,
        }
      : {
          action: "Exames periódicos (cronograma nominal)",
          responsible: "Organização e médicos examinadores",
          cells: null,
          text: input.scheduleRows
            ? "Sem exame periódico com mês previsto no ciclo"
            : "Sem dado: cronograma nominal não composto",
          status: null,
        },
  );
  rows.push({
    action:
      "Exames admissional, de retorno ao trabalho, de mudança de riscos e demissional",
    responsible: "Organização e médicos examinadores",
    cells: null,
    text: "Sob demanda, nos prazos da NR-7",
    status: null,
  });
  for (const c of [...input.campaigns].sort(
    (a, b) => a.periodStart.localeCompare(b.periodStart) || byPt(a.theme, b.theme),
  )) {
    const start = monthKey(c.periodStart);
    const end = monthKey(c.periodEnd);
    rows.push({
      action: `Campanha: ${c.theme}`,
      responsible: c.responsibleName,
      cells: months.map((m) => (m.key >= start && m.key <= end ? "P" : "")),
      text: null,
      status: c.statusLabel,
    });
  }
  const reportEnd = input.lastFinalizedReportPeriodEnd
    ? addMonths(input.lastFinalizedReportPeriodEnd, 12)
    : null;
  rows.push(
    reportEnd && inCycle.has(monthKey(reportEnd))
      ? {
          action: "Relatório analítico anual (NR-7 7.6.2)",
          responsible: "Médico responsável pelo PCMSO",
          cells: months.map((m) => (m.key === monthKey(reportEnd) ? "P" : "")),
          text: null,
          status: null,
        }
      : {
          action: "Relatório analítico anual (NR-7 7.6.2)",
          responsible: "Médico responsável pelo PCMSO",
          cells: null,
          text: reportEnd
            ? `Período do próximo relatório termina em ${reportEnd.slice(8, 10)}/${reportEnd.slice(5, 7)}/${reportEnd.slice(0, 4)}, fora deste ciclo`
            : "A definir: nenhum relatório analítico finalizado",
          status: null,
        },
  );
  rows.push({
    action: "Apresentação do relatório analítico (NR-7 7.6.5)",
    responsible: "Médico responsável e organização",
    cells: null,
    text: "Após a finalização do relatório; data registrada no sistema",
    status: null,
  });
  rows.push({
    action: "Revisão do PCMSO (NR-7 7.5.1)",
    responsible: "Médico responsável pelo PCMSO",
    cells: null,
    text: "Sempre que houver gatilho de revisão (ver controle de revisões)",
    status: null,
  });
  return {
    months,
    rows,
    legend:
      "Número: quantidade de exames periódicos previstos no mês. P: ação programada no mês. Texto: ação sem mês fixo. O realizado é acompanhado no relatório analítico.",
    overdueNote: overdue
      ? `${overdue} exame(s) periódico(s) já atrasado(s) na data da prévia, fora da contagem mensal: ver o cronograma nominal.`
      : null,
  };
}
