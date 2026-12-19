import { z } from "zod";

export function withReturnTo(path: string, returnTo: string | null): string {
  if (!returnTo) return path;
  const hashAt = path.indexOf("#");
  const base = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}returnTo=${encodeURIComponent(returnTo)}${hash}`;
}

function pgrReturnLabel(returnTo: string): string {
  const tab = returnTo.match(/[?&]tab=([^&#]+)/)?.[1];
  if (tab === "ges") return "Voltar ao PGR";
  if (tab === "documents") return "Voltar à Conferência";
  return "Voltar ao inventário";
}

export function returnLabel(returnTo: string | null, fallback: string): string {
  if (returnTo?.startsWith("/pgr/")) return pgrReturnLabel(returnTo);
  if (returnTo?.startsWith("/ges/")) return "Voltar ao GES";
  return fallback;
}

export function pgrIdFromReturnTo(returnTo: string | null): string | undefined {
  return z.guid().safeParse(returnTo?.match(/^\/pgr\/([^/?#]+)/)?.[1]).data;
}
