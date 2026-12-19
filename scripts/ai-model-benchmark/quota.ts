import { asFiniteNumber, isRecord } from "./util";

export const CEILING_FRACTION = 0.3;
export const DEFAULT_DAILY_CEILING = 15;
export const MIN_INTERVAL_MS = 4000;

export type KeyQuota = {
  used?: number;
  limit?: number;
  remaining?: number;
};

export type HttpVerdict =
  | { kind: "ok" }
  | { kind: "stop"; message: string }
  | { kind: "provider-failure" };

export function parseKeyQuota(payload: unknown): KeyQuota {
  if (!isRecord(payload) || !isRecord(payload.data)) return {};
  const daily = payload.data.free_model_daily_requests;
  if (!isRecord(daily)) return {};
  const quota: KeyQuota = {};
  const used = asFiniteNumber(daily.used);
  const limit = asFiniteNumber(daily.limit);
  const remaining = asFiniteNumber(daily.remaining);
  if (used !== undefined) quota.used = used;
  if (limit !== undefined) quota.limit = limit;
  if (remaining !== undefined) quota.remaining = remaining;
  return quota;
}

export function dailyCeiling(limit: number | undefined): number {
  if (limit === undefined || limit < 0) return DEFAULT_DAILY_CEILING;
  return Math.floor(limit * CEILING_FRACTION);
}

export function availableCalls(quota: KeyQuota, usedByBenchmarkToday: number): number {
  const byCeiling = dailyCeiling(quota.limit) - usedByBenchmarkToday;
  const bounded =
    quota.remaining === undefined ? byCeiling : Math.min(byCeiling, quota.remaining);
  return Math.max(0, bounded);
}

export function allowedTotalForDay(input: {
  day: string;
  startDay: string;
  quota: KeyQuota;
  usedAtStart: number;
}): number {
  if (input.day !== input.startDay) return dailyCeiling(input.quota.limit);
  return input.usedAtStart + availableCalls(input.quota, input.usedAtStart);
}

const ACCOUNT_LIMIT_PATTERN = /free-models-per-(day|min)/;

export function classifyHttp(status: number, body: string): HttpVerdict {
  if (status >= 200 && status < 300) return { kind: "ok" };
  if (status === 401 || status === 402 || status === 403) {
    return {
      kind: "stop",
      message: `A OpenRouter recusou a requisição (HTTP ${status}). Verifique a chave e os créditos da conta.`,
    };
  }
  if (status === 429 && ACCOUNT_LIMIT_PATTERN.test(body)) {
    return {
      kind: "stop",
      message: "A conta atingiu o limite de modelos gratuitos da OpenRouter (HTTP 429).",
    };
  }
  return { kind: "provider-failure" };
}

export function isFreeModelId(modelId: string): boolean {
  return /^[^\s/~]+\/[^\s/]+:free$/.test(modelId);
}

export function isZeroPricing(pricing: unknown): boolean {
  if (!isRecord(pricing)) return false;
  const values = Object.values(pricing);
  if (values.length === 0) return false;
  return values.every((value) => {
    if (typeof value === "number") return value === 0;
    if (typeof value === "string" && value.trim() !== "") return Number(value) === 0;
    return false;
  });
}

export function endpointProviders(payload: unknown): string[] {
  if (!isRecord(payload) || !isRecord(payload.data)) return [];
  const endpoints = payload.data.endpoints;
  if (!Array.isArray(endpoints)) return [];
  const names: string[] = [];
  for (const endpoint of endpoints) {
    if (!isRecord(endpoint)) continue;
    const name = endpoint.provider_name ?? endpoint.tag;
    if (typeof name === "string" && name.trim() !== "") names.push(name.trim());
  }
  return names;
}

export function endpointsAreFree(payload: unknown): boolean {
  if (!isRecord(payload) || !isRecord(payload.data)) return false;
  const endpoints = payload.data.endpoints;
  if (!Array.isArray(endpoints)) return false;
  return endpoints.every(
    (endpoint) => isRecord(endpoint) && isZeroPricing(endpoint.pricing),
  );
}

export function waitBeforeNext(
  lastSentAt: number | null,
  now: number,
  minIntervalMs: number = MIN_INTERVAL_MS,
): number {
  if (lastSentAt === null) return 0;
  return Math.max(0, minIntervalMs - (now - lastSentAt));
}
