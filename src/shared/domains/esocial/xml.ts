/**
 * Helpers de montagem de XML dos eventos SST do eSocial. Layout simplificado mas
 * estruturalmente fiel (cabeçalho `ideEvento` + `ideEmpregador` + bloco do
 * evento). Ambiente fixo em **Produção** (`ambientePadrao="Producao"`, `tpAmb=1`).
 */

export const ESOCIAL_AMBIENTE = "Producao";
export const ESOCIAL_VERSAO = "S-1.3";

/**
 * Caracteres que o XML 1.0 não aceita: controle (exceto tab, LF e CR), U+FFFE/U+FFFF e
 * surrogates soltos. São removidos, porque qualquer um deles deixaria o XML malformado.
 */
const XML_INVALID_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

// Escapa caracteres reservados de XML (e remove os inválidos no XML 1.0).
export function xmlEscape(value: string): string {
  return value
    .replace(XML_INVALID_CHARS, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// Monta uma tag simples <nome>valor</nome> (valor escapado).
export function tag(name: string, value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  return `<${name}>${xmlEscape(String(value))}</${name}>`;
}

// Envelope do evento: <eSocial><evt... ambientePadrao="Producao"><ideEvento/>...
export function buildEnvelope(
  eventTag: string,
  eventId: string,
  innerXml: string,
): string {
  const ideEvento =
    `<ideEvento>${tag("indRetif", 1)}${tag("tpAmb", 1)}` +
    `${tag("procEmi", 1)}${tag("verProc", "SST-Manager")}</ideEvento>`;
  return (
    `<eSocial xmlns="http://www.esocial.gov.br/schema/evt/${eventTag}/v${ESOCIAL_VERSAO}">` +
    `<${eventTag} Id="${xmlEscape(eventId)}" ambientePadrao="${ESOCIAL_AMBIENTE}">` +
    `${ideEvento}${innerXml}` +
    `</${eventTag}></eSocial>`
  );
}

// Gera um Id de evento no formato eSocial (ID + tpInsc + nrInsc + sequencial).
export function buildEventId(seed: string): string {
  const digits = seed.replace(/\D/g, "").padEnd(8, "0").slice(0, 8);
  return `ID1${digits}${"0".repeat(26).slice(0, 26)}`.slice(0, 36);
}
