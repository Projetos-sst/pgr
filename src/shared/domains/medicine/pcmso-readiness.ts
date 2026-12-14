import {
  companyAsoDocument,
  type CompanyRegistrationType,
} from "../pgr/company-registration";

import type { ExamProposal } from "./exam-proposal";
import type { GesRiskStatus } from "./pcmso-definitive";

/**
 * Conferência dos dados do PCMSO antes da geração (NOB-148), espelho da conferência do PGR
 * (NOB-105). Só lê: não gera, não aprova e não assina. Três situações por item:
 * - `blocking`: falta dado que já existe no sistema (corrigível pelo escritório);
 * - `warning`: o PCMSO pode seguir, mas o responsável precisa saber;
 * - `not_available`: a etapa ainda não existe no PGR-e — nunca é simulada e impede a geração.
 *   (Desde a NOB-108 nenhuma etapa está nessa situação: as campanhas de saúde têm cadastro.)
 * Referências conferidas na NR-7 (Portaria MTP nº 567/2022) e no Word do Dr. Alcides (MED-08).
 */
export type PcmsoReadinessSeverity = "blocking" | "warning" | "not_available";

export type PcmsoReadinessItem = {
  code: string;
  severity: PcmsoReadinessSeverity;
  message: string;
  reference: string;
  href: string | null;
};

export type PcmsoReadinessInput = {
  companyId: string;
  company: {
    razaoSocial: string | null;
    cnpj: string | null;
    /** NOB-110 (F6c1): inscrição escolhida (ausente = CNPJ) e o CAEPF, quando houver. */
    registrationType?: CompanyRegistrationType | null;
    caepf?: string | null;
    cnae: string | null;
    mainActivity: string | null;
    riskGrade: number | null;
  };
  activeEmployees: number;
  /**
   * NOB-110 (F6c1, NR-01 1.8.6): texto da dispensa do PCMSO (declarada em vigor, condição que mudou
   * ou vencida); ausente/`null` = sem aviso. Só avisa: nunca tira nem cria bloqueio.
   */
  pcmsoExemptionMessage?: string | null;
  coordinator: {
    medicoName: string;
    rqe: string | null;
    rqeExceptionReason: string | null;
  } | null;
  /**
   * Mais de uma designação de coordenador vigente na data de referência (NOB-109): bloqueia sem
   * escolher uma delas. Ausente/`false` = sem sobreposição.
   */
  coordinatorOverlap?: boolean;
  proposal: ExamProposal;
  /** Riscos utilizáveis no PCMSO (validados, fonte vigente), com o possível agravo do PGR. */
  usableRisks: { description: string; possibleInjuries: string | null }[];
  activePhysicians: number;
  /**
   * Plano de exames (NOB-150): aprovado vigente e rascunho aberto, com as fontes e o conjunto de
   * riscos validados da aprovação (`riskIds`; ausente/`null` = plano legado, sem esse controle).
   */
  examPlan: {
    approved: {
      version: number;
      sourceIds: string[];
      riskIds?: string[] | null;
    } | null;
    draftVersion: number | null;
  };
  /** Ids dos riscos utilizáveis hoje (mesmo conjunto de `usableRisks`). */
  usableRiskIds?: string[];
  /**
   * Situação do inventário de riscos de cada GES (v7; a mesma dos anexos do PCMSO). Ausente = não
   * conferido. Só a declaração formal é inexistência de riscos; o resto é pendência.
   */
  gesRiskInventory?: { ges: string; status: GesRiskStatus }[] | null;
  /**
   * Exames do plano aprovado sem critério de interpretação e conduta (NR-7 7.5.4 c; NOB-153);
   * `null` sem plano aprovado.
   */
  interpretationCriteriaMissing: { procedureCode: string; description: string }[] | null;
  /**
   * Cronograma por tipo no plano aprovado (questionário do médico, P2): exames mantidos sem tipos
   * ou periódico sem meses (plano anterior ao cronograma) e sem clínica. Ausente/`null` = sem plano
   * aprovado ou não conferido.
   */
  examPlanSchedule?: { missingTypes: number; withoutClinic: number } | null;
  /** Último relatório analítico arquivado (NR-7 7.6.2; NOB-154); `null` se não houver. */
  analyticalReport: { version: number; periodStart: string; periodEnd: string } | null;
  /**
   * Relatório analítico que o PCMSO cita: o último FINALIZADO e com efeito (NOB-109); `null` se
   * nenhum. Ausente = não conferido. Se for mais antigo que o último arquivado, avisa que há
   * relatório mais novo ainda não finalizado.
   */
  analyticalReportCited?: { version: number } | null;
  /**
   * Blocos editáveis do texto-base que pedem revisão do coordenador (NOB-109): ainda no padrão
   * sem revisão, ou padrão adotado com o modelo atualizado depois. Ausente = não conferido.
   */
  textBlocksOnDefault?: {
    key: string;
    title: string;
    reason: "not_reviewed" | "template_updated";
  }[];
  /**
   * Campanhas de saúde da empresa que cruzam o ciclo de planejamento conferido (NOB-108), sem as
   * canceladas. Ausente/`null` = não conferido.
   */
  healthCampaigns?: { cycleStart: string; cycleEnd: string; planned: number } | null;
  /**
   * O texto vigente do bloco "Ações de saúde" foi gravado antes da seção de campanhas (modelo
   * anterior a `pcmso-texto-2026.12-3`) e ainda fala em "pendente" (NOB-108). Aviso, não bloqueia.
   */
  healthActionsTextOutdated?: boolean;
  /**
   * Cronograma anual de ações (NOB-110, F5b §8.1): situação do ciclo cadastrado que começa no mês da
   * data-base (`null` = nenhum). Ausente = não conferido. Só aviso: nunca bloqueia a prévia.
   */
  annualActionCycle?: {
    startMonth: string;
    status: "draft" | "baselined" | "closed" | null;
  } | null;
};

const brDate = (iso: string) =>
  `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export type PcmsoReadiness = {
  ready: boolean;
  items: PcmsoReadinessItem[];
  counts: Record<PcmsoReadinessSeverity, number>;
};

export function checkPcmsoReadiness(input: PcmsoReadinessInput): PcmsoReadiness {
  const items: PcmsoReadinessItem[] = [];
  const add = (
    code: string,
    severity: PcmsoReadinessSeverity,
    message: string,
    reference: string,
    href: string | null,
  ) => items.push({ code, severity, message, reference, href });
  const company = `/companies/${input.companyId}/edit`;
  const risks = `/companies/${input.companyId}/medical-risks`;
  const coordinator = `/companies/${input.companyId}/pcmso-coordinator`;
  const proposal = `/companies/${input.companyId}/exam-proposal`;
  const { company: c, proposal: p } = input;

  // NOB-110 (F6c1, FIN-01): CNPJ ou CAEPF, o escolhido no cadastro da empresa.
  const document = companyAsoDocument({
    registrationType: c.registrationType,
    cnpj: c.cnpj?.trim() ? c.cnpj : null,
    caepf: c.caepf,
  });
  if (!c.razaoSocial?.trim() || !document.ok)
    add(
      "company_identity",
      "blocking",
      `Informe a razão social e o ${document.label} da empresa.`,
      "MED-08",
      company,
    );
  if (!c.cnae?.trim())
    add("company_cnae", "blocking", "Informe o CNAE da empresa.", "MED-08", company);
  if (!c.mainActivity?.trim())
    add(
      "company_activity",
      "blocking",
      "Informe o ramo de atividade da empresa.",
      "MED-08",
      company,
    );
  if (c.riskGrade == null)
    add(
      "company_risk_grade",
      "blocking",
      "Informe o grau de risco da empresa.",
      "MED-08",
      company,
    );
  if (input.activeEmployees === 0)
    add(
      "employees",
      "warning",
      "Nenhum funcionário ativo cadastrado: o cronograma nominal de exames ficaria vazio.",
      "MED-08, MED-14",
      "/employees",
    );

  if (input.coordinatorOverlap)
    add(
      "coordinator_overlap",
      "blocking",
      "Há mais de uma designação de médico responsável pelo PCMSO vigente hoje. Corrija o histórico de designações antes de gerar o PCMSO.",
      "NR-7 7.4.1 c",
      coordinator,
    );
  else if (!input.coordinator)
    add(
      "coordinator",
      "blocking",
      "Designe o médico responsável pelo PCMSO da empresa.",
      "NR-7 7.4.1 c",
      coordinator,
    );
  else if (!input.coordinator.rqe)
    add(
      "coordinator_rqe",
      "warning",
      `Coordenador sem RQE em Medicina do Trabalho, designado pela exceção do item 7.5.2: ${input.coordinator.rqeExceptionReason ?? "justificativa não informada"}.`,
      "NR-7 7.5.2",
      coordinator,
    );

  if (!p.basis.length)
    add(
      "risk_source",
      "blocking",
      "Registre a fonte de riscos do PGR (da plataforma ou externo).",
      "NR-7 7.5.1",
      risks,
    );
  else if (!input.usableRisks.length)
    add(
      "validated_risks",
      "blocking",
      "Nenhum risco validado em fonte vigente. Isso não comprova ausência de riscos: conclua a validação técnica.",
      "NR-7 7.5.1; MED-09",
      risks,
    );
  if (p.excluded.outdated.length)
    add(
      "outdated_source",
      "blocking",
      `${p.excluded.outdated.length} risco(s) validado(s) em fonte que mudou ou ficou indisponível. Registre a nova versão do PGR e valide de novo.`,
      "NR-7 7.5.5; SEG-21",
      risks,
    );
  const gesWith = (...statuses: GesRiskStatus[]) =>
    (input.gesRiskInventory ?? [])
      .filter((g) => statuses.includes(g.status))
      .map((g) => g.ges);
  if (p.excluded.pending.length) {
    const awaiting = gesWith("awaiting_validation");
    add(
      "pending_risks",
      "warning",
      `${p.excluded.pending.length} risco(s) pendente(s) de validação técnica não entram no PCMSO.${
        awaiting.length
          ? ` GES só com riscos aguardando validação (no PCMSO, como pendência, nunca como inexistência de riscos): ${awaiting.join("; ")}.`
          : ""
      }`,
      "NR-7 7.5.1",
      risks,
    );
  }
  // Inventário não validado (B) e avaliação incompleta (E) por GES; fonte ausente (D) já bloqueia
  // em `risk_source` e só pendentes (C) em `pending_risks`. Não muda nenhum bloqueio.
  const notValidated = gesWith("not_validated");
  const incomplete = gesWith("incomplete");
  if (notValidated.length || incomplete.length)
    add(
      "ges_risk_inventory",
      "warning",
      [
        notValidated.length
          ? `Inventário de riscos ainda não validado em ${notValidated.length} GES (sem risco validado e sem declaração de inexistência de riscos): ${notValidated.join("; ")}.`
          : null,
        incomplete.length
          ? `Avaliação de riscos incompleta em ${incomplete.length} GES (risco pendente, função sem avaliação ou declaração só para algumas funções): ${incomplete.join("; ")}.`
          : null,
        "No PCMSO, esses GES aparecem com a pendência; a inexistência de riscos só consta com a declaração formal do profissional responsável pela validação dos riscos.",
      ]
        .filter(Boolean)
        .join(" "),
      "NR-7 7.5.1; 7.5.19.1 c; MED-09",
      risks,
    );
  const withoutInjury = input.usableRisks.filter(
    (r) => !r.possibleInjuries?.trim(),
  ).length;
  if (withoutInjury)
    add(
      "possible_injuries",
      "warning",
      `${withoutInjury} risco(s) validado(s) sem possível agravo à saúde informado no PGR.`,
      "NR-7 7.5.4 a",
      risks,
    );
  const withoutRule = p.groups.reduce((n, g) => n + g.withoutRule.length, 0);
  if (withoutRule)
    add(
      "risks_without_rule",
      "warning",
      `${withoutRule} risco(s) sem regra automática de exame: o coordenador define os exames.`,
      "NR-7 7.5.4 b; MED-15",
      proposal,
    );

  if (input.activePhysicians === 0)
    add(
      "examiners",
      "blocking",
      "Cadastre ao menos um médico ativo para os exames (nome e CRM no PCMSO).",
      "MED-08; NR-7 7.5.4 d",
      "/medicos",
    );

  const plan = input.examPlan;
  const planHref = `/companies/${input.companyId}/exam-plan`;
  if (!plan.approved)
    add(
      "exam_plan",
      "blocking",
      plan.draftVersion
        ? `Plano de exames na versão ${plan.draftVersion} aguardando decisão e aprovação do médico coordenador.`
        : "Prepare o plano de exames a partir dos riscos validados e submeta à aprovação do médico coordenador.",
      "NR-7 7.5.4 b; MED-15",
      planHref,
    );
  else {
    const current = [...p.basis.map((b) => b.id)].sort().join(",");
    const approvedOn = [...plan.approved.sourceIds].sort().join(",");
    const riskIds = plan.approved.riskIds ?? null;
    const idSet = (ids: readonly string[]) => [...new Set(ids)].sort().join(",");
    // Sem fonte vigente, o bloqueio `risk_source` já explica; não duplicar.
    if (p.basis.length && current !== approvedOn)
      add(
        "exam_plan_outdated",
        "blocking",
        `O plano aprovado (versão ${plan.approved.version}) foi feito sobre outra fonte de riscos. Prepare nova versão e submeta ao coordenador.`,
        "NR-7 7.5.1; MED-14; SEG-21",
        planHref,
      );
    // Mesma fonte, outro conjunto: risco validado (ou rejeitado) depois da aprovação ficaria no
    // PCMSO sem decisão de exame do coordenador.
    else if (
      p.basis.length &&
      riskIds &&
      idSet(riskIds) !== idSet(input.usableRiskIds ?? [])
    )
      add(
        "exam_plan_outdated",
        "blocking",
        `O plano aprovado (versão ${plan.approved.version}) foi feito sobre outros riscos validados: os riscos validados mudaram desde o plano. Prepare nova versão e submeta ao coordenador.`,
        "NR-7 7.5.1; 7.5.4 b; MED-14; SEG-21",
        planHref,
      );
    // Plano legado: só as fontes podem ser conferidas; não bloqueia, mas o responsável precisa saber.
    else if (p.basis.length && !riskIds)
      add(
        "exam_plan_legacy_basis",
        "warning",
        `O plano aprovado (versão ${plan.approved.version}) é anterior ao controle do conjunto de riscos validados: só as fontes são conferidas. Se algum risco foi validado ou rejeitado depois da aprovação, prepare nova versão e submeta ao coordenador.`,
        "NR-7 7.5.1; 7.5.4 b; MED-15",
        planHref,
      );
    if (plan.draftVersion)
      add(
        "exam_plan_draft",
        "warning",
        `Há uma nova versão (${plan.draftVersion}) do plano em rascunho; o PCMSO usa a versão aprovada ${plan.approved.version}.`,
        "MED-15",
        planHref,
      );
  }
  const missingCriteria = input.interpretationCriteriaMissing;
  if (missingCriteria?.length)
    add(
      "interpretation_criteria",
      "warning",
      `${missingCriteria.length} exame(s) do plano aprovado sem critérios de interpretação e condutas do médico coordenador: ${missingCriteria
        .map((m) => `${m.procedureCode} ${m.description}`)
        .join("; ")}. Na prévia, aparecem como pendentes.`,
      "NR-7 7.5.4 c",
      `/companies/${input.companyId}/interpretation-criteria`,
    );
  const schedule = input.examPlanSchedule;
  if (schedule?.missingTypes)
    add(
      "exam_plan_types_missing",
      "warning",
      `${schedule.missingTypes} exame(s) do plano aprovado sem tipos de exame ou sem intervalo do periódico em meses (plano anterior ao cronograma por tipo). No cronograma nominal aparecem como "a definir". Prepare nova versão do plano para o médico coordenador definir.`,
      "NR-7 7.5.6; 7.5.8",
      planHref,
    );
  if (schedule?.withoutClinic)
    add(
      "exam_plan_clinics_missing",
      "warning",
      `${schedule.withoutClinic} exame(s) do plano aprovado sem clínica ou local de execução definido: no cronograma aparecem como "a definir".`,
      "MED-08; MED-04",
      planHref,
    );
  // Campanhas de saúde (NOB-108; P5): sugestão, nunca bloqueio. Ausente = não conferido.
  const campaigns = input.healthCampaigns;
  if (campaigns && campaigns.planned === 0)
    add(
      "health_campaigns",
      "warning",
      `Nenhuma campanha ou ação de saúde planejada para o ciclo de ${brDate(campaigns.cycleStart)} a ${brDate(campaigns.cycleEnd)}. O calendário do Ministério da Saúde é só sugestão: a empresa define as suas campanhas (tema, período, público-alvo e responsável). Não impede a prévia.`,
      "MED-08; NR-7 (ações de saúde do programa)",
      `/companies/${input.companyId}/health-campaigns`,
    );
  if (!input.analyticalReport)
    add(
      "analytical_report",
      "warning",
      "Nenhum relatório analítico elaborado pelo médico coordenador ainda. No primeiro ciclo isso é esperado; depois, o relatório é anual a partir do último.",
      "NR-7 7.5.4 e; 7.6.2",
      `/companies/${input.companyId}/analytical-report`,
    );
  else if (input.analyticalReportCited === null)
    add(
      "analytical_report_not_finalized",
      "warning",
      `O relatório analítico versão ${input.analyticalReport.version} ainda não foi finalizado pelo médico responsável. O PCMSO cita só relatório finalizado; sem nenhum, a citação fica pendente.`,
      "NR-7 7.5.4 e; 7.6.2",
      `/companies/${input.companyId}/analytical-report`,
    );
  else if (
    input.analyticalReportCited &&
    input.analyticalReportCited.version !== input.analyticalReport.version
  )
    add(
      "analytical_report_newer_not_finalized",
      "warning",
      `Há relatório analítico mais novo (versão ${input.analyticalReport.version}) ainda não finalizado pelo médico responsável. O PCMSO segue citando a versão ${input.analyticalReportCited.version}, a última finalizada.`,
      "NR-7 7.5.4 e; 7.6.2",
      `/companies/${input.companyId}/analytical-report`,
    );
  if (input.textBlocksOnDefault?.length) {
    const titles = (reason: "not_reviewed" | "template_updated") =>
      input.textBlocksOnDefault!.filter((b) => b.reason === reason).map((b) => b.title);
    const notReviewed = titles("not_reviewed");
    const updated = titles("template_updated");
    const parts = [
      notReviewed.length
        ? `${notReviewed.length} texto(s) do PCMSO ainda no padrão do modelo, sem revisão do médico responsável: ${notReviewed.join("; ")}.`
        : null,
      updated.length
        ? `${updated.length} texto(s) com modelo atualizado desde a adoção (o documento mantém o texto adotado até nova revisão): ${updated.join("; ")}.`
        : null,
    ].filter(Boolean);
    add(
      "pcmso_text_defaults",
      "warning",
      `${parts.join(" ")} Não impede a prévia.`,
      "Texto-base do PCMSO (NOB-109)",
      `/companies/${input.companyId}/pcmso-text`,
    );
  }
  if (input.healthActionsTextOutdated)
    add(
      "health_actions_text_outdated",
      "warning",
      "O texto do bloco Ações de saúde foi editado antes da seção de campanhas — revise. O PCMSO traz as campanhas da empresa em seção própria; o texto do médico não é alterado pelo sistema. Não impede a prévia.",
      "Texto-base do PCMSO (NOB-109); NOB-108",
      `/companies/${input.companyId}/pcmso-text`,
    );

  const annual = input.annualActionCycle;
  const scheduleHref = `/companies/${input.companyId}/pcmso-action-schedule`;
  const annualMonth = annual
    ? `${annual.startMonth.slice(5, 7)}/${annual.startMonth.slice(0, 4)}`
    : "";
  if (annual && annual.status === null)
    add(
      "annual_schedule_missing",
      "warning",
      `Nenhum ciclo do cronograma anual de ações cadastrado começando em ${annualMonth} (mês da data-base). A prévia sai com a programação derivada do cronograma nominal e das campanhas, com aviso, e sem o plano de ações 5W1H. Não impede a prévia.`,
      "NR-7 7.5.4; MED-08 (cronograma anual de ações)",
      scheduleHref,
    );
  else if (annual?.status === "draft")
    add(
      "annual_schedule_not_baselined",
      "warning",
      `O ciclo do cronograma anual de ações de ${annualMonth} está em rascunho: a prévia sai com a faixa "Programação não aprovada" e a contagem provisória dos exames. Aprove a programação para guardar a linha de base. Não impede a prévia.`,
      "NR-7 7.5.4; MED-08 (cronograma anual de ações)",
      scheduleHref,
    );

  if (input.pcmsoExemptionMessage)
    add(
      "pcmso_exemption",
      "warning",
      input.pcmsoExemptionMessage,
      "NR-01 1.8.6; NR-01 1.8.7.1",
      `/companies/${input.companyId}/pcmso-readiness#dispensa`,
    );

  const counts = { blocking: 0, warning: 0, not_available: 0 };
  for (const item of items) counts[item.severity] += 1;
  return { ready: counts.blocking === 0 && counts.not_available === 0, items, counts };
}
