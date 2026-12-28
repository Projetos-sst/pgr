import { addMonths } from "@/shared/domains/medicine/nr7-schedule-rules";

/**
 * Guarda mínima do prontuário de um trabalhador (NOB-110, F2a). Função pura: só datas, nenhum
 * conteúdo clínico. Bases (matriz normativa 04, R24):
 * - NR-7 7.6.1.1: no mínimo 20 anos (240 meses) após o desligamento (piso, salvo os Anexos);
 * - Lei 13.787/2018 art. 6º: eliminação só depois de 20 anos do último registro (vale a mais longa);
 * - NR-7 Anexo V 4.1 (cancerígenos): no mínimo 40 anos após o desligamento;
 * - NR-7 Anexo V 5.4 (radiação ionizante): até o empregado completar 75 anos e no mínimo 30 anos
 *   após o desligamento.
 * Padrões conservadores (decisões pendentes D2.1 e D2.3 do desenho F2): vale a data mais tardia
 * entre todas as bases; exposição desconhecida ao Anexo V conta como exposição. Sem a data de
 * nascimento, a regra dos 75 anos não é calculável e o prazo fica "indeterminado" (nunca menor).
 * Nenhum prazo fora da matriz (benzeno e outros anexos: D2.4, pendente) é inventado aqui.
 */
export const HEALTH_RECORDS_FLOOR_MONTHS = 240;
const CARCINOGEN_MONTHS = 480;
const IONIZING_AFTER_DISMISSAL_MONTHS = 360;
const IONIZING_AGE_MONTHS = 75 * 12;

export type AnnexVExposure = "yes" | "no" | "unknown";

export type HealthRecordGuardInput = {
  employeeStatus: "active" | "on_leave" | "dismissed";
  dismissalDate: string | null;
  /** Data do registro de saúde mais recente do trabalhador (exame, complementar, nota, ASO...). */
  lastRecordOn: string | null;
  birthDate: string | null;
  annexV: { carcinogen: AnnexVExposure; ionizingRadiation: AnnexVExposure };
};

export type HealthRecordGuardBasis = {
  reference: string;
  description: string;
  until: string | null;
};

export type HealthRecordGuard = {
  status: "not_started" | "computed" | "indeterminate";
  minimumUntil: string | null;
  bases: HealthRecordGuardBasis[];
  pending: string[];
};

const exposed = (value: AnnexVExposure) => value !== "no";
const latest = (dates: string[]) => dates.reduce((a, b) => (b > a ? b : a));

export function healthRecordGuard(input: HealthRecordGuardInput): HealthRecordGuard {
  const pending: string[] = [];
  const dismissal = input.employeeStatus === "dismissed" ? input.dismissalDate : null;
  const after = (months: number) => (dismissal ? addMonths(dismissal, months) : null);

  const bases: HealthRecordGuardBasis[] = [
    {
      reference: "NR-7 7.6.1.1",
      description: "20 anos após o desligamento",
      until: after(HEALTH_RECORDS_FLOOR_MONTHS),
    },
    {
      reference: "Lei 13.787/2018 art. 6º",
      description: "20 anos após o último registro",
      until:
        dismissal && input.lastRecordOn
          ? addMonths(input.lastRecordOn, HEALTH_RECORDS_FLOOR_MONTHS)
          : null,
    },
  ];
  if (exposed(input.annexV.carcinogen))
    bases.push({
      reference: "NR-7 Anexo V 4.1",
      description:
        input.annexV.carcinogen === "yes"
          ? "Cancerígenos: 40 anos após o desligamento"
          : "Cancerígenos (exposição não informada, tratada como exposta): 40 anos após o desligamento",
      until: after(CARCINOGEN_MONTHS),
    });
  let ionizingUnknownAge = false;
  if (exposed(input.annexV.ionizingRadiation)) {
    const age75 = input.birthDate
      ? addMonths(input.birthDate, IONIZING_AGE_MONTHS)
      : null;
    const plus30 = after(IONIZING_AFTER_DISMISSAL_MONTHS);
    ionizingUnknownAge = !input.birthDate;
    bases.push({
      reference: "NR-7 Anexo V 5.4",
      description:
        input.annexV.ionizingRadiation === "yes"
          ? "Radiação ionizante: até os 75 anos e no mínimo 30 anos após o desligamento"
          : "Radiação ionizante (exposição não informada, tratada como exposta): até os 75 anos e no mínimo 30 anos após o desligamento",
      until: age75 && plus30 ? latest([age75, plus30]) : null,
    });
  }

  if (input.employeeStatus !== "dismissed")
    return { status: "not_started", minimumUntil: null, bases, pending };
  if (!input.dismissalDate) pending.push("Informe a data de desligamento.");
  if (ionizingUnknownAge) pending.push("Informe a data de nascimento.");
  if (pending.length)
    return { status: "indeterminate", minimumUntil: null, bases, pending };

  const dates = bases.map((b) => b.until).filter((d): d is string => d !== null);
  return { status: "computed", minimumUntil: latest(dates), bases, pending };
}
