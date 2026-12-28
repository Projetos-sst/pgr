import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { validateXML } from "xmllint-wasm";

import {
  isMissingSignatureError,
  S2220_NAMESPACE,
  S2220_SCHEMA_DEPENDENCIES,
  S2220_SCHEMA_ENTRY,
  type S2220SchemaPackage,
} from "@/shared/domains/esocial/s2220-schema";
import type { S2220Problem } from "@/shared/domains/esocial/s2220";

/**
 * Validação local do XML do S-2220 contra o XSD oficial vendorizado (libxml2 compilado em WASM,
 * `xmllint-wasm`, sem build nativo). Nada sai da máquina: sem certificado, sem webservice.
 * Os arquivos ficam em `src/shared/domains/esocial/xsd/` (incluídos no trace pelo `next.config`).
 */
const XSD_ROOT = path.join(process.cwd(), "src", "shared", "domains", "esocial", "xsd");

const cache = new Map<string, Promise<{ fileName: string; contents: string }[]>>();

function loadSchemaFiles(directory: string) {
  let files = cache.get(directory);
  if (!files) {
    files = Promise.all(
      [S2220_SCHEMA_ENTRY, ...S2220_SCHEMA_DEPENDENCIES].map(async (fileName) => ({
        fileName,
        contents: await readFile(path.join(XSD_ROOT, directory, fileName), "utf8"),
      })),
    );
    // Falha de leitura não fica em cache (a próxima tentativa relê).
    files.catch(() => cache.delete(directory));
    cache.set(directory, files);
  }
  return files;
}

/**
 * Valida o XML (sem assinatura) contra o pacote escolhido. A única ausência aceita é a do
 * `ds:Signature` exigido no fim do envelope: o sistema não assina. Devolve os demais erros.
 */
export async function validateS2220Xml(
  xml: string,
  pkg: S2220SchemaPackage,
): Promise<S2220Problem[]> {
  const [entry, ...dependencies] = await loadSchemaFiles(pkg.directory);
  let result: Awaited<ReturnType<typeof validateXML>>;
  try {
    result = await validateXML({
      xml: { fileName: "s2220.xml", contents: xml },
      schema: [entry],
      preload: dependencies,
    });
  } catch {
    // XML malformado (o xmllint sai com outro código) ou falha do validador: nunca "válido".
    return [
      { code: "xsd.error", message: "O XML não pôde ser validado no XSD do S-2220." },
    ];
  }
  if (result.valid) return [];
  const errors = result.errors.filter((e) => !isMissingSignatureError(e.message));
  // Inválido sem mensagem reconhecível: nunca dá o XML por válido.
  if (errors.length === 0 && result.errors.length === 0)
    return [{ code: "xsd.unknown", message: result.rawOutput || "XML inválido no XSD." }];
  return errors.map((e, i) => ({
    code: `xsd.${i + 1}`,
    // Sem o prefixo do libxml e sem o namespace do evento em cada elemento (legível na tela).
    message: e.message
      .replace(/^Schemas validity error : /, "")
      .replaceAll(`{${S2220_NAMESPACE}}`, ""),
  }));
}
