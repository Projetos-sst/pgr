import type { ConsolidatedRisk, PgrConsolidated } from "./pgr-consolidated";
import type { PgrDocxExtras } from "./pgr-docx/from-consolidated";
import { classify, type ClassificationBand } from "./methodology";
import { isValidCnpj } from "./cnpj";
import { isNr09EligibleAgent } from "./nr09";
import { riskPlanState } from "./plan-coverage";
import { unitCatalogNotice } from "./risk-agent-catalog";
import { PGR_EXEMPTION_READINESS_MESSAGE } from "./pgr-exemption";
import { psychosocialEvaluationStatus } from "./psychosocial-evaluation";

export const PSYCHOSOCIAL_EVALUATION_MISSING_MESSAGE =
  "Faça a avaliação psicossocial deste GES: registre os fatores no inventário ou confirme que não foram identificados.";

function unitNotices(data: PgrConsolidated, docsBack: string) {
  return data.ges.flatMap((group) =>
    group.risks.flatMap((risk) =>
      [...new Set([risk.measurementUnit, risk.assessment?.measuredUnit ?? null])]
        .map((unit) =>
          unitCatalogNotice({ agentType: risk.agentType, hazard: risk.hazard, unit }),
        )
        .filter((notice) => notice !== null)
        .map((notice) => ({
          notice,
          context: `${group.name} — ${risk.description}`,
          href: `/risks/${risk.id}/edit?returnTo=${docsBack}`,
        })),
    ),
  );
}
export type PgrReadinessIssue = {
  code: string;
  severity: "blocking" | "warning";
  message: string;
  href: string;
  context: string;
  linkLabel: string;
};
/** Software consistency checks, not legal requirements or a technical opinion. */
function planIssues(
  risk: ConsolidatedRisk,
  context: string,
  docsBack: string,
): PgrReadinessIssue[] {
  const state = riskPlanState(risk.planCoverage, risk.result);
  if (state !== "no_measure" && state !== "incomplete") return [];
  return [
    {
      code: "plan_incomplete",
      message: "Confira as medidas e os campos pendentes do plano de ação.",
      context,
      href: `/risks/${risk.id}/control-measures?returnTo=${docsBack}`,
      severity: "blocking",
      linkLabel: state === "no_measure" ? "Cadastrar medidas" : "Completar medidas",
    },
  ];
}

export function checkPgrReadiness(
  data: PgrConsolidated,
  extras: PgrDocxExtras,
  bands: ClassificationBand[],
  /** Empresa do PGR, para levar as pendências de cadastro da empresa ao cadastro dela. */
  links: {
    companyId?: string | null;
    exemptionDeclared?: boolean;
    locked?: boolean;
  } = {},
) {
  const issues: PgrReadinessIssue[] = [];
  const add = (
    code: string,
    message: string,
    context: string,
    href: string,
    severity: "blocking" | "warning" = "blocking",
    linkLabel = "Conferir cadastro",
  ) => issues.push({ code, message, context, href, severity, linkLabel });
  // Cada pendência leva à aba do editor (`?tab=`) ou ao cadastro onde o dado é corrigido
  // (revisão P2-2/P2-3). Os dados da empresa (razão social, CNPJ) ficam na etapa 1
  // (Identificação, "Empresa & obra"), mas só se corrigem no cadastro da empresa: o link abre a
  // edição dela e volta à Identificação deste PGR (`returnTo`, validado por `safeReturnTo`).
  const main = `/pgr/${data.pgr.id}?tab=basic`;
  const gesTab = `/pgr/${data.pgr.id}?tab=ges`;
  const companyEdit = links.companyId
    ? `/companies/${links.companyId}/edit?returnTo=${encodeURIComponent(main)}`
    : main;
  const machinesHref = links.companyId ? `/companies/${links.companyId}/machines` : main;
  const docsBack = encodeURIComponent(`/pgr/${data.pgr.id}?tab=documents`);
  if (!data.pgr.companyName.trim())
    add("company_name", "Informe a razão social.", "Empresa", companyEdit);
  if (!data.pgr.company?.cnpj || !isValidCnpj(data.pgr.company.cnpj))
    add("company_cnpj", "Confira o CNPJ da empresa.", "Empresa", companyEdit);
  if (!data.pgr.responsible?.trim())
    add("responsible", "Informe o responsável pelo documento.", "Identificação", main);
  if (
    data.pgr.registrationType !== "not_applicable" &&
    !data.pgr.registrationNumber?.trim()
  )
    add(
      "registration",
      "Informe o registro declarado do responsável ou revise o tipo informado.",
      "Identificação",
      main,
    );
  if (!data.pgr.issuedAt || !data.pgr.validUntil)
    add(
      "validity",
      "Informe as datas de início e fim da vigência.",
      "Identificação",
      main,
    );
  else if (data.pgr.validUntil < data.pgr.issuedAt)
    add("validity_order", "A vigência termina antes de começar.", "Identificação", main);
  if (!data.ges.length)
    add("no_ges", "Vincule os ambientes/GES ao documento.", "Inventário", gesTab);
  for (const group of data.ges) {
    const extra = extras.ges[group.id];
    const href = `/ges/${group.id}/edit?returnTo=${docsBack}`;
    if (!extra?.processDescription?.trim())
      add(
        "process_description",
        "Descreva o processo observado neste ambiente.",
        group.name,
        href,
      );
    if (!extra?.jobRoles.length)
      add("no_job_roles", "Vincule as funções ao GES.", group.name, href);
    if (!group.risks.length)
      add(
        "no_risks",
        "Sem riscos cadastrados. A ausência precisa ser conferida por quem realiza o levantamento.",
        group.name,
        href,
        "warning",
      );
    if (
      psychosocialEvaluationStatus(group, group.psychosocialEvaluation ?? null) ===
      "missing"
    )
      add(
        "psychosocial_evaluation_missing",
        PSYCHOSOCIAL_EVALUATION_MISSING_MESSAGE,
        group.name,
        `/pgr/${data.pgr.id}/ges/${group.id}/psychosocial?returnTo=${docsBack}`,
        links.locked === true ? "warning" : "blocking",
        "Avaliar fatores psicossociais",
      );
    for (const risk of group.risks) {
      const rHref = `/risks/${risk.id}/edit?returnTo=${docsBack}`;
      const context = `${group.name} — ${risk.description}`;
      if (!risk.hazard?.trim() || !risk.sources?.trim() || !risk.possibleInjuries?.trim())
        add(
          "risk_description",
          "Complete perigo, fontes geradoras e possíveis lesões informadas.",
          context,
          rHref,
        );
      if (risk.ergonomicPending)
        add(
          "ergonomic_pending_validation",
          "A avaliação ergonômica (NR-17) foi copiada de outro GES. Confira e confirme para ela contar no PGR.",
          context,
          `/risks/${risk.id}/ergonomic-evaluations?returnTo=${docsBack}`,
          "blocking",
          "Revisar e confirmar avaliação NR-17",
        );
      const assessment = risk.assessment;
      if (risk.pendingAssessment) {
        add(
          "assessment_pending_validation",
          "A avaliação do risco foi copiada de outro GES. Confira os valores e confirme para ela contar no PGR.",
          context,
          `/risks/${risk.id}/assessments?returnTo=${docsBack}`,
          "blocking",
          "Revisar e confirmar avaliação",
        );
        continue;
      }
      if (!assessment) {
        add(
          "assessment_missing",
          "Registre a avaliação do risco.",
          context,
          `/risks/${risk.id}/assessments/new?returnTo=${docsBack}`,
          "blocking",
          "Registrar avaliação",
        );
        continue;
      }
      const assessmentHref = `/risks/${risk.id}/assessments?returnTo=${docsBack}`;
      if (
        assessment.probability < 1 ||
        assessment.probability > 5 ||
        assessment.severity < 1 ||
        assessment.severity > 5 ||
        assessment.riskLevel !== assessment.probability * assessment.severity ||
        risk.riskLevel !== assessment.riskLevel
      )
        add(
          "assessment_inconsistent",
          "Probabilidade, severidade e nível calculado estão inconsistentes.",
          context,
          assessmentHref,
          "blocking",
          "Revisar avaliação",
        );
      const expected = classify(assessment.riskLevel, bands);
      if (risk.result !== expected)
        add(
          "classification_changed",
          "A classificação não corresponde à metodologia atual. Revise a avaliação.",
          context,
          assessmentHref,
          "blocking",
          "Revisar avaliação",
        );
      if (
        assessment.criterion === "quantitative" &&
        isNr09EligibleAgent(risk.agentType) &&
        (assessment.measuredValue == null ||
          !assessment.measuredUnit ||
          !assessment.evaluationMethod?.trim())
      )
        add(
          "measurement_incomplete",
          "Complete valor, unidade e método da avaliação quantitativa.",
          context,
          assessmentHref,
          "blocking",
          "Revisar avaliação",
        );
      issues.push(...planIssues(risk, context, docsBack));
    }
  }
  for (const machine of extras.machines ?? [])
    if (!machine.safetyMeasures?.trim())
      add(
        "machine_safety_missing",
        "Informações de segurança ainda não foram registradas.",
        machine.catalogName,
        machinesHref,
        "warning",
      );
  for (const { notice, context, href } of unitNotices(data, docsBack))
    add("unit_outside_catalog", notice, context, href, "warning");
  if (links.exemptionDeclared)
    add(
      "pgr_exemption_declared",
      PGR_EXEMPTION_READINESS_MESSAGE,
      "Dispensa do PGR",
      links.companyId ? `/companies/${links.companyId}#pgr-exemption` : main,
      "warning",
      "Ver dispensa do PGR",
    );
  return {
    ready: !issues.some((i) => i.severity === "blocking"),
    issues,
    blockingCount: issues.filter((i) => i.severity === "blocking").length,
    warningCount: issues.filter((i) => i.severity === "warning").length,
    notice:
      "Conferência de preenchimento e consistência. Não substitui parecer técnico, assinatura ou verificação de conformidade.",
  };
}

/** Resultado da conferência como a Server Action e a REST devolvem (com a versão conferida). */
export type PgrReadinessReport = ReturnType<typeof checkPgrReadiness> & {
  sourceSha256: string;
};
