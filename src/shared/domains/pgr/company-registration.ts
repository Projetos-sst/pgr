import { isValidCnpjChecksum, normalizeCnpj } from "./cnpj";
import { isValidCpf } from "./cpf";

/**
 * Inscrição da organização no ASO (NOB-110, F6c1, lacuna 2; NR-7 7.5.19.1 a: "CNPJ ou CAEPF").
 * Um só documento por empresa, escolhido no cadastro (D2.4). Regras conservadoras:
 * - o CAEPF é a inscrição do ESTABELECIMENTO do empregador pessoa física. O sistema confere só o
 *   formato (14 dígitos): a composição e o algoritmo do dígito verificador não estão na matriz
 *   normativa e ficam "a conferir" (D2.1). Nada de DV inventado;
 * - o CAEPF NÃO é `ideEmpregador` do eSocial: o XSD vendorizado só aceita `tpInsc` 1 (CNPJ) ou
 *   2 (CPF) no empregador. Empregador pessoa física vai ao S-2220 pelo CPF (D2.2);
 * - o CPF do empregador só existe com CAEPF (minimização de dado pessoal) e tem DV de CPF;
 * - CNO fica fora (decisão do Carlos).
 */
export const COMPANY_REGISTRATION_TYPES = ["cnpj", "caepf"] as const;
export type CompanyRegistrationType = (typeof COMPANY_REGISTRATION_TYPES)[number];

export const COMPANY_REGISTRATION_TYPE_LABELS: Record<CompanyRegistrationType, string> = {
  cnpj: "CNPJ",
  caepf: "CAEPF",
};

/** Opções da tela de cadastro (o texto explica o caso do CAEPF). */
export const COMPANY_REGISTRATION_TYPE_OPTION_LABELS: Record<
  CompanyRegistrationType,
  string
> = {
  cnpj: "CNPJ",
  caepf: "CAEPF (empregador pessoa física)",
};

/** Padrões do banco (CHECK) e do domínio: só dígitos. */
export const CAEPF_PATTERN_SOURCE = "^[0-9]{14}$";
export const EMPLOYER_CPF_PATTERN_SOURCE = "^[0-9]{11}$";

/** Aviso fixo enquanto o algoritmo do DV do CAEPF não for conferido na fonte (D2.1). */
export const CAEPF_CHECK_DIGIT_NOT_VERIFIED =
  "O dígito verificador do CAEPF não é conferido pelo sistema (algoritmo a conferir na fonte): só o formato de 14 dígitos.";

export const EMPLOYER_CPF_HINT =
  "CPF do empregador pessoa física: usado só no S-2220 (o CAEPF não identifica o empregador no eSocial).";

const onlyDigits = (value: string | null | undefined) =>
  typeof value === "string" ? value.replace(/\D/g, "") : "";

export function normalizeCaepf(value: string | null | undefined): string {
  return onlyDigits(value);
}

export function isCaepfFormat(value: string): boolean {
  return new RegExp(CAEPF_PATTERN_SOURCE).test(value);
}

export type CompanyRegistrationFacts = {
  /** Ausente/`null` = `cnpj` (empresas anteriores à 0120). */
  registrationType?: CompanyRegistrationType | null;
  cnpj: string | null;
  caepf?: string | null;
  employerCpf?: string | null;
};

export function companyRegistrationType(
  company: Pick<CompanyRegistrationFacts, "registrationType">,
): CompanyRegistrationType {
  return company.registrationType === "caepf" ? "caepf" : "cnpj";
}

/** Inscrição como impressa: CNPJ com máscara; CAEPF só com os dígitos (máscara a conferir). */
export function formatCompanyRegistration(
  type: CompanyRegistrationType,
  value: string | null | undefined,
): string {
  if (type === "caepf") return normalizeCaepf(value);
  const d = normalizeCnpj(value ?? "");
  if (d.length !== 14) return value ?? "";
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

export type CompanyAsoDocument =
  | { ok: true; type: CompanyRegistrationType; number: string; label: string }
  | { ok: false; type: CompanyRegistrationType; label: string; message: string };

/**
 * Documento da alínea a do ASO (e do PCMSO): o do tipo escolhido no cadastro. Sem o número desse
 * tipo, não há documento (o outro número, se houver, não substitui a escolha).
 */
export function companyAsoDocument(
  company: CompanyRegistrationFacts,
): CompanyAsoDocument {
  const type = companyRegistrationType(company);
  const label = COMPANY_REGISTRATION_TYPE_LABELS[type];
  if (type === "caepf") {
    const number = normalizeCaepf(company.caepf);
    return number
      ? { ok: true, type, number, label }
      : {
          ok: false,
          type,
          label,
          message:
            "Empresa com inscrição por CAEPF escolhida no cadastro, sem o CAEPF informado.",
        };
  }
  const number = company.cnpj ? normalizeCnpj(company.cnpj) : "";
  return number
    ? { ok: true, type, number, label }
    : {
        ok: false,
        type,
        label,
        message:
          "Empresa sem CNPJ cadastrado. Empregador pessoa física: escolha o CAEPF como inscrição no cadastro da empresa.",
      };
}

export type S2220EmployerProblem = { code: string; message: string };
export type S2220Employer =
  | { ok: true; tpInsc: "1" | "2"; nrInsc: string }
  | { ok: false; problems: S2220EmployerProblem[] };

/**
 * `ideEmpregador` do S-2220 (XSD vendorizado: `tpInsc` 1 ou 2). CNPJ → `tpInsc` 1 com a raiz (8
 * posições); CAEPF → empregador pessoa física pelo CPF (`tpInsc` 2, 11 dígitos). O CAEPF nunca vai
 * ao `ideEmpregador`.
 */
export function s2220Employer(company: CompanyRegistrationFacts): S2220Employer {
  if (companyRegistrationType(company) === "caepf") {
    const cpf = onlyDigits(company.employerCpf);
    if (!cpf)
      return {
        ok: false,
        problems: [
          {
            code: "employer.cpf",
            message:
              "Empresa inscrita por CAEPF sem o CPF do empregador pessoa física cadastrado (ideEmpregador, tpInsc 2). O CAEPF não identifica o empregador no eSocial.",
          },
        ],
      };
    if (!isValidCpf(cpf))
      return {
        ok: false,
        problems: [
          {
            code: "employer.cpf",
            message: "O CPF do empregador pessoa física é inválido (ideEmpregador).",
          },
        ],
      };
    return { ok: true, tpInsc: "2", nrInsc: cpf };
  }
  const cnpj = company.cnpj ? normalizeCnpj(company.cnpj) : "";
  if (!cnpj)
    return {
      ok: false,
      problems: [
        {
          code: "employer.cnpj",
          message: "A empresa do exame não tem CNPJ cadastrado (ideEmpregador).",
        },
      ],
    };
  if (!isValidCnpjChecksum(cnpj))
    return {
      ok: false,
      problems: [
        {
          code: "employer.cnpj",
          message: "O CNPJ da empresa do exame é inválido (ideEmpregador).",
        },
      ],
    };
  return { ok: true, tpInsc: "1", nrInsc: cnpj.slice(0, 8) };
}
