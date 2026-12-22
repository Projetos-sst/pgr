import { ESOCIAL_TABLE24, type Table24Entry } from "./esocial-table24-data";

const GROUP_PREFIX: Partial<Record<string, string>> = {
  chemical: "01.",
  physical: "02.",
  biological: "03.",
};

const ANY_GROUP_PREFIXES = ["04.", "05.", "09."];

export function table24Entry(code: string): Table24Entry | null {
  return ESOCIAL_TABLE24.find((entry) => entry.code === code) ?? null;
}

export function hasTable24Agents(agentType: string): boolean {
  return GROUP_PREFIX[agentType] !== undefined;
}

export function table24EntriesFor(agentType: string): readonly Table24Entry[] {
  const prefixes = [GROUP_PREFIX[agentType] ?? "", ...ANY_GROUP_PREFIXES].filter(Boolean);
  return ESOCIAL_TABLE24.filter((entry) =>
    prefixes.some((prefix) => entry.code.startsWith(prefix)),
  );
}

export function isTable24Code(code: string): boolean {
  return table24Entry(code) !== null;
}

export const TABLE24_CODE_OUT_OF_GROUP_MESSAGE =
  "Código fora da Tabela 24 do eSocial para este grupo.";

function cleanCode(code: string | null | undefined): string | null {
  const trimmed = code?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

export function table24CodeError(
  agentType: string,
  code: string | null | undefined,
  previous?: string | null,
): string | null {
  const current = cleanCode(code);
  if (current === null || current === cleanCode(previous)) return null;
  const allowed = table24EntriesFor(agentType).some((entry) => entry.code === current);
  return allowed ? null : TABLE24_CODE_OUT_OF_GROUP_MESSAGE;
}

export function table24Label(code: string): string {
  const entry = table24Entry(code);
  return entry === null ? code : `${entry.code} — ${entry.name}`;
}

export const TABLE24_SEARCH_LIMIT = 20;

export type Table24Option = { value: string; label: string };

function legacyOption(code: string): Table24Option {
  return {
    value: code,
    label: `Código salvo: ${code} (fora da Tabela 24 para este grupo)`,
  };
}

function searchKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function searchTable24(
  agentType: string,
  query: { q: string; id?: string },
  savedCode = "",
): { items: Table24Option[]; hasMore: boolean } {
  const group = table24EntriesFor(agentType).map((entry) => ({
    value: entry.code,
    label: table24Label(entry.code),
  }));
  const options =
    savedCode === "" || group.some((option) => option.value === savedCode)
      ? group
      : [legacyOption(savedCode), ...group];
  if (query.id !== undefined) {
    return {
      items: options.filter((option) => option.value === query.id),
      hasMore: false,
    };
  }
  const wanted = searchKey(query.q.trim());
  const found = options.filter((option) => searchKey(option.label).includes(wanted));
  return {
    items: found.slice(0, TABLE24_SEARCH_LIMIT),
    hasMore: found.length > TABLE24_SEARCH_LIMIT,
  };
}
