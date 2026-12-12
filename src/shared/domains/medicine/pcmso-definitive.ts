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
import { HEALTH_RECORDS_FLOOR_MONTHS } from "../retention/health-record-guard";
import { typePeriodicity } from "./exam-plan";
import { getProcedure } from "./procedure-catalog";
import { addMonths } from "./nr7-schedule-rules";
import { PCMSO_CHANGE_KIND_LABELS, type PcmsoChangeKindValue } from "./pcmso-signed";

/**
 * Seções do PCMSO definitivo (conteúdo v7; estrutura da matriz dos modelos do médico, seção 6),
 * montadas só a partir de dados do sistema: cadastro da empresa e da estrutura (unidades, GES,
 * funções, jornada e efetivo), riscos validados do PGR, plano de exames aprovado, campanhas,
 * cronograma nominal e PCMSOs assinados. Puro: sem rede nem banco. O que não existe no cadastro
 * sai como "sem dado" ou "não se aplica"; nenhum número, exame, vacina ou regra é presumido.
 */

/** Texto fixo do anexo para GES sem risco validado (NR-7 7.5.19.1 c, por analogia ao ASO). */
export const NO_SPECIFIC_RISKS_TEXT = "Inexistência de riscos ocupacionais específicos";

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
  ges: readonly { id: string; name: string; workUnitName: string | null }[];
  gesJobRoles: readonly {
    gesId: string;
    jobRoleTitle: string;
    workerCount: number;
    /** Jornada do vínculo GES × função; sem ela, a jornada cadastrada na função. */
    workSchedule: string | null;
  }[];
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

/**
 * Efetivo por GES e função: o previsto na estrutura do PGR (`ges_job_roles.worker_count`) e os
 * trabalhadores ativos no cadastro na data da prévia. Diferenças viram aviso; nenhum número é
 * ajustado.
 */
export function pcmsoHeadcount(
  structure: PcmsoStructureSources,
  employees: readonly EmployeeInput[] | null,
) {
  const gesById = new Map(structure.ges.map((g) => [g.id, g]));
  type Row = {
    ges: string;
    unit: string | null;
    jobRole: string;
    planned: number | null;
    active: number | null;
  };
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
      active: employees ? 0 : null,
    });
  }
  let withoutGes = 0;
  const unitByGes = new Map(structure.ges.map((g) => [norm(g.name), g.workUnitName]));
  for (const employee of employees ?? []) {
    const ges = clean(employee.gesName);
    const role = clean(employee.jobRoleTitle);
    if (!ges || !role) {
      withoutGes += 1;
      continue;
    }
    const k = key(ges, role);
    const row = rows.get(k) ?? {
      ges,
      unit: unitByGes.get(norm(ges)) ?? null,
      jobRole: role,
      planned: null,
      active: 0,
    };
    row.active = (row.active ?? 0) + 1;
    rows.set(k, row);
  }
  const list = [...rows.values()].sort(
    (a, b) => byPt(a.ges, b.ges) || byPt(a.jobRole, b.jobRole),
  );
  const divergences = employees
    ? list
        .filter((row) => row.planned !== row.active)
        .map((row) =>
          row.planned === null
            ? `${row.ges} · ${row.jobRole}: ${row.active} trabalhador(es) ativo(s) sem a função vinculada ao GES na estrutura do PGR.`
            : `${row.ges} · ${row.jobRole}: ${row.planned} previsto(s) na estrutura do PGR e ${row.active} ativo(s) no cadastro de trabalhadores.`,
        )
    : [];
  return {
    basis:
      "Previsto: número de trabalhadores por GES e função na estrutura do PGR. Ativos: trabalhadores com situação ativa no cadastro, na data da prévia. As diferenças são apontadas, não corrigidas.",
    rows: list,
    totalPlanned: list.reduce((sum, row) => sum + (row.planned ?? 0), 0),
    totalActive: employees ? employees.length : null,
    withoutGes: employees ? withoutGes : null,
    divergences,
  };
}

// ── Anexos por GES ──────────────────────────────────────────────────────────

/**
 * Um quadro por GES, com a fonte no PGR e no plano aprovado: unidade, funções, riscos validados por
 * categoria (com o possível agravo) e exames do plano por tipo de exame, com a periodicidade. GES
 * da estrutura sem risco validado sai com {@link NO_SPECIFIC_RISKS_TEXT}. Exame só do plano
 * aprovado: GES sem item no plano sai sem exame, com o aviso, nunca com exame presumido.
 */
export function pcmsoGesAnnexes(input: {
  structure: PcmsoStructureSources | null;
  risks: readonly RiskInput[];
  planItems: readonly PlanItemInput[];
}) {
  type Annex = {
    ges: string;
    unit: string | null;
    jobRoles: Set<string>;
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
        unit: null,
        jobRoles: new Set(),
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
    a.unit = g.workUnitName;
    a.inStructure = true;
    for (const link of structure!.gesJobRoles.filter((l) => l.gesId === g.id))
      a.jobRoles.add(link.jobRoleTitle.trim());
  }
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
      return {
        ges: a.ges,
        unit: a.unit,
        source: a.inStructure
          ? "Estrutura do PGR (GES cadastrado)"
          : "Riscos validados ou plano aprovado (GES sem cadastro na estrutura)",
        jobRoles: [...a.jobRoles].sort(byPt),
        noRisks: a.risks.length === 0,
        ...(a.risks.length === 0 ? { noRisksText: NO_SPECIFIC_RISKS_TEXT } : {}),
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
      "Quadros montados do PGR (riscos validados para o PCMSO) e do plano de exames aprovado pelo médico responsável, na data da prévia. O exame clínico integra todos os exames ocupacionais (NR-7 7.5.6 e 7.5.7); a periodicidade de cada exame é a do plano aprovado.",
    items,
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

type ScheduleRowInput = { kind: string; status: string; dueMonth: string | null };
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
  const periodic = input.scheduleRows?.filter(
    (r) =>
      r.kind === "planned" &&
      r.status !== "overdue" &&
      r.dueMonth &&
      inCycle.has(r.dueMonth),
  );
  const overdue =
    input.scheduleRows?.filter((r) => r.kind === "planned" && r.status === "overdue")
      .length ?? 0;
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
