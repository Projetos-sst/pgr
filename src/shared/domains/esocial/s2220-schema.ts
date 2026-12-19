/**
 * Pacotes XSD oficiais do S-2220 (evtMonit) vendorizados em `./xsd/<data de produção>/` (ver o
 * README da pasta). A NT S-1.3 08/2026 (itens 3.2 e 3.3) liga cada pacote à data de implantação no
 * ambiente de produção; o esquema que vale é o do dia em que o evento é gerado/enviado, nunca a data
 * do ASO. Regra: data de geração do XML (hoje, São Paulo) → pacote com a maior data de produção
 * menor ou igual a ela. Os arquivos do S-2220 são idênticos nos 3 pacotes: as 3 datas apontam para
 * a mesma pasta.
 */

export const S2220_LAYOUT_VERSION = "S-1.3";
export const S2220_NAMESPACE_VERSION = "v_S_01_03_00";
export const S2220_NAMESPACE = `http://www.esocial.gov.br/schema/evt/evtMonit/${S2220_NAMESPACE_VERSION}`;

/** Arquivos que o `evtMonit.xsd` usa (inclui `tipos.xsd`, importa `xmldsig-core-schema.xsd`). */
export const S2220_SCHEMA_ENTRY = "evtMonit.xsd";
export const S2220_SCHEMA_DEPENDENCIES = [
  "tipos.xsd",
  "xmldsig-core-schema.xsd",
] as const;

export type S2220SchemaPackage = {
  /** Data de produção do pacote (texto do link oficial e nome do zip). */
  productionDate: string;
  /** Zip oficial de origem. */
  sourceFile: string;
  /** Pasta (em `./xsd/`) com os arquivos do S-2220 deste pacote. */
  directory: string;
};

export const S2220_SCHEMA_PACKAGES: readonly S2220SchemaPackage[] = [
  {
    productionDate: "2026-12-01",
    sourceFile: "2026-12-01_esquemas_xsd_v_s_01_03_00.zip",
    directory: "2026-12-01",
  },
  {
    productionDate: "2026-12-14",
    sourceFile: "2026-12-14_esquemas_xsd_v_s_01_03_00-2.zip",
    directory: "2026-12-01",
  },
  {
    productionDate: "2027-01-18",
    sourceFile: "2027-01-18_esquemas_xsd_v_s_01_03_00-2.zip",
    directory: "2026-12-01",
  },
];

/** Pacote vigente na data (YYYY-MM-DD); `null` antes do primeiro pacote vendorizado. */
export function selectS2220Schema(
  isoDate: string,
  packages: readonly S2220SchemaPackage[] = S2220_SCHEMA_PACKAGES,
): S2220SchemaPackage | null {
  let chosen: S2220SchemaPackage | null = null;
  for (const pkg of packages)
    if (
      pkg.productionDate <= isoDate &&
      (!chosen || pkg.productionDate > chosen.productionDate)
    )
      chosen = pkg;
  return chosen;
}

/** Rótulo do esquema usado, devolvido junto com o XML. */
export function s2220SchemaLabel(pkg: S2220SchemaPackage): string {
  return `${S2220_LAYOUT_VERSION} (${S2220_NAMESPACE_VERSION}), XSD de produção em ${pkg.productionDate}`;
}

export const S2220_NO_SCHEMA_MESSAGE =
  "Não há esquema XSD do S-2220 vigente na data de geração (o primeiro pacote vendorizado entra em produção em 01/12/2026).";

/**
 * O XSD exige `ds:Signature` no fim do `eSocial`. O sistema não assina (sem certificado, sem
 * transmissão): a validação local aceita só essa ausência. Qualquer outro erro é devolvido.
 */
export function isMissingSignatureError(message: string): boolean {
  return (
    /Element '\{http:\/\/www\.esocial\.gov\.br\/schema\/evt\/evtMonit\/[^}]+\}eSocial'/.test(
      message,
    ) &&
    message.includes(
      "Missing child element(s). Expected is ( {http://www.w3.org/2000/09/xmldsig#}Signature )",
    )
  );
}
