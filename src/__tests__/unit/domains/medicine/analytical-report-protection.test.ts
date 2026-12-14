/**
 * Proteção hierárquica da alínea c (NOB-110, F4; conteúdo v5): grupo → procedimento → total, grupo
 * mínimo, propagação e limiar de diferença na retificação. Força bruta em configurações pequenas:
 * quem conhece o algoritmo enumera todas as entradas compatíveis com a saída publicada e nenhuma
 * célula protegida pode ter valor único. Fictício.
 */
import {
  protectResultTable,
  type ResultCell,
} from "@/shared/domains/medicine/analytical-report";
import {
  formGroups,
  OTHER_GROUPS_LABEL,
  protectHierarchy,
  RESULT_KEYS,
  snapshotKey,
  type HierarchyInput,
  type HierarchyOutput,
  type ProtectedSnapshot,
  type ResultCounts,
} from "@/shared/domains/medicine/analytical-report-protection";

const row = (
  altered: number,
  normal: number,
  without = 0,
  pending = 0,
): ResultCounts => ({
  performed: altered + normal + without + pending,
  altered,
  normal,
  withoutInterpretation: without,
  resultPending: pending,
});
const sum = (rows: ResultCounts[]): ResultCounts =>
  rows.reduce(
    (s, r) => ({
      performed: s.performed + r.performed,
      altered: s.altered + r.altered,
      normal: s.normal + r.normal,
      withoutInterpretation: s.withoutInterpretation + r.withoutInterpretation,
      resultPending: s.resultPending + r.resultPending,
    }),
    row(0, 0),
  );

/** Composições (alterados, normais, sem interpretação) de `n` realizados. */
function compositions(n: number): ResultCounts[] {
  const out: ResultCounts[] = [];
  for (let a = 0; a <= n; a++)
    for (let b = 0; a + b <= n; b++) out.push(row(a, b, n - a - b));
  return out;
}

function product<T>(lists: T[][]): T[][] {
  return lists.reduce<T[][]>(
    (acc, list) => acc.flatMap((prefix) => list.map((item) => [...prefix, item])),
    [[]],
  );
}

type Leaf = { procedure: string; group: string; performed: number; headcount: number };
type Config = {
  leaves: Leaf[];
  /** Recortes: chave → procedimento particionado. */
  units: Record<string, string>;
  kGroup: number;
};

function buildInput(config: Config, values: ResultCounts[]): HierarchyInput {
  const procedures = [...new Set(config.leaves.map((l) => l.procedure))];
  const procedureRows = procedures.map((p) => ({
    key: p,
    row: sum(values.filter((_, i) => config.leaves[i].procedure === p)),
  }));
  return {
    overall: sum(procedureRows.map((p) => p.row)),
    procedures: procedureRows,
    kGroup: config.kGroup,
    breakdowns: Object.entries(config.units).map(([key, procedure]) => {
      const groups = [
        ...new Set(
          config.leaves.filter((l) => l.procedure === procedure).map((l) => l.group),
        ),
      ];
      return {
        key,
        label: key,
        procedureKey: procedure,
        groups: groups.map((g) => {
          const idx = config.leaves
            .map((l, i) => (l.group === g && l.procedure === procedure ? i : -1))
            .filter((i) => i >= 0);
          return {
            label: g,
            row: sum(idx.map((i) => values[i])),
            workers: sum(idx.map((i) => values[i])).performed,
            headcount: config.leaves[idx[0]].headcount,
          };
        }),
      };
    }),
  };
}

/** Valores brutos de cada célula publicada (mesmas chaves da saída), pela mesma formação. */
function rawCells(input: HierarchyInput): Record<string, ResultCounts> {
  const out: Record<string, ResultCounts> = { total: input.overall };
  for (const p of input.procedures) out[`p:${p.key}`] = p.row;
  for (const b of input.breakdowns ?? [])
    for (const g of formGroups(b.groups, input.kGroup).groups)
      out[`g:${b.key}:${g.label}`] = g.row;
  return out;
}

function outputCells(
  output: HierarchyOutput,
): Record<string, Record<string, ResultCell>> {
  const out: Record<string, Record<string, ResultCell>> = { total: output.overall };
  for (const [key, cells] of Object.entries(output.procedures)) out[`p:${key}`] = cells;
  for (const b of output.breakdowns)
    for (const g of b.groups) out[`g:${b.key}:${g.label}`] = g.cells;
  return out;
}

function snapshotOf(output: HierarchyOutput): ProtectedSnapshot {
  return {
    cells: Object.fromEntries(
      Object.entries(outputCells(output)).map(([k, v]) => [k, v as never]),
    ),
    breakdowns: Object.fromEntries(
      output.breakdowns
        .filter((b) => b.published)
        .map((b) => [b.key, b.groups.filter((g) => !g.others).map((g) => g.label)]),
    ),
  };
}

/**
 * Agrupa as entradas pela saída publicada e devolve as células protegidas com um único valor
 * possível no grupo (dedutíveis por quem conhece o algoritmo).
 */
function derivable(
  cases: {
    signature: string;
    outputs: Record<string, Record<string, ResultCell>>[];
    raws: Record<string, ResultCounts>[];
  }[],
  versions?: readonly number[],
): string[] {
  const classes = new Map<string, typeof cases>();
  for (const c of cases)
    classes.set(c.signature, [...(classes.get(c.signature) ?? []), c]);
  const problems: string[] = [];
  for (const [signature, members] of classes) {
    const first = members[0];
    first.outputs.forEach((cells, version) => {
      if (versions && !versions.includes(version)) return;
      for (const [key, published] of Object.entries(cells))
        for (const k of RESULT_KEYS) {
          if (typeof published[k] === "number") continue;
          const values = new Set(members.map((m) => m.raws[version][key]?.[k]));
          // Zero deduzido equivale a publicar 0 (permitido desde a v2): não identifica ninguém.
          if (values.size < 2 && !values.has(0))
            problems.push(`${signature} → v${version} ${key}.${k}`);
        }
    });
  }
  return problems;
}

function bruteForce(config: Config): { checked: number; problems: string[] } {
  const lists = config.leaves.map((l) => compositions(l.performed));
  const cases = product(lists).map((values) => {
    const input = buildInput(config, values);
    const output = protectHierarchy(input);
    const cells = outputCells(output);
    return {
      signature: JSON.stringify(cells),
      outputs: [cells],
      raws: [rawCells(input)],
    };
  });
  return { checked: cases.length, problems: derivable(cases) };
}

describe("protectHierarchy (v5)", () => {
  it("sem recorte e sem retificação, repete exatamente a proteção v4 (C-06)", () => {
    let seed = 20261213;
    const next = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 8) % n;
    };
    for (let t = 0; t < 300; t++) {
      const rows = Array.from({ length: 1 + next(3) }, () =>
        row(next(4), next(4), next(3), next(2)),
      ).filter((r) => r.performed > 0);
      if (!rows.length) continue;
      const overall = sum(rows);
      const v4 = protectResultTable([overall, ...rows]);
      const v5 = protectHierarchy({
        overall,
        procedures: rows.map((r, i) => ({ key: `p${i}`, row: r })),
      });
      expect([v5.overall, ...rows.map((_, i) => v5.procedures[`p${i}`])]).toEqual(v4);
    }
  });

  it("grupo mínimo: pequenos vão para 'Demais grupos', que absorve o menor publicado; um só grupo não sai", () => {
    const g = (label: string, performed: number, headcount: number | null) => ({
      label,
      row: row(0, performed),
      workers: performed,
      headcount,
    });
    // C (efetivo 2) e D (3 realizados) vão para Demais (3 + 4 = 7 realizados).
    expect(
      formGroups([g("A", 6, 10), g("B", 8, 10), g("C", 4, 2), g("D", 3, 10)]).groups.map(
        (x) => [x.label, x.row.performed],
      ),
    ).toEqual([
      ["A", 6],
      ["B", 8],
      [OTHER_GROUPS_LABEL, 7],
    ]);
    // Demais com 2 realizados absorve o menor publicado (A, 6).
    expect(
      formGroups([g("A", 6, 10), g("B", 8, 10), g("C", 2, 10)]).groups.map((x) => [
        x.label,
        x.row.performed,
      ]),
    ).toEqual([
      ["B", 8],
      [OTHER_GROUPS_LABEL, 8],
    ]);
    // Efetivo desconhecido não atinge o mínimo.
    expect(formGroups([g("A", 6, null), g("B", 8, 10)]).groups).toEqual([]);
    // Um só grupo repetiria o procedimento.
    expect(formGroups([g("A", 6, 10), g("B", 1, 10)]).reason).toMatch(/um grupo/);
    expect(formGroups([g("A", 3, 10), g("B", 1, 10)]).reason).toMatch(/grupo mínimo/);
  });

  it("a formação dos grupos não muda quando só alterados e normais mudam", () => {
    const groupsWith = (a: number) => [
      { label: "A", row: row(a, 6 - a), workers: 6, headcount: 9 },
      { label: "B", row: row(0, 3, 1), workers: 4, headcount: 9 },
      { label: "C", row: row(2, 4), workers: 6, headcount: 3 },
    ];
    const labels = (a: number) =>
      formGroups(groupsWith(a)).groups.map((g) => [g.label, g.row.performed]);
    for (let a = 0; a <= 6; a++) expect(labels(a)).toEqual(labels(0));
  });

  it("propaga a célula protegida do grupo ao procedimento e ao total geral", () => {
    const groups = [
      { label: "GES 1", row: row(1, 9), workers: 10, headcount: 12 },
      { label: "GES 2", row: row(5, 5), workers: 10, headcount: 12 },
    ];
    const out = protectHierarchy({
      overall: sum([groups[0].row, groups[1].row, row(4, 6)]),
      procedures: [
        { key: "0281", row: sum([groups[0].row, groups[1].row]) },
        { key: "0693", row: row(4, 6) },
      ],
      breakdowns: [{ key: "0281", label: "0281", procedureKey: "0281", groups }],
    });
    // 0281 sozinho publicaria 6 alterados e 14 normais; o GES 1 (1 alterado) revela por subtração.
    expect(
      out.breakdowns[0].groups.map((g) => [g.label, g.cells.altered, g.cells.normal]),
    ).toEqual([
      ["GES 1", "*", "*"],
      ["GES 2", 5, 5],
    ]);
    expect(out.procedures["0281"]).toMatchObject({ altered: "*", normal: "*" });
    expect(out.procedures["0693"]).toMatchObject({ altered: 4, normal: 6 });
    expect(out.overall).toMatchObject({ altered: "*", normal: "*" });
  });

  describe("força bruta (quem conhece o algoritmo não deduz nenhuma célula protegida)", () => {
    const leaf = (
      procedure: string,
      group: string,
      performed: number,
      headcount = 9,
    ) => ({
      procedure,
      group,
      performed,
      headcount,
    });
    it.each([
      [
        "2 grupos × 1 procedimento",
        {
          leaves: [leaf("P", "A", 3), leaf("P", "B", 4)],
          units: { P: "P" },
          kGroup: 3,
        },
      ],
      [
        "3 grupos × 1 procedimento",
        {
          leaves: [leaf("P", "A", 3), leaf("P", "B", 3), leaf("P", "C", 4)],
          units: { P: "P" },
          kGroup: 3,
        },
      ],
      [
        "3 grupos com um pequeno (Demais grupos)",
        {
          leaves: [leaf("P", "A", 3), leaf("P", "B", 4), leaf("P", "C", 2, 2)],
          units: { P: "P" },
          kGroup: 3,
        },
      ],
      [
        "2 grupos × 2 procedimentos",
        {
          leaves: [
            leaf("P", "A", 3),
            leaf("P", "B", 3),
            leaf("Q", "A", 3),
            leaf("Q", "B", 4),
          ],
          units: { P: "P", Q: "Q" },
          kGroup: 3,
        },
      ],
    ])("%s", (_, config: Config) => {
      const { checked, problems } = bruteForce(config);
      expect(checked).toBeGreaterThan(50);
      expect(problems).toEqual([]);
    });
  });

  describe("retificação (limiar de diferença entre versões)", () => {
    const single = (r: ResultCounts, previous?: ProtectedSnapshot) =>
      protectHierarchy({ overall: r, procedures: [{ key: "P", row: r }], previous });
    const snapshot = (r: ResultCounts) => snapshotOf(single(r));

    it("diferença de 1 e 2 → '*'; 0 e 3 ou mais → publicada", () => {
      const before = snapshot(row(5, 10));
      expect(single(row(5, 10), before).procedures.P).toMatchObject({
        altered: 5,
        normal: 10,
      });
      expect(single(row(6, 10), before).procedures.P).toMatchObject({
        altered: "*",
        normal: "*",
      });
      expect(single(row(7, 10), before).procedures.P).toMatchObject({
        altered: "*",
        normal: "*",
      });
      expect(single(row(8, 10), before).procedures.P).toMatchObject({
        altered: 8,
        normal: 10,
      });
      expect(single(row(5, 13), before).procedures.P).toMatchObject({
        altered: 5,
        normal: 13,
      });
      expect(single(row(5, 9), before).overall).toMatchObject({
        altered: "*",
        normal: "*",
      });
    });

    it("cadeia de retificações: o limiar vale contra TODAS as versões do período (revisão F4, achado 1)", () => {
      // v1 alterados=6; v2=9 (diferença 3 → publica); v3=5: diferença 4 para a v2, mas 1 para a v1.
      const v1 = snapshot(row(6, 10));
      const v2Output = single(row(9, 10), v1);
      expect(v2Output.procedures.P).toMatchObject({ altered: 9, normal: 10 });
      const v2 = snapshotOf(v2Output);
      // Só contra a v2, sairia (o defeito): a v3 publicaria 5 e, com a v1 (6), revelaria 1 pessoa.
      expect(single(row(5, 10), v2).procedures.P).toMatchObject({ altered: 5 });
      const chained = protectHierarchy({
        overall: row(5, 10),
        procedures: [{ key: "P", row: row(5, 10) }],
        previous: [v2, v1],
      });
      expect(chained.procedures.P).toMatchObject({ altered: "*", normal: "*" });
      expect(chained.overall).toMatchObject({ altered: "*", normal: "*" });
    });

    it("toda célula protegida na versão substituída continua protegida (união)", () => {
      const before = snapshot(row(2, 10));
      expect(before.cells[snapshotKey.procedure("P")]).toMatchObject({ altered: "*" });
      expect(single(row(5, 10), before).procedures.P).toMatchObject({
        altered: "*",
        normal: "*",
      });
    });

    it("grupo que mudou de composição sai com o par protegido", () => {
      const input = (c: number, headcountC: number): HierarchyInput => {
        const groups = [
          { label: "A", row: row(5, 5), workers: 10, headcount: 9 },
          { label: "B", row: row(4, 6), workers: 10, headcount: 9 },
          { label: "C", row: row(3, c), workers: 3 + c, headcount: headcountC },
        ];
        const all = sum(groups.map((g) => g.row));
        return {
          overall: all,
          procedures: [{ key: "P", row: all }],
          breakdowns: [{ key: "P", label: "P", procedureKey: "P", groups }],
        };
      };
      const before = snapshotOf(protectHierarchy(input(4, 9)));
      expect(before.breakdowns.P).toEqual(["A", "B", "C"]);
      const after = protectHierarchy({ ...input(4, 2), previous: before });
      expect(after.breakdowns[0].groups.map((g) => [g.label, g.cells.altered])).toEqual([
        ["B", 4],
        [OTHER_GROUPS_LABEL, "*"],
      ]);
    });

    function revisionBruteForce(
      config: Config,
      next: (values: ResultCounts[]) => ResultCounts[][],
      versions?: readonly number[],
    ) {
      const cases: Parameters<typeof derivable>[0] = [];
      for (const old of product(config.leaves.map((l) => compositions(l.performed)))) {
        const oldInput = buildInput(config, old);
        const oldOutput = protectHierarchy(oldInput);
        const snapshot = snapshotOf(oldOutput);
        for (const values of next(old)) {
          const newConfig = {
            ...config,
            leaves: config.leaves.map((l, i) => ({
              ...l,
              performed: values[i].performed,
            })),
          };
          const newInput = { ...buildInput(newConfig, values), previous: snapshot };
          const newOutput = protectHierarchy(newInput);
          const outputs = [outputCells(oldOutput), outputCells(newOutput)];
          cases.push({
            signature: JSON.stringify(outputs),
            outputs,
            raws: [rawCells(oldInput), rawCells(newInput)],
          });
        }
      }
      return { checked: cases.length, problems: derivable(cases, versions) };
    }

    it("força bruta: um procedimento, versão nova com 0 a 3 resultados a mais", () => {
      const config: Config = {
        leaves: [{ procedure: "P", group: "A", performed: 5, headcount: 9 }],
        units: {},
        kGroup: 3,
      };
      const { checked, problems } = revisionBruteForce(config, () =>
        [5, 6, 7, 8].flatMap((n) => compositions(n).map((c) => [c])),
      );
      expect(checked).toBeGreaterThan(1000);
      expect(problems).toEqual([]);
    });

    it("força bruta: dois grupos, realizados de cada grupo mudando em até 1 (sem saber o quê)", () => {
      const config: Config = {
        leaves: [
          { procedure: "P", group: "A", performed: 3, headcount: 9 },
          { procedure: "P", group: "B", performed: 4, headcount: 9 },
        ],
        units: { P: "P" },
        kGroup: 3,
      };
      const around = (n: number) => [n - 1, n, n + 1].flatMap((m) => compositions(m));
      const { checked, problems } = revisionBruteForce(config, () =>
        product([around(3), around(4)]),
      );
      expect(checked).toBeGreaterThan(10000);
      expect(problems).toEqual([]);
    });

    it("força bruta: dois grupos, quem sabe que um exame foi anulado ou acrescentado não deduz a versão nova", () => {
      const config: Config = {
        leaves: [
          { procedure: "P", group: "A", performed: 3, headcount: 9 },
          { procedure: "P", group: "B", performed: 4, headcount: 9 },
        ],
        units: { P: "P" },
        kGroup: 3,
      };
      const { checked, problems } = revisionBruteForce(
        config,
        ([a, b]) => {
          // Exame anulado de um grupo homogêneo (só alterados ou só normais, já publicado assim)
          // fica fora: a versão anterior já dizia a categoria de todos do grupo (limite de qualquer
          // tabela agregada, inclusive v1–v4); a retificação não acrescenta nada sobre ninguém.
          const heterogeneous = (r: ResultCounts) => r.altered > 0 && r.normal > 0;
          const variants = (r: ResultCounts) => [
            r,
            row(r.altered + 1, r.normal, r.withoutInterpretation),
            row(r.altered, r.normal + 1, r.withoutInterpretation),
            ...(heterogeneous(r)
              ? [
                  row(r.altered - 1, r.normal, r.withoutInterpretation),
                  row(r.altered, r.normal - 1, r.withoutInterpretation),
                ]
              : []),
          ];
          return product([variants(a), variants(b)]);
        },
        [1],
      );
      expect(checked).toBeGreaterThan(1000);
      expect(problems).toEqual([]);
    });
  });
});
