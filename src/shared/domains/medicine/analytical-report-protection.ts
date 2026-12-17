import {
  SMALL_CELL,
  SUPPRESSED_CELL,
  suppressSmallCell,
  type ResultCell,
} from "./analytical-report";

/**
 * Proteção estatística hierárquica da alínea c (NOB-110, F4; conteúdo v5). Decisão de produto pela
 * LGPD e pela recomendação ANAMT-RQ-18, não exigência da NR-7. Estende a regra v4 (C-06) a três
 * níveis: grupo do recorte (unidade, GES ou função) → procedimento → total geral.
 *
 * 1. Formação dos grupos só com dados não clínicos (realizados, trabalhadores distintos e efetivo
 *    do grupo; nunca alterados ou normais): grupo sozinho só com pelo menos `K_GROUP` realizados,
 *    `K_GROUP` trabalhadores distintos e efetivo de `K_GROUP`; os demais vão para "Demais grupos",
 *    que absorve o menor grupo publicado até chegar ao mínimo. Sem dois grupos publicáveis, o
 *    recorte daquele procedimento não sai.
 * 2. Em cada linha, a regra v4 (`protectRow`): menos de 3 realizados → as quatro células "<3";
 *    alterados ou normais de 1 a 2 → os dois "*".
 * 3. Propagação: célula protegida num grupo protege a mesma coluna no procedimento e no total;
 *    coluna protegida no pai sem nenhum filho protegido protege a mesma coluna do menor filho em
 *    que a marca esconda algum resultado (a soma dos filhos reabriria o pai). Linha com uma só
 *    célula protegida ganha o par alterados/normais (uma célula sozinha sai por subtração). Cada
 *    recorte particiona UMA linha de procedimento: somar procedimentos diferentes num recorte
 *    (ex.: vários "9999") publicaria só as margens de uma tabela cruzada, e as margens com os
 *    realizados permitem deduzir células (verificado por força bruta); por isso o recorte de
 *    resultados de "9999" com mais de uma descrição não é publicado (só o de realizados).
 * 4. Retificação (`previous`): toda célula protegida na versão substituída continua protegida;
 *    alterados ou normais publicados nas duas versões só saem se a diferença for 0 ou de pelo menos
 *    `REVISION_DIFF_THRESHOLD`; grupos que mudaram de composição saem com o par protegido.
 * A escolha nunca depende da ordem entre alterados e normais (lição da C-06). Verificado por força
 * bruta nos testes unitários, agrupando as entradas possíveis pela saída publicada.
 */

export const K_CELL = 3;
export const K_GROUP = 5;
export const REVISION_DIFF_THRESHOLD = 3;
export const OTHER_GROUPS_LABEL = "Demais grupos";
export const PROTECTION_RULE_VERSION = "v5-hierarchical";

export const RESULT_KEYS = [
  "altered",
  "normal",
  "withoutInterpretation",
  "resultPending",
] as const;
export type ResultKey = (typeof RESULT_KEYS)[number];
export type ResultCounts = { performed: number } & Record<ResultKey, number>;
export type ProtectedCells = Record<ResultKey, ResultCell>;

type Mark = "none" | "small" | "secondary";

export type HierarchyGroupInput = {
  label: string;
  row: ResultCounts;
  /** Trabalhadores distintos com o procedimento no grupo. */
  workers: number;
  /** Efetivo do grupo no fim do período; `null` = desconhecido (não atinge o mínimo). */
  headcount: number | null;
};

export type HierarchyBreakdownInput = {
  key: string;
  label: string;
  /** Procedimento (chave) do recorte: cada recorte particiona uma única linha de procedimento. */
  procedureKey: string;
  groups: readonly HierarchyGroupInput[];
};

/** Células publicadas de uma versão anterior (retificação), por chave de linha. */
export type ProtectedSnapshot = {
  cells: Readonly<Record<string, ProtectedCells>>;
  /** Rótulos publicados sozinhos (sem "Demais grupos") de cada recorte publicado. */
  breakdowns: Readonly<Record<string, readonly string[]>>;
};

export type HierarchyInput = {
  overall: ResultCounts;
  procedures: readonly { key: string; row: ResultCounts }[];
  breakdowns?: readonly HierarchyBreakdownInput[];
  /**
   * Retificação: células publicadas das versões anteriores do MESMO período. Passe TODAS (a
   * substituída e as que ela substituiu): o limiar vale contra cada uma, senão diferenças pequenas
   * entre versões não consecutivas da cadeia continuariam legíveis.
   */
  previous?: ProtectedSnapshot | readonly ProtectedSnapshot[] | null;
  kGroup?: number;
  revisionDiffThreshold?: number;
};

export type ProtectedGroup = {
  label: string;
  others: boolean;
  performed: number;
  cells: ProtectedCells;
};

export type ProtectedBreakdown = {
  key: string;
  label: string;
  published: boolean;
  reason: string | null;
  groups: ProtectedGroup[];
};

export type HierarchyOutput = {
  overall: ProtectedCells;
  procedures: Record<string, ProtectedCells>;
  breakdowns: ProtectedBreakdown[];
};

export const snapshotKey = {
  total: () => "total",
  procedure: (key: string) => `p:${key}`,
  group: (breakdown: string, label: string) => `g:${breakdown}:${label}`,
};

const byLabel = (a: { label: string }, b: { label: string }) =>
  a.label.localeCompare(b.label, "pt-BR");

const sumRows = (rows: readonly ResultCounts[]): ResultCounts => ({
  performed: rows.reduce((s, r) => s + r.performed, 0),
  altered: rows.reduce((s, r) => s + r.altered, 0),
  normal: rows.reduce((s, r) => s + r.normal, 0),
  withoutInterpretation: rows.reduce((s, r) => s + r.withoutInterpretation, 0),
  resultPending: rows.reduce((s, r) => s + r.resultPending, 0),
});

export type FormedGroup = {
  label: string;
  others: boolean;
  row: ResultCounts;
  workers: number;
  headcount: number;
};

/**
 * Formação dos grupos de um recorte (passo 1), só com dados não clínicos. Devolve os grupos
 * publicáveis (o "Demais grupos" por último) ou o motivo de o recorte não sair.
 */
export function formGroups(
  groups: readonly HierarchyGroupInput[],
  kGroup = K_GROUP,
): { groups: FormedGroup[]; reason: string | null } {
  const withExams = groups.filter((g) => g.row.performed > 0);
  const eligible = (g: HierarchyGroupInput) =>
    g.row.performed >= kGroup && g.workers >= kGroup && (g.headcount ?? 0) >= kGroup;
  let alone = withExams.filter(eligible);
  const others = withExams.filter((g) => !eligible(g));
  const total = (
    list: readonly HierarchyGroupInput[],
    f: (g: HierarchyGroupInput) => number,
  ) => list.reduce((s, g) => s + f(g), 0);
  const othersOk = () =>
    others.length === 0 ||
    (total(others, (g) => g.row.performed) >= kGroup &&
      total(others, (g) => g.workers) >= kGroup &&
      total(others, (g) => g.headcount ?? 0) >= kGroup);
  while (!othersOk() && alone.length) {
    const smallest = [...alone].sort(
      (a, b) => a.row.performed - b.row.performed || byLabel(a, b),
    )[0];
    alone = alone.filter((g) => g !== smallest);
    others.push(smallest);
  }
  if (!othersOk())
    return {
      groups: [],
      reason: `Recorte não publicado: os grupos não somam ${kGroup} realizados, ${kGroup} trabalhadores e efetivo de ${kGroup} (grupo mínimo).`,
    };
  if (alone.length + (others.length ? 1 : 0) < 2)
    return {
      groups: [],
      reason:
        "Recorte não publicado: só um grupo atinge o mínimo, e ele repetiria a linha do procedimento.",
    };
  const formed: FormedGroup[] = [...alone].sort(byLabel).map((g) => ({
    label: g.label,
    others: false,
    row: g.row,
    workers: g.workers,
    headcount: g.headcount ?? 0,
  }));
  if (others.length)
    formed.push({
      label: OTHER_GROUPS_LABEL,
      others: true,
      row: sumRows(others.map((g) => g.row)),
      workers: total(others, (g) => g.workers),
      headcount: total(others, (g) => g.headcount ?? 0),
    });
  return { groups: formed, reason: null };
}

/** Regra v4 de uma linha (C-06): menos de 3 realizados → "<3"; 1–2 alterados/normais → par "*". */
function protectRow(row: ResultCounts): Mark[] {
  if (row.performed === 0) return RESULT_KEYS.map(() => "none");
  if (row.performed < K_CELL) return RESULT_KEYS.map(() => "small");
  const small = (k: ResultKey) => suppressSmallCell(row[k], row.performed) === SMALL_CELL;
  if (small("altered") || small("normal"))
    return RESULT_KEYS.map((k) =>
      k === "altered" || k === "normal" ? "secondary" : "none",
    );
  return RESULT_KEYS.map(() => "none");
}

const ALTERED = 0;
const NORMAL = 1;

type Node = {
  key: string;
  label: string;
  row: ResultCounts;
  marks: Mark[];
};

/** Marca a coluna `c`; linha com uma só célula marcada ganha o par alterados/normais na hora. */
function mark(node: Node, c: number): boolean {
  if (node.marks[c] !== "none" || node.row.performed === 0) return false;
  const kind: Mark = node.row.performed < K_CELL ? "small" : "secondary";
  node.marks[c] = kind;
  if (node.marks.filter((m) => m !== "none").length === 1)
    for (const pair of [ALTERED, NORMAL])
      if (node.marks[pair] === "none") node.marks[pair] = kind;
  return true;
}

const marked = (node: Node, c: number) => node.marks[c] !== "none";

function cellsOf(node: Node): ProtectedCells {
  return Object.fromEntries(
    RESULT_KEYS.map((k, c) => [
      k,
      node.marks[c] === "none"
        ? node.row[k]
        : node.marks[c] === "small"
          ? SMALL_CELL
          : SUPPRESSED_CELL,
    ]),
  ) as ProtectedCells;
}

export function protectHierarchy(input: HierarchyInput): HierarchyOutput {
  const kGroup = input.kGroup ?? K_GROUP;
  const threshold = input.revisionDiffThreshold ?? REVISION_DIFF_THRESHOLD;
  const snapshots: readonly ProtectedSnapshot[] = !input.previous
    ? []
    : Array.isArray(input.previous)
      ? (input.previous as readonly ProtectedSnapshot[])
      : [input.previous as ProtectedSnapshot];
  const total: Node = {
    key: snapshotKey.total(),
    label: "Total",
    row: input.overall,
    marks: RESULT_KEYS.map((): Mark => "none"),
  };
  const procedures = new Map<string, Node>(
    input.procedures.map((p) => [
      p.key,
      {
        key: snapshotKey.procedure(p.key),
        label: p.key,
        row: p.row,
        marks: protectRow(p.row),
      },
    ]),
  );
  type Unit = {
    key: string;
    label: string;
    parents: Node[];
    groups: (Node & { others: boolean })[];
    reason: string | null;
  };
  const units: Unit[] = (input.breakdowns ?? []).map((b) => {
    const { groups, reason } = formGroups(b.groups, kGroup);
    return {
      key: b.key,
      label: b.label,
      parents: [procedures.get(b.procedureKey)].filter((n): n is Node => !!n),
      groups: groups.map((g) => ({
        key: snapshotKey.group(b.key, g.label),
        label: g.label,
        row: g.row,
        marks: protectRow(g.row),
        others: g.others,
      })),
      reason,
    };
  });
  const allNodes: Node[] = [
    total,
    ...procedures.values(),
    ...units.flatMap((u) => u.groups),
  ];

  // Passo 4 (retificação): união das marcas antigas, limiar de diferença e grupos recompostos,
  // contra CADA versão anterior do período (não só a imediatamente substituída).
  for (const previous of snapshots) {
    for (const node of allNodes) {
      const before = previous.cells[node.key];
      if (!before) continue;
      RESULT_KEYS.forEach((k, c) => {
        if (typeof before[k] === "string") mark(node, c);
      });
      for (const c of [ALTERED, NORMAL]) {
        const k = RESULT_KEYS[c];
        const old = before[k];
        if (typeof old !== "number" || marked(node, c)) continue;
        const diff = Math.abs(node.row[k] - old);
        if (diff > 0 && diff < threshold) {
          mark(node, ALTERED);
          mark(node, NORMAL);
        }
      }
    }
    for (const unit of units) {
      const before = previous.breakdowns[unit.key];
      if (!before || !unit.groups.length) continue;
      const now = unit.groups.filter((g) => !g.others).map((g) => g.label);
      const same =
        now.length === before.length && now.every((label) => before.includes(label));
      if (same) continue;
      for (const group of unit.groups)
        if (group.others || !before.includes(group.label)) {
          mark(group, ALTERED);
          mark(group, NORMAL);
        }
    }
  }

  // Passo 3: propagação até estabilizar (as marcas só aumentam). No sentido pai → filho, o alvo é o
  // menor filho em que a marca esconde ao menos um resultado: as células que ficariam publicadas
  // são públicas, então a escolha não usa nada além do que já sai.
  const hiddenMass = (node: Node, c: number) => {
    const after = node.marks.map((m, i) => m !== "none" || i === c);
    if (after.filter(Boolean).length === 1) {
      after[ALTERED] = true;
      after[NORMAL] = true;
    }
    return RESULT_KEYS.reduce((s, k, i) => s + (after[i] ? node.row[k] : 0), 0);
  };
  // A coluna está de fato escondida se as células marcadas da linha somam mais que zero (somando
  // zero, todas valem 0 e equivalem a publicadas).
  const hides = (node: Node, c: number) =>
    marked(node, c) &&
    RESULT_KEYS.reduce((s, k, i) => s + (marked(node, i) ? node.row[k] : 0), 0) > 0;
  const target = (nodes: readonly Node[], c: number) =>
    [...nodes]
      .filter((n) => n.row.performed > 0 && !hides(n, c) && hiddenMass(n, c) > 0)
      .sort(
        (a, b) => a.row.performed - b.row.performed || a.label.localeCompare(b.label),
      )[0];
  let changed = true;
  while (changed) {
    changed = false;
    RESULT_KEYS.forEach((_, c) => {
      for (const unit of units) {
        if (!unit.groups.length) continue;
        if (unit.groups.some((g) => marked(g, c)))
          for (const parent of unit.parents) changed = mark(parent, c) || changed;
        if (
          unit.parents.some((p) => hides(p, c)) &&
          !unit.groups.some((g) => hides(g, c))
        ) {
          const child = target(unit.groups, c);
          if (child) changed = mark(child, c) || changed;
        }
      }
      const list = [...procedures.values()];
      if (list.some((p) => marked(p, c))) changed = mark(total, c) || changed;
      if (hides(total, c) && !list.some((p) => hides(p, c))) {
        const child = target(list, c);
        if (child) changed = mark(child, c) || changed;
      }
    });
  }

  return {
    overall: cellsOf(total),
    procedures: Object.fromEntries(
      [...procedures.entries()].map(([key, node]) => [key, cellsOf(node)]),
    ),
    breakdowns: units.map((unit) => ({
      key: unit.key,
      label: unit.label,
      published: unit.groups.length > 0,
      reason: unit.reason,
      groups: unit.groups.map((g) => ({
        label: g.label,
        others: g.others,
        performed: g.row.performed,
        cells: cellsOf(g),
      })),
    })),
  };
}
