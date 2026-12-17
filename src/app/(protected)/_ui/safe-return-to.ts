/**
 * Retorno seguro (F8 · §6): `returnTo` vem da URL, então só vale como caminho interno,
 * relativo à origem do app, dentro de uma área conhecida. Qualquer outra coisa (URL
 * absoluta, `//host`, barra invertida, esquema como `javascript:`, codificação que esconde
 * um desses, segmento `..`) devolve `null` — e quem chama usa o destino padrão dele.
 * Nunca vira open redirect.
 */

/** Áreas do app que aceitam ser destino de `returnTo` (por segmento, não por prefixo de texto). */
export const RETURN_TO_PREFIXES = [
  "/companies",
  "/work-units",
  "/ges",
  "/job-roles",
  "/employees",
  "/risks",
  "/pgr",
  "/service-orders",
  "/getting-started",
] as const;

const MAX_LENGTH = 2048;
const MAX_DECODE_ROUNDS = 3;
const BASE = "http://return-to.invalid";

/** Controle ASCII, espaço ou barra invertida: nada disso aparece num caminho legítimo do app. */
function hasForbiddenChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || value[i] === "\\") return true;
  }
  return false;
}

/** Cada camada de codificação é desfeita e conferida; codificação inválida recusa. */
function decodedLayers(value: string): string[] | null {
  const layers = [value];
  let current = value;
  for (let round = 0; round < MAX_DECODE_ROUNDS; round += 1) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (next === current) return layers;
    layers.push(next);
    current = next;
  }
  // Ainda muda depois de várias rodadas: codificação em camadas não é de um link do app.
  return null;
}

function pathOf(value: string): string {
  const end = value.search(/[?#]/);
  return end === -1 ? value : value.slice(0, end);
}

function isSafeLayer(layer: string): boolean {
  if (!layer.startsWith("/") || layer.startsWith("//")) return false;
  if (hasForbiddenChar(layer)) return false;
  const segments = pathOf(layer).split("/");
  return !segments.some((s) => s === "." || s === "..");
}

function inAllowedArea(path: string): boolean {
  return RETURN_TO_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export function safeReturnTo(value: unknown): string | null {
  if (typeof value !== "string" || value === "" || value.length > MAX_LENGTH) {
    return null;
  }
  const layers = decodedLayers(value);
  if (!layers || !layers.every(isSafeLayer)) return null;

  // O navegador é o juiz final: resolvido contra uma origem fictícia, tem de continuar nela
  // e no mesmo caminho (nada de normalização que mude o destino).
  let resolved: URL;
  try {
    resolved = new URL(value, BASE);
  } catch {
    return null;
  }
  if (resolved.origin !== BASE) return null;
  if (resolved.pathname !== pathOf(value)) return null;

  return inAllowedArea(pathOf(layers[layers.length - 1]!)) ? value : null;
}
