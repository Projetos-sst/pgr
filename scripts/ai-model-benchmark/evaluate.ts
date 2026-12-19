import type { AgentKey, FailureKind, HttpRecord, Observation } from "./types";
import { isRecord } from "./util";

export type Evaluation = {
  sucesso: boolean;
  tipoFalha: FailureKind | null;
  statusHttp: number | null;
};

const LIST_KEY: Record<AgentKey, string | null> = {
  "risk-suggestion": "risks",
  "control-measure": "measures",
  "risk-assessment": null,
};

export function countRawItems(agent: AgentKey, raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const key = LIST_KEY[agent];
  if (key === null) return 1;
  if (Array.isArray(raw)) return raw.length;
  if (isRecord(raw)) {
    const list = raw[key];
    return Array.isArray(list) ? list.length : 0;
  }
  return 0;
}

export function countValidItems(parsed: unknown): number {
  if (parsed === null || parsed === undefined) return 0;
  if (Array.isArray(parsed)) return parsed.length;
  return 1;
}

function httpFailure(record: HttpRecord): FailureKind | null {
  if (record.status === null) return record.aborted ? "timeout" : "provedor";
  if (record.status === 429) return "limite";
  if (record.status < 200 || record.status >= 300) return "provedor";
  if (record.errorInBody) return "provedor";
  return null;
}

export function evaluate(observation: Observation): Evaluation {
  const last = observation.http[observation.http.length - 1];
  const statusHttp = last ? last.status : null;

  if (!observation.runFailed) {
    const empty = (observation.validItems ?? 0) === 0;
    return empty
      ? { sucesso: false, tipoFalha: "vazio", statusHttp }
      : { sucesso: true, tipoFalha: null, statusHttp };
  }

  for (const record of observation.http) {
    const kind = httpFailure(record);
    if (kind === "limite" || kind === "provedor") {
      return { sucesso: false, tipoFalha: kind, statusHttp };
    }
  }
  const timedOut =
    observation.http.some((record) => record.aborted) ||
    observation.durationMs >= observation.timeoutMs;
  if (timedOut) return { sucesso: false, tipoFalha: "timeout", statusHttp };
  if (observation.finishReason === "length") {
    return { sucesso: false, tipoFalha: "tokens", statusHttp };
  }
  if (observation.http.length === 0) {
    return { sucesso: false, tipoFalha: "provedor", statusHttp };
  }
  return { sucesso: false, tipoFalha: "formato", statusHttp };
}
