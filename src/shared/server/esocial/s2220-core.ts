import "server-only";

import { randomInt } from "node:crypto";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as asoRepo from "@/shared/db/repositories/aso";
import { getEsocialConfig } from "@/shared/db/repositories/esocial-config";
import * as repo from "@/shared/db/repositories/esocial-s2220";
import { listCoordinatorAssignments } from "@/shared/db/repositories/pcmso-coordinators";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  buildS2220FromSignedAso,
  s2220BlockedMessage,
  s2220EligibilityProblems,
  s2220GenerateInputSchema,
  s2220ProblemFields,
  type S2220Coordinator,
  type S2220GenerateInput,
  type S2220Problem,
  type S2220Procedure,
} from "@/shared/domains/esocial/s2220";
import {
  S2220_NO_SCHEMA_MESSAGE,
  s2220SchemaLabel,
  selectS2220Schema,
} from "@/shared/domains/esocial/s2220-schema";
import {
  asoExamFactsStamp,
  signedCurrentRows,
} from "@/shared/domains/medicine/aso-signed";
import { coordinatorInForceOn } from "@/shared/domains/medicine/pcmso-coordinators";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
import { validateS2220Xml } from "@/shared/integrations/esocial/s2220-xsd";
import { listSignedAsos } from "@/shared/server/medicine/aso-signed-core";

const examUuid = (id: string) => requiredUuid("Exame inválido.").parse(id);
const signedUuid = (id: string) => requiredUuid("Documento inválido.").parse(id);

export type S2220Generation = {
  /** XML gerado (sem assinatura). */
  xml: string;
  /** Esquema usado na validação; `null` sem pacote vigente. */
  schemaVersion: string | null;
  /** Erros do XSD; vazio = válido (só falta a assinatura, aplicada no envio). */
  problems: S2220Problem[];
  /** Rascunho gravado em `esocial_events`; `null` quando o XSD recusou (nada é gravado). */
  eventId: string | null;
  status: "draft" | null;
};

/**
 * S-2220 guardado do ASO assinado, como está: o XSD roda só na geração (rascunho só é gravado
 * quando o XML passou no esquema vigente naquele dia); a leitura não revalida.
 */
export type S2220Draft = {
  eventId: string;
  /** Situação do evento (o rascunho nunca é transmitido por aqui). */
  status: string;
  xml: string;
  createdAt: string;
  /** Última geração (validação no XSD) do rascunho. */
  updatedAt: string;
  /**
   * NOB-110 (A2): rascunho que não vale mais — o ASO assinado, hoje, não geraria S-2220
   * (desatualizado, não comparável, não efetivo ou substituído depois da geração) OU os dados de
   * entrada do evento mudaram depois da geração (carimbo gravado com o rascunho × o de hoje:
   * complementar novo, resultado, aproveitamento, conclusão, trabalhador, empresa). O rascunho não é
   * apagado em silêncio: a tela avisa e pede nova geração. Só rascunho; outras situações: `false`.
   */
  stale: boolean;
  /** Motivos de `stale` (mesma lista da elegibilidade); vazio quando não está desatualizado. */
  staleReasons: S2220Problem[];
};

/** A2: os dados de entrada do evento mudaram depois da geração do rascunho. */
export const S2220_INPUT_CHANGED_MESSAGE =
  "Os dados do exame mudaram depois da geração do rascunho (complementar, resultado, aproveitamento, conclusão, examinador, trabalhador ou empresa). Gere o S-2220 novamente.";
/** A2: rascunho anterior ao carimbo dos dados de entrada (0106). */
export const S2220_DRAFT_WITHOUT_STAMP_MESSAGE =
  "Rascunho gerado antes da conferência dos dados de entrada: não é possível saber se ainda corresponde ao exame. Gere o S-2220 novamente.";

function blocked(problems: S2220Problem[]): never {
  throw new ValidationError(s2220BlockedMessage(problems), s2220ProblemFields(problems));
}

/**
 * O ASO assinado é do exame e pode gerar S-2220? Reusa a listagem do ASO assinado (vigência,
 * desatualização e efetividade do fluxo B calculadas com os dados de hoje). Exame de outro tenant
 * ou sem acesso a Medicina → NOT_FOUND; documento de outro exame → NOT_FOUND.
 */
async function eligibleSignedAso(ctx: TenantContext, examId: string, signedId: string) {
  const items = await listSignedAsos(ctx, examId);
  const item = items.find((i) => i.id === signedId);
  if (!item) throw new NotFoundError();
  const problems = s2220EligibilityProblems(item, {
    currentResolved: signedCurrentRows(items).length === 1,
  });
  if (problems.length) blocked(problems);
  return item;
}

/**
 * Procedimentos do S-2220: os do exame e os aproveitados de exame anterior (aceite vigente, NR-7
 * 7.5.17), com a data em que foram feitos. Só código, descrição do "outros" e data: nenhuma
 * situação ou interpretação de resultado sai daqui.
 */
function s2220Procedures(
  facts: Awaited<ReturnType<typeof asoRepo.loadAsoExamFacts>>,
): S2220Procedure[] {
  const own = facts.procedures.map((p) => ({
    id: p.id,
    procedureCode: p.procedureCode,
    otherDescription: p.otherDescription,
    performedAt: p.performedAt,
  }));
  const reused = facts.reuses.map((r) => {
    const source = facts.priorProcedures.find((p) => p.id === r.sourceProcedureId);
    // NOB-110 (A5): aceite vigente que aponta complementar inexistente (legado anterior à 0106) não
    // é descartado em silêncio: o S-2220 não sai até o coordenador revogar o aproveitamento.
    if (!source)
      blocked([
        {
          code: "procedure.reuse_source_missing",
          message: `O aproveitamento aceito do procedimento ${r.procedureCode} aponta um complementar que não existe mais. Peça ao médico responsável pelo PCMSO a revogação do aproveitamento antes de gerar o S-2220.`,
        },
      ]);
    return {
      id: source.id,
      procedureCode: source.procedureCode,
      otherDescription: source.otherDescription,
      performedAt: source.performedAt,
    };
  });
  return [...own, ...reused];
}

/** Coordenador do PCMSO em vigor na data do exame (o mesmo do ASO). */
async function coordinatorOn(
  ctx: TenantContext,
  companyId: string,
  day: string,
): Promise<S2220Coordinator> {
  const inForce = coordinatorInForceOn(
    await listCoordinatorAssignments(ctx, companyId),
    day,
  );
  if (inForce.kind === "none") return { kind: "none" };
  if (inForce.kind === "overlap") return { kind: "overlap" };
  return {
    kind: "in_force",
    name: inForce.assignment.medicoName,
    crm: inForce.assignment.medicoCrm,
    uf: inForce.assignment.medicoRegistrationUf,
  };
}

/**
 * Gera o S-2220 do ASO assinado vigente (NOB-140): elegibilidade → XML (pendências bloqueiam, 422)
 * → validação local no XSD do pacote vigente na data de geração → rascunho idempotente por ASO.
 * Sem assinatura e sem transmissão. XSD recusou: 200 com o XML e os erros, `eventId: null`, sem
 * gravar nada (nem apagar rascunho anterior).
 */
export async function generateS2220FromSignedAso(
  ctx: TenantContext,
  examId: string,
  signedId: string,
  input: unknown,
): Promise<S2220Generation> {
  const exam = examUuid(examId);
  const signed = signedUuid(signedId);
  const body: S2220GenerateInput = s2220GenerateInputSchema.parse(
    input === undefined ? {} : input,
  );
  // NOB-110 (A2): os dados do exame são lidos ANTES da conferência; a gravação os relê com o exame
  // travado e recusa se o carimbo mudou (o XML e a conferência valem para o exame gravado).
  const facts = await asoRepo.loadAsoExamFacts(ctx, exam);
  const factsStamp = asoExamFactsStamp(facts);
  await eligibleSignedAso(ctx, exam, signed);

  const [row, config] = await Promise.all([
    asoRepo.getSignedAso(ctx, signed),
    getEsocialConfig(ctx.tenantId),
  ]);
  const [employee, otherDtAsos, coordinator] = await Promise.all([
    repo.loadEmployeeS2220Facts(ctx, facts.exam.employeeId),
    repo.listOtherS2220DtAsos(ctx.tenantId, facts.exam.employeeId, exam),
    coordinatorOn(ctx, row.companyId, facts.exam.performedAt),
  ]);
  const today = todayInSaoPaulo();
  const result = buildS2220FromSignedAso({
    // Sem configuração salva vale o padrão da tabela (homologação), nunca produção presumida.
    environment: config?.environment ?? "homologation",
    employer: { cnpj: facts.company.cnpj },
    employee: {
      cpf: facts.employee.cpf,
      registration: employee.registration,
      admissionDate: employee.admissionDate,
    },
    otherDtAsos,
    exam: { examType: facts.exam.examType, performedAt: facts.exam.performedAt },
    signedAso: {
      signedOn: row.signedOn,
      conclusion: row.conclusion,
      signerName: row.signerName,
      signerRegistration: row.signerRegistration,
      signerUf: row.signerUf,
    },
    procedures: s2220Procedures(facts),
    coordinator,
    audiometryOrders: body.audiometryOrders,
    generatedAt: new Date(),
    today,
    // Sequencial sorteado; o repositório confere colisão na transação que grava.
    eventSequence: randomInt(1, 100000),
  });
  if (!result.ok) blocked(result.problems);

  const pkg = selectS2220Schema(today);
  if (!pkg) blocked([{ code: "schema", message: S2220_NO_SCHEMA_MESSAGE }]);
  const problems = await validateS2220Xml(result.xml, pkg);
  const schemaVersion = s2220SchemaLabel(pkg);
  if (problems.length)
    return { xml: result.xml, schemaVersion, problems, eventId: null, status: null };
  // Conferência refeita na transação travada pelo exame (ASO substituto registrado no meio).
  const saved = await repo.saveS2220Draft(ctx, {
    examId: exam,
    signedAsoId: signed,
    payload: result.xml,
    eventId: result.eventId,
    factsStamp,
  });
  return {
    xml: saved.xml,
    schemaVersion,
    problems: [],
    eventId: saved.id,
    status: "draft",
  };
}

/**
 * S-2220 atual do ASO assinado (o mais recente, em qualquer situação); `null` sem evento. Só lê o
 * que está gravado: sem revalidar no XSD a cada leitura.
 */
export async function getS2220ForSignedAso(
  ctx: TenantContext,
  examId: string,
  signedId: string,
): Promise<S2220Draft | null> {
  const exam = examUuid(examId);
  const row = await asoRepo.getSignedAso(ctx, signedUuid(signedId));
  if (row.healthExamId !== exam) throw new NotFoundError();
  const event = await repo.getS2220EventForSignedAso(ctx.tenantId, row.id);
  if (!event) return null;
  // A2: o rascunho continua gravado, mas é marcado como desatualizado quando o ASO, hoje, não
  // geraria S-2220 (mesma elegibilidade da geração, com os dados de hoje).
  let staleReasons: S2220Problem[] = [];
  if (event.status === "draft") {
    const items = await listSignedAsos(ctx, exam);
    const item = items.find((i) => i.id === row.id);
    staleReasons = item
      ? s2220EligibilityProblems(item, {
          currentResolved: signedCurrentRows(items).length === 1,
        })
      : [{ code: "aso.missing", message: "ASO assinado não encontrado." }];
    // A2: dados de entrada do rascunho × os de hoje (mesmo carimbo da geração).
    const stampNow = await asoRepo.loadAsoExamFactsStamp(ctx, exam);
    if (event.inputStamp === null)
      staleReasons.push({
        code: "draft.without_input_stamp",
        message: S2220_DRAFT_WITHOUT_STAMP_MESSAGE,
      });
    else if (event.inputStamp !== stampNow)
      staleReasons.push({
        code: "exam.changed_after_generation",
        message: S2220_INPUT_CHANGED_MESSAGE,
      });
  }
  return {
    eventId: event.id,
    status: event.status,
    xml: event.payload,
    createdAt: event.createdAt.toISOString(),
    updatedAt: event.updatedAt.toISOString(),
    stale: staleReasons.length > 0,
    staleReasons,
  };
}
