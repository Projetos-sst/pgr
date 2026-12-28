import {
  pcmsoHeadcount,
  type PcmsoStructureSources,
} from "@/shared/domains/medicine/pcmso-definitive";

function structureWith(informed: number | null): PcmsoStructureSources {
  return {
    workUnits: [],
    ges: [
      {
        id: "g1",
        name: "Produção",
        workUnitName: "Unidade Fictícia Sede",
        exposedWorkersInformed: informed,
      },
      { id: "g2", name: "Administrativo", workUnitName: "Unidade Fictícia Sede" },
    ],
    gesJobRoles: [
      {
        gesId: "g1",
        jobRoleTitle: "Operador Fictício",
        workerCount: 2,
        workSchedule: null,
      },
      {
        gesId: "g2",
        jobRoleTitle: "Assistente Fictício",
        workerCount: 1,
        workSchedule: null,
      },
    ],
  };
}

describe("pcmsoHeadcount com número de expostos informado", () => {
  it("sem ajuste o total previsto é a soma das funções", () => {
    const h = pcmsoHeadcount({ structure: structureWith(null), scheduleEmployees: null });
    expect(h.totalPlanned).toBe(3);
  });

  it("com ajuste o total previsto usa o efetivo do GES e as linhas seguem calculadas", () => {
    const h = pcmsoHeadcount({ structure: structureWith(9), scheduleEmployees: null });
    expect(h.totalPlanned).toBe(10);
    expect(h.rows.map((r) => [r.ges, r.jobRole, r.planned])).toEqual([
      ["Administrativo", "Assistente Fictício", 1],
      ["Produção", "Operador Fictício", 2],
    ]);
  });

  it("saída sem ajuste é idêntica à de uma estrutura sem o campo", () => {
    const plain = structureWith(null);
    const legacy: PcmsoStructureSources = {
      ...plain,
      ges: plain.ges.map(({ id, name, workUnitName }) => ({ id, name, workUnitName })),
    };
    expect(pcmsoHeadcount({ structure: plain, scheduleEmployees: null })).toEqual(
      pcmsoHeadcount({ structure: legacy, scheduleEmployees: null }),
    );
  });
});
