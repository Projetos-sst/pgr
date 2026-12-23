import {
  endpointProviders,
  endpointsAreFree,
  isFreeModelId,
  isZeroPricing,
  parseKeyQuota,
  type KeyQuota,
} from "./quota";
import { isRecord } from "./util";

export const OPENROUTER_API = "https://openrouter.ai/api/v1";

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export class OpenRouterAuthError extends Error {}

export class OpenRouterRequestError extends Error {}

export type ModelVetting = { ok: true; provider: string } | { ok: false; reason: string };

export async function fetchKeyQuota(apiKey: string, fetchFn: FetchFn): Promise<KeyQuota> {
  const response = await fetchFn(`${OPENROUTER_API}/key`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (response.status === 401) {
    throw new OpenRouterAuthError(
      "A OpenRouter recusou a chave (HTTP 401). Confira OPENROUTER_API_KEY no .env.local.",
    );
  }
  if (!response.ok) {
    throw new OpenRouterRequestError(
      `Falha ao consultar a cota da chave (HTTP ${response.status}).`,
    );
  }
  const payload: unknown = await response.json();
  return parseKeyQuota(payload);
}

export async function fetchCatalogPricing(
  fetchFn: FetchFn,
): Promise<Map<string, unknown>> {
  const response = await fetchFn(`${OPENROUTER_API}/models`);
  if (!response.ok) {
    throw new OpenRouterRequestError(
      `Falha ao consultar o catálogo de modelos (HTTP ${response.status}).`,
    );
  }
  const payload: unknown = await response.json();
  const pricing = new Map<string, unknown>();
  if (isRecord(payload) && Array.isArray(payload.data)) {
    for (const entry of payload.data) {
      if (isRecord(entry) && typeof entry.id === "string") {
        pricing.set(entry.id, entry.pricing);
      }
    }
  }
  return pricing;
}

export async function vetModel(
  modelId: string,
  catalog: ReadonlyMap<string, unknown>,
  fetchFn: FetchFn,
): Promise<ModelVetting> {
  if (!isFreeModelId(modelId)) {
    return { ok: false, reason: "o id não termina em :free" };
  }
  if (!catalog.has(modelId)) {
    return { ok: false, reason: "não consta no catálogo da OpenRouter" };
  }
  if (!isZeroPricing(catalog.get(modelId))) {
    return { ok: false, reason: "tem preço diferente de zero no catálogo" };
  }

  const response = await fetchFn(`${OPENROUTER_API}/models/${modelId}/endpoints`);
  if (!response.ok) {
    return {
      ok: false,
      reason: `não foi possível consultar os provedores (HTTP ${response.status})`,
    };
  }
  const payload: unknown = await response.json();
  const providers = endpointProviders(payload);
  if (providers.length === 0) return { ok: false, reason: "não há provedor disponível" };
  if (!endpointsAreFree(payload)) {
    return { ok: false, reason: "algum provedor cobra preço diferente de zero" };
  }
  return { ok: true, provider: [...new Set(providers)].join(", ") };
}
