import type { Ledger } from "./ledger";
import { classifyHttp, isFreeModelId, MIN_INTERVAL_MS, waitBeforeNext } from "./quota";
import type { Completion, HttpRecord, StopReason } from "./types";
import { isRecord } from "./util";

export type GuardBlockReason = "teto" | "parada" | "modelo" | "rota";

export class GuardBlockedError extends Error {
  readonly reason: GuardBlockReason;

  constructor(reason: GuardBlockReason, message: string) {
    super(message);
    this.name = "GuardBlockedError";
    this.reason = reason;
  }
}

export type GuardOptions = {
  baseFetch: typeof fetch;
  ledger: Ledger;
  allowedTotal: (day: string) => number;
  today: () => string;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  minIntervalMs?: number;
};

export type CaseHttp = {
  http: HttpRecord[];
  stop: StopReason | null;
  ceilingBlocked: boolean;
  modelMismatch: boolean;
  completion: Completion | null;
};

export type FetchGuard = {
  install(): void;
  uninstall(): void;
  waitTurn(): Promise<void>;
  beginCase(expectedModel: string): void;
  endCase(): CaseHttp;
};

function requestUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function requestMethod(input: string | URL | Request, init?: RequestInit): string {
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  return method.toUpperCase();
}

export function isChatRequest(url: string, method: string): boolean {
  if (method !== "POST") return false;
  try {
    return new URL(url).pathname.endsWith("/chat/completions");
  } catch {
    return false;
  }
}

function isOpenRouterHost(url: string): boolean {
  return URL.canParse(url) && new URL(url).hostname.endsWith("openrouter.ai");
}

async function requestBodyText(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<string | null> {
  if (typeof init?.body === "string") return init.body;
  if (init?.body !== undefined && init.body !== null) return null;
  if (input instanceof Request) {
    try {
      return await input.clone().text();
    } catch {
      return null;
    }
  }
  return null;
}

function requestedModel(body: string | null): string | null {
  if (body === null) return null;
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) && typeof parsed.model === "string" ? parsed.model : null;
  } catch {
    return null;
  }
}

async function readResponseText(response: Response): Promise<string> {
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("event-stream")) return "";
  try {
    return await response.clone().text();
  } catch {
    return "";
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function readCompletion(text: string): Completion | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || !Array.isArray(parsed.choices)) return null;
    const choice: unknown = parsed.choices[0];
    const usage = isRecord(parsed.usage) ? parsed.usage : {};
    const details = isRecord(usage.completion_tokens_details)
      ? usage.completion_tokens_details
      : {};
    return {
      finishReason:
        isRecord(choice) && typeof choice.finish_reason === "string"
          ? choice.finish_reason
          : null,
      completionTokens: numberOrNull(usage.completion_tokens),
      reasoningTokens: numberOrNull(details.reasoning_tokens),
    };
  } catch {
    return null;
  }
}

function hasErrorField(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) && parsed.error !== undefined && parsed.error !== null;
  } catch {
    return false;
  }
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

export function createFetchGuard(options: GuardOptions): FetchGuard {
  const minInterval = options.minIntervalMs ?? MIN_INTERVAL_MS;
  let expectedModel: string | null = null;
  let records: HttpRecord[] = [];
  let stop: StopReason | null = null;
  let ceilingBlocked = false;
  let modelMismatch = false;
  let completion: Completion | null = null;
  let lastSentAt: number | null = null;
  let original: typeof fetch | null = null;

  const guarded: typeof fetch = async (input, init) => {
    const url = requestUrl(input);
    const method = requestMethod(input, init);
    if (!isChatRequest(url, method)) {
      if (method === "GET" || !isOpenRouterHost(url))
        return options.baseFetch(input, init);
      throw new GuardBlockedError(
        "rota",
        "Rota da OpenRouter não permitida no benchmark.",
      );
    }

    if (stop) throw new GuardBlockedError("parada", stop.message);
    if (ceilingBlocked) {
      throw new GuardBlockedError("teto", "Teto diário de requisições atingido.");
    }

    const model = requestedModel(await requestBodyText(input, init));
    if (model === null || !isFreeModelId(model) || model !== expectedModel) {
      modelMismatch = true;
      throw new GuardBlockedError(
        "modelo",
        "A requisição usa um modelo diferente do esperado para este caso.",
      );
    }

    await options.sleep(waitBeforeNext(lastSentAt, options.now(), minInterval));

    const day = options.today();
    if (options.ledger.count(day) >= options.allowedTotal(day)) {
      ceilingBlocked = true;
      throw new GuardBlockedError("teto", "Teto diário de requisições atingido.");
    }
    options.ledger.increment(day);
    lastSentAt = options.now();

    let response: Response;
    try {
      response = await options.baseFetch(input, init);
    } catch (error) {
      records.push({ status: null, errorInBody: false, aborted: isAbortError(error) });
      throw error;
    }

    const text = await readResponseText(response);
    completion = readCompletion(text) ?? completion;
    const verdict = classifyHttp(response.status, text);
    if (verdict.kind === "stop")
      stop = { status: response.status, message: verdict.message };
    records.push({
      status: response.status,
      errorInBody: verdict.kind === "ok" && hasErrorField(text),
      aborted: false,
    });
    return response;
  };

  return {
    install() {
      if (original !== null) return;
      original = globalThis.fetch;
      globalThis.fetch = guarded;
    },
    uninstall() {
      if (original === null) return;
      globalThis.fetch = original;
      original = null;
    },
    async waitTurn() {
      await options.sleep(waitBeforeNext(lastSentAt, options.now(), minInterval));
    },
    beginCase(model) {
      expectedModel = model;
      records = [];
      modelMismatch = false;
      completion = null;
    },
    endCase() {
      return { http: [...records], stop, ceilingBlocked, modelMismatch, completion };
    },
  };
}
