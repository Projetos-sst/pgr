import {
  actionCycleMonths,
  addMonthKey,
  monthOf,
  type ActionCategory,
  type ActionSourceKind,
  type ExamScope,
} from "./action-schedule";
import type { ExamType } from "../pgr/health-exams";
import { addMonths } from "./nr7-schedule-rules";

/**
 * Ações padrão sugeridas para o ciclo (NOB-110, F5a; §5.5 do desenho). Nunca inventam data: sem
 * fonte de mês, a ação nasce "a definir" (`plannedMonths = []`). Sob demanda nunca tem mês. Os
 * textos de "por quê" trazem a referência normativa; nada clínico.
 */

export type SuggestedAction = {
  category: ActionCategory;
  sourceKind: ActionSourceKind;
  examType: ExamType | null;
  examScope: ExamScope | null;
  healthCampaignId: string | null;
  what: string;
  who: string;
  how: string;
  where: string;
  why: string;
  plannedMonths: string[];
  notes: string | null;
};

export type ExistingActionKey = {
  category: string;
  sourceKind: string;
  examType: string | null;
  examScope: string | null;
  healthCampaignId: string | null;
};

/** Chave de idempotência da sugestão (categoria, fonte, exame e campanha). */
export const actionKey = (a: ExistingActionKey) =>
  [
    a.category,
    a.sourceKind,
    a.examType ?? "",
    a.examScope ?? "",
    a.healthCampaignId ?? "",
  ].join("|");

const VACCINATION = /vacina|imuniza|influenza/i;

export function isVaccinationCampaign(c: { theme: string; catalogCode: string | null }) {
  return (
    VACCINATION.test(c.theme) ||
    VACCINATION.test(c.catalogCode ?? "") ||
    /IMUNIZACAO|VACINACAO/.test(c.catalogCode ?? "")
  );
}

const clip = (text: string) => (text.length > 2000 ? `${text.slice(0, 1997)}...` : text);

export function suggestDefaultActions(input: {
  startMonth: string;
  existing: readonly ExistingActionKey[];
  /** Data de assinatura da última versão do PCMSO arquivada (nula = nenhuma). */
  lastSignedPcmsoOn: string | null;
  /** Fim do período do último relatório analítico finalizado (nulo = nenhum). */
  lastFinalizedReportPeriodEnd: string | null;
  campaigns: readonly {
    id: string;
    theme: string;
    catalogCode: string | null;
    periodStart: string;
    periodEnd: string;
    status: string;
    responsibleName: string;
    targetAudience: string;
  }[];
  /** O cronograma nominal do ciclo tem admissional previsto (trabalhador sem exame na empresa)? */
  nominalAdmissional: { clinical: boolean; complementary: boolean };
}): SuggestedAction[] {
  const months = actionCycleMonths(input.startMonth).map((m) => m.key);
  const inCycle = (key: string | null) => (key && months.includes(key) ? key : null);
  const out: SuggestedAction[] = [];
  const base = { examType: null, examScope: null, healthCampaignId: null, notes: null };

  const pcmsoMonth = input.lastSignedPcmsoOn
    ? inCycle(monthOf(addMonths(input.lastSignedPcmsoOn, 12)))
    : null;
  out.push(
    input.lastSignedPcmsoOn
      ? {
          ...base,
          category: "pcmso_review",
          sourceKind: "pcmso_signature",
          what: "Revisão anual do PCMSO",
          who: "Médico responsável pelo PCMSO",
          how: "Nova versão do PCMSO gerada no sistema, conferida e assinada pelo médico responsável",
          where: "Sistema (prévia e PCMSO assinado arquivado)",
          why: "Manter o PCMSO atualizado e coerente com os riscos do PGR (NR-7 7.5.1).",
          plannedMonths: pcmsoMonth ? [pcmsoMonth] : [],
          notes: pcmsoMonth
            ? "Mês sugerido: 12 meses após a assinatura da última versão arquivada."
            : "A definir: o vencimento da última versão assinada cai fora deste ciclo.",
        }
      : {
          ...base,
          category: "pcmso_elaboration",
          sourceKind: "pcmso_signature",
          what: "Elaboração do PCMSO",
          who: "Médico responsável pelo PCMSO",
          how: "PCMSO gerado no sistema, conferido e assinado pelo médico responsável",
          where: "Sistema (prévia e PCMSO assinado arquivado)",
          why: "Programa de controle médico de saúde ocupacional da organização (NR-7 7.5.1).",
          plannedMonths: [],
          notes: "A definir: não há versão assinada arquivada para calcular o mês.",
        },
  );

  const nominal = (
    examType: "periodic" | "admissional",
    scope: ExamScope,
  ): SuggestedAction => ({
    ...base,
    category: scope === "clinical" ? "occupational_exams" : "complementary_exams",
    sourceKind: "nominal_exams",
    examType,
    examScope: scope,
    what:
      examType === "periodic"
        ? scope === "clinical"
          ? "Exames clínicos periódicos (cronograma nominal)"
          : "Exames complementares periódicos (cronograma nominal)"
        : scope === "clinical"
          ? "Exames clínicos admissionais pendentes (cronograma nominal)"
          : "Exames complementares admissionais pendentes (cronograma nominal)",
    who: "Organização e médicos examinadores",
    how: "Conforme o plano de exames aprovado; metas por trabalhador congeladas na aprovação",
    where: "Clínica ou serviço indicado no plano de exames",
    why:
      examType === "periodic"
        ? "Exame periódico na periodicidade definida no PCMSO (NR-7 7.5.8)."
        : "Exame admissional antes que o empregado assuma as atividades (NR-7 7.5.7).",
    plannedMonths: [],
    notes: "Os meses vêm das metas do cronograma nominal na aprovação da programação.",
  });
  out.push(nominal("periodic", "clinical"), nominal("periodic", "complementary"));
  if (input.nominalAdmissional.clinical) out.push(nominal("admissional", "clinical"));
  if (input.nominalAdmissional.complementary)
    out.push(nominal("admissional", "complementary"));

  const onDemand: { type: ExamType; what: string; why: string }[] = [
    {
      type: "admissional",
      what: "Exames admissionais de novos empregados",
      why: "Exame admissional antes que o empregado assuma as atividades (NR-7 7.5.7).",
    },
    {
      type: "return_to_work",
      what: "Exames de retorno ao trabalho",
      why: "Ausência de 30 dias ou mais por doença ou acidente (NR-7 7.5.9).",
    },
    {
      type: "change_of_function",
      what: "Exames de mudança de riscos ocupacionais",
      why: "Antes da mudança que exponha o empregado a risco diferente (NR-7 7.5.10).",
    },
    {
      type: "dismissal",
      what: "Exames demissionais",
      why: "Até 10 dias após o término do contrato, salvo dispensa (NR-7 7.5.11).",
    },
  ];
  for (const d of onDemand)
    out.push({
      ...base,
      category: "occupational_exams",
      sourceKind: "on_demand_exams",
      examType: d.type,
      what: d.what,
      who: "Organização e médicos examinadores",
      how: "Exame registrado no sistema quando ocorre o fato que o exige",
      where: "Clínica ou serviço indicado no plano de exames",
      why: d.why,
      plannedMonths: [],
      notes:
        "Sob demanda: sem mês programado; o realizado é a contagem dos exames registrados.",
    });

  let vaccination = false;
  for (const c of [...input.campaigns]
    .filter((c) => c.status !== "cancelled")
    .sort(
      (a, b) =>
        a.periodStart.localeCompare(b.periodStart) ||
        a.theme.localeCompare(b.theme, "pt-BR"),
    )) {
    const from = monthOf(c.periodStart);
    const to = monthOf(c.periodEnd);
    const planned = months.filter((m) => m >= from && m <= to);
    if (!planned.length) continue;
    const isVaccine = isVaccinationCampaign(c);
    vaccination ||= isVaccine;
    out.push({
      ...base,
      category: isVaccine ? "immunization" : "campaign",
      sourceKind: "health_campaign",
      healthCampaignId: c.id,
      what: clip(`Campanha: ${c.theme}`),
      who: clip(c.responsibleName),
      how: "Conforme o planejamento da campanha no cadastro de campanhas de saúde",
      where: clip(`Público-alvo: ${c.targetAudience}`),
      why: isVaccine
        ? "Ação coletiva de imunização prevista no PCMSO (sem registro individual)."
        : "Promoção da saúde prevista no PCMSO.",
      plannedMonths: planned,
    });
  }
  if (!vaccination)
    out.push({
      ...base,
      category: "immunization",
      sourceKind: "manual",
      what: "Ação coletiva de imunização",
      who: "A definir pelo médico responsável",
      how: "A definir (campanha ou ação coletiva; sem registro individual de vacina)",
      where: "A definir",
      why: "Ação coletiva de imunização prevista no PCMSO.",
      plannedMonths: [],
      notes: "A definir: não há campanha de vacinação cadastrada no ciclo.",
    });
  out.push(
    {
      ...base,
      category: "educational",
      sourceKind: "manual",
      what: "Ações educativas em saúde",
      who: "A definir pelo médico responsável",
      how: "A definir (palestra, orientação, material)",
      where: "A definir",
      why: "Ações de promoção e educação em saúde previstas no PCMSO (NR-7 7.3.2 l).",
      plannedMonths: [],
      notes: "A definir: o médico responsável preenche tema e mês.",
    },
    {
      ...base,
      category: "inspection",
      sourceKind: "manual",
      what: "Inspeções aos locais de trabalho",
      who: "A definir pelo médico responsável",
      how: "A definir (visita com registro em relatório ou ata)",
      where: "Estabelecimentos da empresa",
      why: "Conhecer as condições de trabalho para planejar as ações do PCMSO.",
      plannedMonths: [],
      notes: "A definir: o médico responsável preenche o mês.",
    },
  );

  const reportMonth = input.lastFinalizedReportPeriodEnd
    ? inCycle(monthOf(addMonths(input.lastFinalizedReportPeriodEnd, 12)))
    : null;
  out.push({
    ...base,
    category: "analytical_report",
    sourceKind: "analytical_report_finalized",
    what: "Elaboração do relatório analítico anual",
    who: "Médico responsável pelo PCMSO",
    how: "Relatório gerado no sistema e finalizado pelo médico responsável",
    where: "Sistema (relatório analítico)",
    why: "Relatório analítico anual do PCMSO (NR-7 7.6.2).",
    plannedMonths: reportMonth ? [reportMonth] : [],
    notes: reportMonth
      ? "Mês sugerido: 12 meses após o fim do período do último relatório finalizado."
      : "A definir: sem relatório finalizado ou com o próximo período fora deste ciclo.",
  });
  const presentation = reportMonth ? inCycle(addMonthKey(reportMonth, 1)) : null;
  out.push({
    ...base,
    category: "report_presentation",
    sourceKind: "analytical_report_presented",
    what: "Apresentação e discussão do relatório analítico",
    who: "Médico responsável e organização (com a CIPA, quando existente)",
    how: "Reunião com registro da apresentação no sistema",
    where: "Na organização (presencial, remota ou híbrida)",
    why: "Apresentação e discussão do relatório com os responsáveis por SST (NR-7 7.6.5).",
    plannedMonths: presentation ? [presentation] : [],
    notes: presentation
      ? "Mês sugerido: mês seguinte ao da elaboração do relatório."
      : "A definir: depende do mês de elaboração do relatório.",
  });

  const taken = new Set(input.existing.map(actionKey));
  return out.filter((a) => {
    const key = actionKey(a);
    if (taken.has(key)) return false;
    taken.add(key);
    return true;
  });
}
