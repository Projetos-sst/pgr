import { z } from "zod";

import type { ExamType } from "@/shared/domains/pgr/health-exams";
import { CLINICAL_EXAM_PROCEDURE_CODE } from "@/shared/domains/medicine/exam-rules";
import {
  s2220Employer,
  type CompanyRegistrationType,
} from "@/shared/domains/pgr/company-registration";
import { isValidCpf } from "@/shared/domains/pgr/cpf";
import { canonicalRegistrationNumber } from "@/shared/domains/pgr/medicos";

import { S2220_NAMESPACE } from "./s2220-schema";
import { xmlEscape } from "./xml";

/**
 * S-2220 (evtMonit, leiaute S-1.3 até a NT 08/2026) a partir do ASO ASSINADO vigente (NOB-140).
 * Só gera o XML: nada é assinado nem transmitido. Campos conferidos no leiaute e no `evtMonit.xsd`
 * vendorizado (ver `xsd/2026-12-01/README.md` e a matriz normativa §11).
 *
 * Fonte de cada campo (nada é inventado; faltou dado obrigatório → pendência bloqueante):
 * - `ideEmpregador`: CNPJ da empresa onde o exame foi realizado (raiz, 8 posições, `tpInsc` 1) ou,
 *   na empresa inscrita por CAEPF (empregador pessoa física, NOB-110 F6c1), o CPF do empregador
 *   (`tpInsc` 2, 11 dígitos). O CAEPF não é `ideEmpregador` (XSD: `tpInsc` 1 ou 2);
 * - `ideVinculo`: CPF e matrícula do funcionário (`codCateg` só existe para TSVE sem matrícula, e o
 *   cadastro não tem categoria: matrícula ausente bloqueia);
 * - `tpExameOcup`: tipo do exame (o sistema não tem "monitoração pontual", código 4);
 * - `dtAso`: data de assinatura do ASO; `resAso`: conclusão apto/inapto do documento assinado (o
 *   "apto com restrição" já chega confirmado pelo examinador como apto ou inapto);
 * - `exame`: avaliação clínica (0295, na data do exame) + complementares do exame e os aproveitados
 *   (NR-7 7.5.17), com código da Tabela 27; `obsProc` só nos códigos genéricos; `ordExame` só na
 *   audiometria (0281), informado por quem gera (o sistema não guarda a ordem); `indResult` é
 *   opcional no leiaute e não é enviado (resultado é dado clínico);
 * - `medico`: o signatário do ASO (examinador); `respMonit`: coordenador do PCMSO em vigor na data
 *   do exame, quando houver (sem `cpfResp`: o cadastro do médico não tem CPF, e o campo é opcional).
 * Aptidões para atividades específicas (NR-7 7.5.19.2) não existem no leiaute e não entram.
 */

export const TP_EXAME_OCUP: Record<ExamType, "0" | "1" | "2" | "3" | "9"> = {
  admissional: "0",
  periodic: "1",
  return_to_work: "2",
  change_of_function: "3",
  dismissal: "9",
};

/** Códigos da Tabela 27 que exigem `obsProc` (validação do campo no leiaute). */
export const OBS_PROC_REQUIRED_CODES: ReadonlySet<string> = new Set([
  "0583",
  "0998",
  "0999",
  "1128",
  "1230",
  "1992",
  "1993",
  "1994",
  "1995",
  "1996",
  "1997",
  "1998",
  "1999",
  "9999",
]);

/** Audiometria tonal ocupacional: `ordExame` obrigatório. */
export const AUDIOMETRY_PROCEDURE_CODE = "0281";

const UFS = new Set([
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
]);

const MAX_EXAMS = 99;
const MAX_OBS_PROC = 999;
const NAME_MIN = 2;
const NAME_MAX = 70;
const MATRICULA_MAX = 30;
const VER_PROC = "PGR-e 1.0";

export type AudiometryOrder = "initial" | "sequential";

export const AUDIOMETRY_ORDER_LABELS: Record<AudiometryOrder, string> = {
  initial: "Inicial (referência)",
  sequential: "Sequencial",
};

/** Corpo do POST de geração: só a ordem de cada audiometria (o resto vem do cadastro). */
export const s2220GenerateInputSchema = z
  .object({
    audiometryOrders: z
      .array(
        z
          .object({
            procedureId: z.uuid("Procedimento inválido."),
            order: z.enum(["initial", "sequential"], {
              error: "Ordem da audiometria: inicial ou sequencial.",
            }),
          })
          .strict(),
      )
      .max(MAX_EXAMS)
      .default([]),
  })
  .strict();
export type S2220GenerateInput = z.output<typeof s2220GenerateInputSchema>;

export type S2220Problem = {
  /** Chave estável (vira `fields` no erro 422). */
  code: string;
  message: string;
};

export type S2220Procedure = {
  /** Linha de `health_exam_procedures` (do exame ou a aproveitada de exame anterior). */
  id: string;
  procedureCode: string;
  otherDescription: string | null;
  performedAt: string;
};

export type S2220Coordinator =
  | { kind: "none" }
  | { kind: "overlap" }
  | { kind: "in_force"; name: string; crm: string; uf: string | null };

export type S2220Source = {
  environment: "production" | "homologation";
  /**
   * NOB-110 (F6c1): `registrationType` ausente = CNPJ. Com CAEPF, o empregador vai pelo
   * `employerCpf` (pessoa física).
   */
  employer: {
    cnpj: string | null;
    registrationType?: CompanyRegistrationType | null;
    employerCpf?: string | null;
  };
  employee: {
    cpf: string;
    registration: string | null;
    /** Data de admissão cadastrada (opcional): o leiaute exige dtAso ≥ admissão fora do admissional. */
    admissionDate?: string | null;
  };
  exam: { examType: ExamType; performedAt: string };
  /**
   * `dtAso` dos outros S-2220 já gerados para o funcionário (outros exames). No admissional, o
   * leiaute recusa se existir S-2220 com `dtAso` anterior no mesmo contrato.
   */
  otherDtAsos?: readonly string[];
  signedAso: {
    signedOn: string;
    conclusion: "fit" | "unfit";
    signerName: string;
    signerRegistration: string;
    signerUf: string;
  };
  procedures: S2220Procedure[];
  coordinator: S2220Coordinator;
  audiometryOrders: readonly { procedureId: string; order: AudiometryOrder }[];
  /** Instante da geração (Id do evento) e "hoje" em São Paulo (dtAso não pode ser futura). */
  generatedAt: Date;
  today: string;
  /** Sequencial do Id do evento (1 a 99999); o repositório confere colisão ao gravar. */
  eventSequence?: number;
};

export type S2220BuildResult =
  | { ok: true; xml: string; eventId: string }
  | { ok: false; problems: S2220Problem[] };

function onlyDigits(value: string): string {
  return value.replace(/\D/g, "");
}

export { isValidCpf };

function nameOk(value: string): boolean {
  return value.length >= NAME_MIN && value.length <= NAME_MAX && /\S/.test(value);
}

function tag(name: string, value: string): string {
  return `<${name}>${xmlEscape(value)}</${name}>`;
}

/** AAAAMMDDHHMMSS do instante, no fuso de São Paulo. */
function saoPauloStamp(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}${get("month")}${get("day")}${get("hour")}${get("minute")}${get("second")}`;
}

/**
 * Id do evento: "ID" + tpInsc + inscrição com 14 posições (raiz do CNPJ, ou o CPF do empregador
 * pessoa física, completados com zeros à direita) + AAAAMMDDHHMMSS + sequencial de 5 dígitos
 * (padrão `TS_Id`). A forma com `tpInsc` 2 segue a mesma regra do CNPJ e fica "a conferir" no
 * leiaute (desenho F6 §3.2); nada é transmitido.
 */
export function s2220EventId(
  inscription: string,
  generatedAt: Date,
  sequence = 1,
  tpInsc: "1" | "2" = "1",
): string {
  return `ID${tpInsc}${inscription.padEnd(14, "0")}${saoPauloStamp(generatedAt)}${String(sequence).padStart(5, "0")}`;
}

type ExamLine = {
  dtExm: string;
  procRealizado: string;
  obsProc: string | null;
  ordExame: "1" | "2" | null;
};

function examLines(source: S2220Source, problems: S2220Problem[]): ExamLine[] {
  const dtAso = source.signedAso.signedOn;
  const orders = new Map(source.audiometryOrders.map((o) => [o.procedureId, o.order]));
  const lines: ExamLine[] = [
    {
      dtExm: source.exam.performedAt,
      procRealizado: CLINICAL_EXAM_PROCEDURE_CODE,
      obsProc: null,
      ordExame: null,
    },
  ];
  const seen = new Map<string, string | null>([
    [`${source.exam.performedAt}|${CLINICAL_EXAM_PROCEDURE_CODE}`, null],
  ]);
  for (const p of source.procedures) {
    const label = `Procedimento ${p.procedureCode} de ${p.performedAt}`;
    if (!/^\d{4}$/.test(p.procedureCode)) {
      problems.push({
        code: `procedure.${p.id}.code`,
        message: `${label}: código fora do padrão da Tabela 27 (4 dígitos).`,
      });
      continue;
    }
    const description = p.otherDescription?.trim() || null;
    const key = `${p.performedAt}|${p.procedureCode}`;
    if (seen.has(key)) {
      // O par data + código identifica o exame no evento (CHAVE_GRUPO do leiaute). Repetição
      // idêntica (ex.: 0295 também lançado como procedimento) é a mesma linha; diferente bloqueia.
      if (seen.get(key) !== description)
        problems.push({
          code: `procedure.${p.id}.duplicate`,
          message: `${label}: há mais de um procedimento com o mesmo código na mesma data; o S-2220 identifica o exame por código e data.`,
        });
      continue;
    }
    seen.set(key, description);
    let obsProc: string | null = null;
    if (OBS_PROC_REQUIRED_CODES.has(p.procedureCode)) {
      if (!description)
        problems.push({
          code: `procedure.${p.id}.obsProc`,
          message: `${label}: o código é genérico e o eSocial exige a descrição do procedimento (obsProc), que não está no cadastro.`,
        });
      else if (description.length > MAX_OBS_PROC)
        problems.push({
          code: `procedure.${p.id}.obsProc`,
          message: `${label}: a descrição passa de ${MAX_OBS_PROC} caracteres (limite do obsProc).`,
        });
      else obsProc = description;
    }
    let ordExame: "1" | "2" | null = null;
    if (p.procedureCode === AUDIOMETRY_PROCEDURE_CODE) {
      const order = orders.get(p.id);
      if (!order)
        problems.push({
          code: `procedure.${p.id}.ordExame`,
          message: `${label}: informe se a audiometria é inicial (referência) ou sequencial (ordExame, obrigatório para o código 0281). O sistema não guarda essa informação.`,
        });
      else ordExame = order === "initial" ? "1" : "2";
    }
    if (p.performedAt > dtAso)
      problems.push({
        code: `procedure.${p.id}.date`,
        message: `${label}: a data do exame é posterior à data do ASO (${dtAso}).`,
      });
    lines.push({
      dtExm: p.performedAt,
      procRealizado: p.procedureCode,
      obsProc,
      ordExame,
    });
  }
  if (source.exam.performedAt > dtAso)
    problems.push({
      code: "exam.date",
      message: `A data do exame clínico (${source.exam.performedAt}) é posterior à data do ASO (${dtAso}).`,
    });
  if (lines.length > MAX_EXAMS)
    problems.push({
      code: "procedures.count",
      message: `O S-2220 aceita até ${MAX_EXAMS} exames; este ASO tem ${lines.length}.`,
    });
  return lines.sort(
    (a, b) =>
      a.dtExm.localeCompare(b.dtExm) || a.procRealizado.localeCompare(b.procRealizado),
  );
}

/**
 * Monta o XML do S-2220 (sem assinatura) a partir do ASO assinado. Função pura: devolve as
 * pendências bloqueantes em vez de preencher valor ausente.
 */
export function buildS2220FromSignedAso(source: S2220Source): S2220BuildResult {
  const problems: S2220Problem[] = [];

  // NOB-110 (F6c1): CNPJ → tpInsc 1 com a raiz; CAEPF → empregador pessoa física pelo CPF.
  const employer = s2220Employer(source.employer);
  if (!employer.ok) problems.push(...employer.problems);

  const cpf = onlyDigits(source.employee.cpf ?? "");
  if (!isValidCpf(cpf))
    problems.push({
      code: "employee.cpf",
      message: "O CPF do funcionário é inválido (cpfTrab).",
    });
  const matricula = source.employee.registration?.trim() ?? "";
  if (!matricula)
    problems.push({
      code: "employee.registration",
      message:
        "O funcionário não tem matrícula cadastrada. O S-2220 exige a matrícula do vínculo informada no S-2200 (o envio sem matrícula só vale para trabalhador sem vínculo, com categoria).",
    });
  else if (matricula.length > MATRICULA_MAX)
    problems.push({
      code: "employee.registration",
      message: `A matrícula do funcionário passa de ${MATRICULA_MAX} caracteres.`,
    });

  const tpExameOcup = TP_EXAME_OCUP[source.exam.examType];
  if (!tpExameOcup)
    problems.push({ code: "exam.type", message: "Tipo de exame sem código no eSocial." });

  const dtAso = source.signedAso.signedOn;
  if (dtAso > source.today)
    problems.push({
      code: "aso.date",
      message: "A data do ASO é futura; o eSocial exige data igual ou anterior a hoje.",
    });

  // Regras do leiaute conferíveis com os dados locais (o eSocial confere de novo no envio).
  if (tpExameOcup === "0") {
    const earlier = (source.otherDtAsos ?? []).filter((d) => d < dtAso).sort();
    if (earlier.length)
      problems.push({
        code: "aso.admissional_order",
        message: `Exame admissional: já existe S-2220 deste funcionário com data de ASO anterior (${earlier[0]}). O eSocial recusa o admissional depois de outro S-2220 do mesmo contrato.`,
      });
  } else if (source.employee.admissionDate && dtAso < source.employee.admissionDate)
    problems.push({
      code: "aso.before_admission",
      message: `A data do ASO (${dtAso}) é anterior à admissão do funcionário (${source.employee.admissionDate}); fora do admissional, o eSocial exige data igual ou posterior.`,
    });

  const lines = examLines(source, problems);

  const examinerName = source.signedAso.signerName.trim();
  const examinerCrm = canonicalRegistrationNumber(source.signedAso.signerRegistration);
  const examinerUf = source.signedAso.signerUf.trim().toUpperCase();
  if (!nameOk(examinerName))
    problems.push({
      code: "examiner.name",
      message: `O nome do médico emitente do ASO precisa ter de ${NAME_MIN} a ${NAME_MAX} caracteres (nmMed).`,
    });
  if (!examinerCrm || examinerCrm.length > 10)
    problems.push({
      code: "examiner.crm",
      message:
        "O CRM do médico emitente do ASO não é um número válido de até 10 dígitos (nrCRM).",
    });
  if (!UFS.has(examinerUf))
    problems.push({
      code: "examiner.uf",
      message: "A UF do CRM do médico emitente do ASO é inválida (ufCRM).",
    });

  let respMonit = "";
  if (source.coordinator.kind === "overlap")
    problems.push({
      code: "coordinator.overlap",
      message:
        "Há mais de uma designação de coordenador do PCMSO em vigor na data do exame. O sistema não escolhe uma delas (respMonit).",
    });
  else if (source.coordinator.kind === "in_force") {
    const name = source.coordinator.name.trim();
    const crm = canonicalRegistrationNumber(source.coordinator.crm);
    const uf = (source.coordinator.uf ?? "").trim().toUpperCase();
    if (!nameOk(name))
      problems.push({
        code: "coordinator.name",
        message: `O nome do coordenador do PCMSO precisa ter de ${NAME_MIN} a ${NAME_MAX} caracteres (nmResp).`,
      });
    if (!crm || crm.length > 10)
      problems.push({
        code: "coordinator.crm",
        message:
          "O CRM do coordenador do PCMSO não é um número válido de até 10 dígitos (nrCRM).",
      });
    if (!UFS.has(uf))
      problems.push({
        code: "coordinator.uf",
        message: "O cadastro do coordenador do PCMSO não tem UF do CRM válida (ufCRM).",
      });
    if (crm)
      respMonit = `<respMonit>${tag("nmResp", name)}${tag("nrCRM", crm)}${tag("ufCRM", uf)}</respMonit>`;
  }

  if (problems.length) return { ok: false, problems };

  if (!employer.ok) return { ok: false, problems };
  const eventId = s2220EventId(
    employer.nrInsc,
    source.generatedAt,
    source.eventSequence ?? 1,
    employer.tpInsc,
  );
  const exames = lines
    .map(
      (l) =>
        `<exame>${tag("dtExm", l.dtExm)}${tag("procRealizado", l.procRealizado)}` +
        `${l.obsProc ? tag("obsProc", l.obsProc) : ""}${l.ordExame ? tag("ordExame", l.ordExame) : ""}</exame>`,
    )
    .join("");
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<eSocial xmlns="${S2220_NAMESPACE}">` +
    `<evtMonit Id="${eventId}">` +
    `<ideEvento>${tag("indRetif", "1")}${tag("tpAmb", source.environment === "production" ? "1" : "2")}` +
    `${tag("procEmi", "1")}${tag("verProc", VER_PROC)}</ideEvento>` +
    `<ideEmpregador>${tag("tpInsc", employer.tpInsc)}${tag("nrInsc", employer.nrInsc)}</ideEmpregador>` +
    `<ideVinculo>${tag("cpfTrab", cpf)}${tag("matricula", matricula)}</ideVinculo>` +
    `<exMedOcup>${tag("tpExameOcup", tpExameOcup)}` +
    `<aso>${tag("dtAso", dtAso)}${tag("resAso", source.signedAso.conclusion === "fit" ? "1" : "2")}` +
    exames +
    `<medico>${tag("nmMed", examinerName)}${tag("nrCRM", examinerCrm!)}${tag("ufCRM", examinerUf)}</medico>` +
    `</aso>${respMonit}</exMedOcup>` +
    `</evtMonit></eSocial>`;
  return { ok: true, xml, eventId };
}

/** Mesmo Id com outro sequencial (últimas 5 posições), para desfazer colisão ao gravar. */
export function s2220ResequenceEventId(eventId: string, sequence: number): string {
  return `${eventId.slice(0, 31)}${String(sequence).padStart(5, "0")}`;
}

/** Troca o Id do evento no XML (aparece uma vez só, no atributo do `evtMonit`). */
export function s2220WithEventId(xml: string, from: string, to: string): string {
  return xml.replace(`<evtMonit Id="${from}">`, `<evtMonit Id="${to}">`);
}

/** `dtAso` de um XML de S-2220 guardado (`null` se não houver). */
export function s2220DtAsoOf(xml: string): string | null {
  return /<dtAso>(\d{4}-\d{2}-\d{2})<\/dtAso>/.exec(xml)?.[1] ?? null;
}

/**
 * Chave do lock transacional da geração do S-2220: por EXAME (não por ASO), para serializar a
 * geração com o registro de um ASO substituto do mesmo exame.
 */
export function s2220ExamLockKey(orgId: string, examId: string): string {
  return `esocial-s2220:${orgId}:${examId}`;
}

/**
 * Já há S-2220 fora de rascunho (pendente, enviado…) para um ASO substituído do exame. O correto
 * seria retificar (`indRetif` 2 + `nrRecibo` do evento original), o que depende da transmissão e
 * do recibo do governo, fora do escopo: o sistema recusa em vez de simular a retificação.
 */
export const S2220_RETIFICATION_MESSAGE =
  "Já existe S-2220 enviado/pendente para o ASO substituído; a retificação (indRetif 2 + nrRecibo) depende da transmissão, fora do escopo.";

// ── Elegibilidade do ASO assinado ────────────────────────────────────────────

/** Situação do ASO assinado como a listagem do exame devolve (ver `listSignedAsos`). */
export type S2220SignedAsoState = {
  replacedById: string | null;
  outdated?: boolean;
  outdatedComparable?: boolean;
  notComparableReason?: "conference_blocked" | "reuse_after_preview";
  effective: boolean;
  externalStatus: string;
  origin?: "examiner" | "external_clinic";
  /** Resultado pendente registrado no exame ou no aproveitado (NOB-110, auditoria C-02). */
  resultPending?: boolean;
};

const NOT_EFFECTIVE_MESSAGES: Record<string, string> = {
  pending_clinical_release:
    "O ASO de clínica externa aguarda a liberação clínica do coordenador do PCMSO.",
  pending_clinical_review:
    "O ASO de clínica externa tem complementar a revisar (alterado ou sem interpretação) sem liberação clínica.",
  pending_result:
    "O ASO de clínica externa tem complementar com resultado pendente registrado no exame (ou no aproveitado).",
};

/**
 * Só ASO assinado vigente (não substituído), ainda correspondente ao exame e efetivo (fluxo B
 * liberado quando exige) gera S-2220.
 */
export function s2220EligibilityProblems(
  signed: S2220SignedAsoState,
  { currentResolved }: { currentResolved: boolean },
): S2220Problem[] {
  const problems: S2220Problem[] = [];
  if (!currentResolved)
    problems.push({
      code: "aso.current_ambiguous",
      message:
        "Há mais de um ASO assinado vigente neste exame (registro anterior à regra de vigência única). Regularize antes de gerar o S-2220.",
    });
  if (signed.replacedById)
    problems.push({
      code: "aso.replaced",
      message:
        "Este ASO assinado foi substituído. Gere o S-2220 a partir do ASO assinado vigente.",
    });
  if (signed.outdated === true)
    problems.push({
      code: "aso.outdated",
      message:
        "Os dados do exame mudaram depois da assinatura: o ASO assinado não corresponde mais ao exame. Registre a substituição antes de gerar o S-2220.",
    });
  else if (signed.outdatedComparable === false)
    problems.push({
      code: "aso.not_comparable",
      message:
        signed.notComparableReason === "reuse_after_preview"
          ? "Não foi possível conferir se o ASO assinado ainda corresponde ao exame (a prévia assinada é anterior ao aproveitamento de exame complementar aceito hoje). Registre a substituição do ASO antes de gerar o S-2220."
          : "Não foi possível conferir se o ASO assinado ainda corresponde ao exame (a conferência do ASO tem pendências).",
    });
  // NOB-110 (auditoria C-02): no fluxo A, o resultado pendente registrado depois do ASO também
  // impede o S-2220 (no fluxo B ele já tira a efetividade: `pending_result`).
  if (signed.origin === "examiner" && signed.resultPending === true)
    problems.push({
      code: "aso.result_pending",
      message:
        "Há complementar com resultado pendente neste exame (ou no aproveitado). O S-2220 só é gerado com o resultado disponível.",
    });
  if (!signed.effective)
    problems.push({
      code: "aso.not_effective",
      message:
        NOT_EFFECTIVE_MESSAGES[signed.externalStatus] ??
        "O ASO assinado ainda não é efetivo.",
    });
  return problems;
}

/** Mensagem do 422 com a lista de pendências (a lista vai em `fields`). */
export function s2220BlockedMessage(problems: readonly S2220Problem[]): string {
  return `O S-2220 não pode ser gerado: ${problems.length} pendência(s). ${problems.map((p) => p.message).join(" ")}`;
}

export function s2220ProblemFields(
  problems: readonly S2220Problem[],
): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const p of problems)
    fields[p.code] = fields[p.code] ? `${fields[p.code]} ${p.message}` : p.message;
  return fields;
}
