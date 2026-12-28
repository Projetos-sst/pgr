import { createHash } from "node:crypto";

import { coordinatorInForceOn } from "@/shared/domains/medicine/pcmso-coordinators";
import { canonicalRegistrationNumber } from "@/shared/domains/pgr/medicos";

import type { S2220Coordinator, S2220Procedure, S2220Source } from "./s2220";

/**
 * Carimbo dos dados de entrada do S-2220 (NOB-110, auditoria Q-02/Q-03), versão 2.
 *
 * A versão 1 (0106, revisão A2) era o carimbo dos fatos do ASO (`asoExamFactsStamp`): deixava de fora
 * dados que vão no XML (ambiente `tpAmb`, matrícula, ASO assinado, coordenador do `respMonit`) e
 * incluía o que não vai (complementares de TODOS os outros exames do trabalhador na empresa, com
 * situação e interpretação), de modo que um exame posterior desatualizava um rascunho antigo.
 *
 * A versão 2 cobre exatamente os fatos que o XML usa, já na forma em que entram nele: ambiente, raiz
 * do CNPJ, CPF e matrícula, tipo e data do exame, data, conclusão e médico do ASO assinado,
 * procedimentos (do exame e os aproveitados: código, descrição do "outros" e data) e o coordenador
 * em vigor na data do exame (nome, CRM e UF; o cadastro não tem CPF/NIS do responsável e o XML
 * também não os leva). A ordem da audiometria é escolha de quem gera e fica no próprio XML. Fora:
 * data de admissão e `dtAso` de outros S-2220 (só validam), dados de saúde que não vão ao XML.
 *
 * Rascunho com carimbo da versão 1 é comparado pela regra antiga (nunca recalculado em silêncio pela
 * nova); sem carimbo, não é verificável (pede nova geração).
 */
export const S2220_INPUT_STAMP_PREFIX = "s2220-v2:";

export type S2220StampFacts = {
  environment: S2220Source["environment"];
  employer: S2220Source["employer"];
  employee: { cpf: string; registration: string | null };
  exam: S2220Source["exam"];
  signedAso: S2220Source["signedAso"];
  procedures: readonly Pick<
    S2220Procedure,
    "procedureCode" | "otherDescription" | "performedAt"
  >[];
  coordinator: S2220Coordinator;
};

const digits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");
const text = (value: string | null | undefined) => (value ?? "").trim();
const registration = (value: string | null | undefined) =>
  canonicalRegistrationNumber(value) ?? text(value);

export function s2220InputStamp(facts: S2220StampFacts): string {
  const procedures = facts.procedures
    .map((p) => [p.procedureCode, text(p.otherDescription), p.performedAt])
    .sort((a, b) => (a.join("\u0000") < b.join("\u0000") ? -1 : 1));
  const coordinator =
    facts.coordinator.kind === "in_force"
      ? [
          "in_force",
          text(facts.coordinator.name),
          registration(facts.coordinator.crm),
          text(facts.coordinator.uf).toUpperCase(),
        ]
      : [facts.coordinator.kind];
  const canonical = JSON.stringify([
    facts.environment,
    // F6c1: empregador por CNPJ mantém exatamente o carimbo anterior (raiz); o empregador pessoa
    // física (CAEPF) entra como tpInsc 2 + CPF, que nunca coincide com uma raiz de 8 dígitos.
    facts.employer.registrationType === "caepf"
      ? `2:${digits(facts.employer.employerCpf)}`
      : digits(facts.employer.cnpj).slice(0, 8),
    digits(facts.employee.cpf),
    text(facts.employee.registration),
    facts.exam.examType,
    facts.exam.performedAt,
    facts.signedAso.signedOn,
    facts.signedAso.conclusion,
    text(facts.signedAso.signerName),
    registration(facts.signedAso.signerRegistration),
    text(facts.signedAso.signerUf).toUpperCase(),
    procedures,
    coordinator,
  ]);
  return S2220_INPUT_STAMP_PREFIX + createHash("sha256").update(canonical).digest("hex");
}

/** Carimbo da versão 2 (comparável pela regra nova)? Versão 1 e ausência: não. */
export function isS2220InputStampV2(stamp: string | null): boolean {
  return stamp !== null && stamp.startsWith(S2220_INPUT_STAMP_PREFIX);
}

/**
 * Procedimentos do S-2220: os do exame e os aproveitados de exame anterior (aceite vigente, NR-7
 * 7.5.17), com a data em que foram feitos. Só código, descrição do "outros" e data. Aceite que aponta
 * complementar inexistente (legado anterior à 0106) vai em `missingSources` (quem gera bloqueia).
 */
export function s2220ProceduresOf(facts: {
  procedures: readonly S2220Procedure[];
  reuses: readonly { procedureCode: string; sourceProcedureId: string }[];
  priorProcedures: readonly S2220Procedure[];
}): { procedures: S2220Procedure[]; missingSources: string[] } {
  const pick = (p: S2220Procedure): S2220Procedure => ({
    id: p.id,
    procedureCode: p.procedureCode,
    otherDescription: p.otherDescription,
    performedAt: p.performedAt,
  });
  const missingSources: string[] = [];
  const reused: S2220Procedure[] = [];
  for (const r of facts.reuses) {
    const source = facts.priorProcedures.find((p) => p.id === r.sourceProcedureId);
    if (source) reused.push(pick(source));
    else missingSources.push(r.procedureCode);
  }
  return { procedures: [...facts.procedures.map(pick), ...reused], missingSources };
}

/** Coordenador do PCMSO em vigor na data do exame (o do ASO), na forma do `respMonit`. */
export function s2220CoordinatorOf(
  history: readonly {
    startsOn: string;
    endsOn: string | null;
    medicoName: string;
    medicoCrm: string;
    medicoRegistrationUf: string | null;
  }[],
  day: string,
): S2220Coordinator {
  const inForce = coordinatorInForceOn(history, day);
  if (inForce.kind === "none") return { kind: "none" };
  if (inForce.kind === "overlap") return { kind: "overlap" };
  return {
    kind: "in_force",
    name: inForce.assignment.medicoName,
    crm: inForce.assignment.medicoCrm,
    uf: inForce.assignment.medicoRegistrationUf,
  };
}
