import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/aso";
import { getExamPlan, listExamPlans } from "@/shared/db/repositories/medical-exam-plans";
import { listCoordinatorAssignments } from "@/shared/db/repositories/pcmso-coordinators";
import {
  asoChecklist,
  asoClinicalPrerequisiteMessage,
  asoContentHash,
  asoReadiness,
  composeAso,
  employeeRisks,
  alteredComplementary,
  examProcedureInputSchema,
  normativeExceptionProblem,
  pendingComplementaryForExternalAso,
  plannedComplementaryStatus,
  plannedProceduresForEmployee,
  procedureResultStatusInputSchema,
  procedureReuseInputSchema,
  procedureReuseRevokeSchema,
  procedureWaiverInputSchema,
  procedureWaiverRevokeSchema,
  type AsoContent,
  type AsoFacts,
  type AsoLogoReference,
} from "@/shared/domains/medicine/aso";
import { coordinatorInForceOn } from "@/shared/domains/medicine/pcmso-coordinators";
import {
  criticalActivitiesForEmployee,
  criticalActivitiesUnresolved,
} from "@/shared/domains/medicine/specific-aptitudes";
import { isTenantCompanyLogoPath } from "@/shared/domains/pgr/company-logo";
import { formatProfessionalRegistration } from "@/shared/domains/pgr/medicos";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { z } from "zod";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { pcmsoExemptInForce } from "./pcmso-exemption-core";
import { loadProposalSources } from "./exam-proposal-core";
import {
  listCompanyGesJobRoles,
  listRiskAbsenceDeclarations,
} from "@/shared/db/repositories/risk-absence-declarations";
import {
  applicableRiskAbsence,
  riskAbsenceMismatch,
} from "@/shared/domains/medicine/risk-absence";

const examUuid = (id: string) => requiredUuid("Exame inválido.").parse(id);
const norm = (value: string | null | undefined) =>
  (value ?? "").trim().toLocaleLowerCase("pt-BR");

/**
 * Referência do logo da empresa para a prévia (v4): só o caminho cadastrado, se tiver o leiaute do
 * upload deste tenant. Nada é lido do storage aqui: a composição e o hash não dependem dele; o PDF
 * lê o arquivo ao imprimir (falhou, sai sem logo).
 */
function logoReference(
  ctx: TenantContext,
  logoPath: string | null,
): AsoLogoReference | null {
  return logoPath && isTenantCompanyLogoPath(ctx.tenantId, logoPath)
    ? { path: logoPath }
    : null;
}

/**
 * Reúne os fatos do ASO: dados do exame (empresa onde foi realizado, MED-07), riscos validados
 * do GES/função, coordenador vigente na data do exame e exames mantidos no plano aprovado.
 */
async function loadFacts(ctx: TenantContext, examId: string): Promise<AsoFacts> {
  const data = await repo.loadAsoExamFacts(ctx, examUuid(examId));
  // Sem origem comprovada, a referência é a empresa atual do funcionário; a conferência bloqueia.
  const companyId = data.exam.companyId ?? data.employee.companyId;
  const [sources, coordinators, plans, absenceDeclarations, gesJobRoles] =
    await Promise.all([
      loadProposalSources(ctx, companyId),
      listCoordinatorAssignments(ctx, companyId),
      listExamPlans(ctx, companyId),
      listRiskAbsenceDeclarations(ctx, companyId),
      data.employee.gesId
        ? listCompanyGesJobRoles(ctx, companyId, data.employee.gesId)
        : Promise.resolve([]),
    ]);
  // A declaração casa pelo id da função, ainda vinculada ao GES do funcionário (NOB-112).
  const absenceEmployee = {
    gesId: data.employee.gesId,
    jobRoleId: data.employee.jobRoleId,
    gesJobRoleIds: gesJobRoles.map((r) => r.jobRoleId),
  };
  const absenceMismatch = riskAbsenceMismatch(
    absenceDeclarations,
    sources,
    absenceEmployee,
  );
  const performedAt = data.exam.performedAt;
  // Responsável pelo PCMSO na data HISTÓRICA do exame (conteúdo do ASO), não quem age hoje.
  // Duas designações em vigor nessa data: o sistema não escolhe; a conferência bloqueia.
  const inForce = coordinatorInForceOn(coordinators, performedAt);
  const coordinator = inForce.kind === "in_force" ? inForce.assignment : null;
  const approved = plans.find((plan) => plan.status === "approved");
  const plan = approved ? await getExamPlan(ctx, approved.id) : null;
  const examiner = data.examiner;
  // NOB-110 (F6c1): sem coordenador, a dispensa do PCMSO em vigor vira aviso da conferência.
  const pcmsoExempt =
    !coordinator && inForce.kind !== "overlap"
      ? await pcmsoExemptInForce(ctx, companyId)
      : false;

  return {
    exam: {
      examType: data.exam.examType,
      performedAt,
      aptitude: data.exam.aptitude,
      companyId: data.exam.companyId,
      clinicalExamModality: data.exam.clinicalExamModality ?? null,
      annulled: data.exam.annulledAt != null,
    },
    examinerConclusion: data.examinerConclusion
      ? {
          conclusion: data.examinerConclusion.conclusion,
          confirmedAt: new Date(data.examinerConclusion.confirmedAt).toISOString(),
        }
      : null,
    employee: data.employee,
    company: {
      razaoSocial: data.company.razaoSocial,
      cnpj: data.company.cnpj,
      registrationType: data.company.registrationType,
      caepf: data.company.caepf,
      logo: logoReference(ctx, data.company.logoPath),
    },
    examiner: examiner
      ? {
          name: examiner.name,
          profession: examiner.profession,
          registration: formatProfessionalRegistration(examiner),
          registrationUf: examiner.registrationUf,
          rqe: examiner.rqe ?? null,
        }
      : null,
    coordinatorOverlap: inForce.kind === "overlap",
    ...(pcmsoExempt ? { pcmsoExempt: true } : {}),
    coordinator: coordinator
      ? {
          name: coordinator.medicoName,
          registration: formatProfessionalRegistration({
            crm: coordinator.medicoCrm,
            profession: "physician",
            registrationUf: coordinator.medicoRegistrationUf,
          }),
          rqe: coordinator.medicoRqe,
        }
      : null,
    risks: employeeRisks(sources, data.employee),
    // Só declaração explícita na versão vigente da fonte (NOB-156, DT-12); nunca presumida.
    riskAbsence: applicableRiskAbsence(absenceDeclarations, sources, absenceEmployee),
    riskAbsenceUnmatchedJobRoles: absenceMismatch.otherJobRoles,
    riskAbsenceLegacyJobRoles: absenceMismatch.legacyJobRoles,
    riskAbsenceJobRoleUnlinked: absenceMismatch.jobRoleUnlinked,
    procedures: data.procedures.map((p) => ({
      procedureCode: p.procedureCode,
      otherDescription: p.otherDescription,
      performedAt: p.performedAt,
      resultStatus: p.resultStatus,
      resultInterpretation: p.resultInterpretation,
    })),
    priorProcedures: data.priorProcedures,
    waivers: data.waivers,
    reuses: data.reuses,
    plannedProcedures: plannedProceduresForEmployee(plan?.items ?? null, data.employee),
    // NR-7 7.5.3/7.5.19.2: atividades críticas do plano aprovado (coordenador) e as aptidões
    // registradas pelo examinador atual. Nada é inferido de risco ou do PGR.
    requiredSpecificActivities: criticalActivitiesForEmployee(
      plan?.criticalActivities ?? null,
      data.employee,
    ),
    specificActivitiesUnresolved: criticalActivitiesUnresolved(
      plan?.criticalActivities ?? null,
      data.employee,
    ),
    specificAptitudes: data.specificAptitudes,
    // NOB-110 (F2b): só a existência e a data da nota do examinador (aviso na conferência).
    examinerRecordAt: data.examinerRecordAt,
  };
}

/** Conferência do ASO (7.5.19.1 a–g) para o exame, sem gravar nada. */
export async function getAsoReadiness(ctx: TenantContext, examId: string) {
  const facts = await loadFacts(ctx, examId);
  const items = asoReadiness(facts);
  return {
    items,
    checklist: asoChecklist(items),
    // Situação de cada complementar previsto no plano aprovado (NOB-110); `null` sem plano.
    planned: plannedComplementaryStatus(facts),
    // Atividades críticas do plano aprovado para o trabalhador (NR-7 7.5.3); `null` sem plano.
    requiredSpecificActivities: facts.requiredSpecificActivities ?? null,
  };
}

export type AsoCurrentComposition = {
  /**
   * Aptidões específicas que valem hoje (examinador atual, depois da última troca), lidas sem
   * depender da conferência: o ASO assinado é comparado com elas mesmo com bloqueio (NOB-110).
   */
  specificAptitudes: { activityCode: string; result: "fit" | "unfit" }[];
  /**
   * SHA-256 da prévia que o exame geraria agora, montada pela mesma regra de `generateDocument`;
   * `null` quando a conferência tem bloqueio (nenhuma prévia poderia ser gerada hoje).
   */
  contentSha256: string | null;
  /** Conteúdo dessa prévia (mesma regra de `generateDocument`); `null` com bloqueio. */
  content: AsoContent | null;
  /**
   * Apto ou inapto do exame hoje: o registrado, ou a confirmação vigente do examinador para "apto
   * com restrição"; `null` quando ainda não há conclusão apto/inapto. O sistema não conclui nada.
   */
  conclusion: "fit" | "unfit" | null;
  /**
   * Pré-requisitos clínicos pendentes (NOB-110: complementar previsto, resultado pendente, exame
   * clínico remoto ou sem modalidade), em uma mensagem; `null` sem pendência.
   */
  prerequisiteProblem: string | null;
};

/**
 * Composição atual do ASO do exame, sem gravar nada. Serve para conferir se a prévia assinada (ou
 * o ASO assinado vigente) ainda corresponde aos dados cadastrados (MED-11).
 */
export async function currentAsoComposition(
  ctx: TenantContext,
  examId: string,
): Promise<AsoCurrentComposition> {
  const facts = await loadFacts(ctx, examId);
  const items = asoReadiness(facts);
  const blocked = items.some((item) => item.severity === "blocking");
  const conclusion =
    facts.exam.aptitude === "fit_with_restrictions"
      ? (facts.examinerConclusion?.conclusion ?? null)
      : facts.exam.aptitude;
  const content = blocked ? null : composeAso(facts);
  return {
    contentSha256: content ? asoContentHash(content) : null,
    content,
    conclusion,
    specificAptitudes: facts.specificAptitudes ?? [],
    prerequisiteProblem: asoClinicalPrerequisiteMessage(items),
  };
}

/**
 * Pré-requisitos clínicos do ASO de clínica externa (NOB-163, P4), pela mesma conta da NOB-110:
 * modalidade do exame clínico, complementares previstos no plano aprovado ainda não atendidos
 * (bloqueio de registro) e complementares com resultado alterado (pendência clínica). Sem plano
 * aprovado não há previsto a conferir. Só leitura; nada é gravado. No registro, serve só de falha
 * antecipada (antes do upload): a fonte da verdade é a releitura com o exame travado
 * (`insertSignedAso`).
 */
export async function externalAsoPrerequisites(ctx: TenantContext, examId: string) {
  const facts = await loadFacts(ctx, examUuid(examId));
  return {
    modality: facts.exam.clinicalExamModality,
    pendingComplementary: pendingComplementaryForExternalAso(
      facts,
      plannedComplementaryStatus(facts),
    ),
    alteredComplementary: alteredComplementary(facts),
    requiredSpecificActivities: facts.requiredSpecificActivities ?? [],
    specificActivitiesUnresolved: facts.specificActivitiesUnresolved ?? false,
  };
}

export function listProcedures(ctx: TenantContext, examId: string) {
  return repo.listExamProcedures(ctx, examUuid(examId));
}

export function addProcedure(ctx: TenantContext, examId: string, input: unknown) {
  return repo.addExamProcedure(
    ctx,
    examUuid(examId),
    examProcedureInputSchema.parse(input),
  );
}

/**
 * Situação do resultado (disponível/pendente) e interpretação (normal/alterado) do complementar;
 * nunca o resultado clínico em si.
 */
export async function setProcedureResultStatus(
  ctx: TenantContext,
  examId: string,
  procedureId: string,
  input: unknown,
) {
  const update = procedureResultStatusInputSchema.parse(input);
  const row = await repo.setExamProcedureResult(
    ctx,
    examUuid(examId),
    requiredUuid("Procedimento inválido.").parse(procedureId),
    update,
  );
  if (!row) throw new NotFoundError();
  return row;
}

export async function removeProcedure(
  ctx: TenantContext,
  examId: string,
  procedureId: string,
) {
  const removed = await repo.removeExamProcedure(
    ctx,
    examUuid(examId),
    requiredUuid("Procedimento inválido.").parse(procedureId),
  );
  if (!removed) throw new NotFoundError();
}

export function listDocuments(ctx: TenantContext, examId: string) {
  return repo.listAsoDocuments(ctx, examUuid(examId));
}

export function getDocument(ctx: TenantContext, id: string) {
  return repo.getAsoDocument(ctx, requiredUuid("Documento inválido.").parse(id));
}

/**
 * Gera e arquiva uma nova versão **prévia** do ASO, só sem bloqueios na conferência. Não conclui
 * aptidão, não assina e não emite: a prévia repete a conclusão registrada do examinador.
 */
export async function generateDocument(ctx: TenantContext, examId: string) {
  const facts = await loadFacts(ctx, examId);
  const blocking = asoReadiness(facts).filter((item) => item.severity === "blocking");
  if (blocking.length)
    throw new ValidationError(
      `O ASO tem pendências que impedem a prévia: ${blocking.map((b) => b.message).join(" ")}`,
    );
  const content = composeAso(facts);
  return repo.insertAsoDocument(ctx, examUuid(examId), {
    content,
    contentSha256: asoContentHash(content),
  });
}

export const examOriginConfirmationSchema = z
  .object({
    justification: z
      .string()
      .trim()
      .min(10, "Explique em pelo menos 10 caracteres como a origem foi comprovada.")
      .max(1000, "Máximo de 1.000 caracteres."),
  })
  .strict();

/** O responsável confirma, com justificativa, que um exame antigo foi feito na empresa atual. */
export async function confirmCompanyOrigin(
  ctx: TenantContext,
  examId: string,
  input: unknown,
) {
  const { justification } = examOriginConfirmationSchema.parse(input);
  return repo.confirmExamCompanyOrigin(ctx, examUuid(examId), justification);
}

export const examinerConclusionSchema = z
  .object({
    conclusion: z.enum(["fit", "unfit"], { error: "Informe apto ou inapto." }),
  })
  .strict();

export function listExaminerConclusions(ctx: TenantContext, examId: string) {
  return repo.listExaminerConclusions(ctx, examUuid(examId));
}

/** O examinador, pela conta vinculada, confirma apto ou inapto para "apto com restrição". */
export async function confirmExaminerConclusion(
  ctx: TenantContext,
  examId: string,
  input: unknown,
) {
  const { conclusion } = examinerConclusionSchema.parse(input);
  const id = examUuid(examId);
  // NOB-110: a pendência clínica é conferida no repositório DEPOIS da autorização (quem não pode
  // confirmar recebe FORBIDDEN, não a pendência).
  const problem = asoClinicalPrerequisiteMessage(asoReadiness(await loadFacts(ctx, id)));
  return repo.confirmExaminerConclusion(ctx, id, conclusion, problem);
}

// ── Dispensa normativa de complementar previsto (NOB-110) ────────────────────

export function listProcedureWaivers(ctx: TenantContext, examId: string) {
  return repo.listProcedureWaivers(ctx, examUuid(examId));
}

const planned = (
  facts: AsoFacts,
  code: string,
  otherDescription: string | null | undefined,
) =>
  (plannedComplementaryStatus(facts) ?? []).find(
    (p) =>
      p.procedureCode === code && norm(p.otherDescription) === norm(otherDescription),
  ) ?? null;

/**
 * O médico responsável pelo PCMSO em vigor dispensa, por exceção da NR-7 da lista fechada e com
 * justificativa, um complementar previsto para ESTE exame e ainda não realizado. Examinador, equipe
 * e owner não dispensam; resultado pendente nunca é dispensado. O problema apurado aqui só é
 * aplicado pelo repositório depois da autorização (quem não pode recebe FORBIDDEN).
 */
export async function recordProcedureWaiver(
  ctx: TenantContext,
  examId: string,
  input: unknown,
) {
  const values = procedureWaiverInputSchema.parse(input);
  const id = examUuid(examId);
  const facts = await loadFacts(ctx, id);
  const item = planned(facts, values.code, values.otherDescription);
  const problem = !item
    ? "Só um exame previsto no plano aprovado para este tipo de exame, o grupo e a função do trabalhador pode ser dispensado."
    : item.state === "result_pending"
      ? "O procedimento tem resultado pendente: resultado pendente não é dispensado. O ASO fica pendente até o resultado estar disponível."
      : item.state === "waived"
        ? "Já há dispensa vigente para este exame. Revogue-a antes de registrar outra."
        : item.state !== "missing"
          ? "Este exame previsto já está atendido (realizado, aproveitado ou em dia): não há o que dispensar."
          : normativeExceptionProblem(values.normativeRef, {
              examType: facts.exam.examType,
              examPerformedAt: facts.exam.performedAt,
              procedureCode: values.code,
              otherDescription: values.otherDescription ?? null,
              dismissalDate: facts.employee.dismissalDate ?? null,
              priorProcedures: facts.priorProcedures,
              companyId: facts.exam.companyId,
            });
  return repo.insertProcedureWaiver(ctx, id, values, problem);
}

export async function revokeProcedureWaiver(
  ctx: TenantContext,
  examId: string,
  waiverId: string,
  input: unknown,
) {
  const { justification } = procedureWaiverRevokeSchema.parse(input);
  return repo.revokeProcedureWaiver(
    ctx,
    examUuid(examId),
    requiredUuid("Dispensa inválida.").parse(waiverId),
    justification,
  );
}

// ── Aproveitamento de complementar no admissional (NR-7 7.5.17) ──────────────

/** A conta da sessão é o coordenador do PCMSO em vigor? Só orienta a UI; o servidor confere. */
export function canActAsPcmsoCoordinator(ctx: TenantContext, examId: string) {
  return repo.isCoordinatorInForce(ctx, examUuid(examId));
}

/** A conta da sessão registra a interpretação dos resultados (examinador ou coordenador)? Só a UI. */
export function canInterpretProcedureResults(ctx: TenantContext, examId: string) {
  return repo.canInterpretResults(ctx, examUuid(examId));
}

export function listProcedureReuses(ctx: TenantContext, examId: string) {
  return repo.listProcedureReuses(ctx, examUuid(examId));
}

/**
 * O médico responsável pelo PCMSO em vigor aceita, com justificativa, o aproveitamento de um
 * complementar anterior (candidato "disponível para aproveitamento") para um previsto deste
 * admissional ainda não realizado. Nunca automático (NR-7 7.5.17); mesma empresa (MED-07).
 */
export async function recordProcedureReuse(
  ctx: TenantContext,
  examId: string,
  input: unknown,
) {
  const values = procedureReuseInputSchema.parse(input);
  const id = examUuid(examId);
  const facts = await loadFacts(ctx, id);
  const source = (facts.priorProcedures ?? []).find(
    (p) => p.id === values.sourceProcedureId,
  );
  const item = source
    ? planned(facts, source.procedureCode, source.otherDescription)
    : null;
  // Origem fora do trabalhador/empresa: o repositório responde (depois da autorização).
  const problem = !source
    ? null
    : !item
      ? "Só um exame previsto no plano aprovado para este exame pode ser atendido por aproveitamento."
      : item.state === "performed" || item.state === "reused"
        ? "Este exame previsto já está atendido neste exame: não há o que aproveitar."
        : item.state === "result_pending" && !item.pendingInPreviousExam
          ? "O procedimento foi registrado neste exame com resultado pendente: o resultado pendente sempre bloqueia; atualize-o ou remova o registro antes de aproveitar outro."
          : null;
  return repo.insertProcedureReuse(ctx, id, values, problem);
}

export async function revokeProcedureReuse(
  ctx: TenantContext,
  examId: string,
  reuseId: string,
  input: unknown,
) {
  const { justification } = procedureReuseRevokeSchema.parse(input);
  return repo.revokeProcedureReuse(
    ctx,
    examUuid(examId),
    requiredUuid("Aproveitamento inválido.").parse(reuseId),
    justification,
  );
}
