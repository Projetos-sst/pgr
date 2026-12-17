import { toDomainRole, type DomainRole } from "@/shared/tenant/roles";

import {
  ACCESS_AREA_LABELS,
  ACCESS_AREAS,
  allowedAreas,
  isScopeRestricted,
  type AccessArea,
} from "./access-scopes";

/**
 * Capacidades efetivas da sessão (§10): decidem só se um botão de escrita APARECE. A
 * autoridade continua no servidor (`requireOfficeStaff` + RLS de tenant e de escopo); isto
 * evita oferecer um CTA que acabaria em 403 ou numa escrita que a RLS de escopo barraria.
 *
 * - `createRecord`: cadastro do escritório sem área (Categorias, Funções, Unidades…). Basta
 *   ser do escritório: a RLS de escopo já limita a escrita às empresas do escopo.
 * - `createCompany`: empresa nova. O colaborador com escopo restrito não cria (a policy
 *   `companies_actor_scope` barra o INSERT fora do escopo dele).
 * - `createInArea`: escrita numa área (`safety`/`health`). Basta uma das áreas listadas.
 */
export type CapabilityAction =
  | { kind: "createRecord" }
  | { kind: "createCompany" }
  | { kind: "createInArea"; areas: readonly AccessArea[] };

export const CREATE_RECORD: CapabilityAction = { kind: "createRecord" };
export const CREATE_COMPANY: CapabilityAction = { kind: "createCompany" };

export function createInArea(
  area: AccessArea,
  ...more: readonly AccessArea[]
): CapabilityAction {
  return { kind: "createInArea", areas: [area, ...more] };
}

/**
 * Resultado da leitura do escopo do colaborador: `skipped` quando nenhuma capacidade pedida
 * dependia dele (ou o papel não precisa), `failed` quando a leitura falhou.
 */
export type ScopeRead =
  | { status: "skipped" }
  | { status: "failed" }
  | { status: "ok"; scopes: readonly { area: AccessArea }[] };

export const SCOPE_SKIPPED: ScopeRead = { status: "skipped" };

export type EffectiveCapabilities = {
  role: DomainRole;
  /** `true` quando o escopo limita a conta OU não foi confirmado (falha/não lido). */
  restricted: boolean;
  /** Áreas em que a escrita está confirmada (vazio sem confirmação). */
  areas: readonly AccessArea[];
  can(action: CapabilityAction): boolean;
};

/**
 * Só o colaborador depende do escopo, e só para empresa e área: o owner nunca é restrito
 * e o `client` nunca escreve — nenhum dos dois consulta nada.
 */
export function requiresScopeRead(role: string, action: CapabilityAction): boolean {
  return toDomainRole(role) === "collaborator" && action.kind !== "createRecord";
}

const NONE: EffectiveCapabilities["can"] = () => false;

/**
 * Função pura (sem I/O). Escopo não lido ou com falha deixa BLOQUEADO tudo o que dependia
 * dele: na dúvida, o CTA não aparece (nunca libera por padrão).
 */
export function deriveCapabilities(role: string, read: ScopeRead): EffectiveCapabilities {
  const domainRole = toDomainRole(role);
  if (domainRole === "client") {
    return { role: domainRole, restricted: true, areas: [], can: NONE };
  }
  if (domainRole === "owner") {
    return {
      role: domainRole,
      restricted: false,
      areas: [...ACCESS_AREAS],
      can: () => true,
    };
  }
  const confirmed = read.status === "ok";
  const restricted = !confirmed || isScopeRestricted(domainRole, read.scopes.length);
  const areas = confirmed ? allowedAreas(domainRole, read.scopes) : [];
  return {
    role: domainRole,
    restricted,
    areas,
    can(action) {
      switch (action.kind) {
        case "createRecord":
          return true;
        case "createCompany":
          return !restricted;
        case "createInArea":
          return action.areas.some((area) => areas.includes(area));
      }
    },
  };
}

/**
 * Complemento do estado vazio quando o CTA some: o texto não pode sugerir que a pessoa
 * consegue cadastrar ali.
 */
export function noWriteAccessHint(action: CapabilityAction): string {
  switch (action.kind) {
    case "createCompany":
      return "O cadastro de empresas é feito por quem tem acesso a todo o escritório.";
    case "createRecord":
      return "O cadastro é feito pela equipe do escritório.";
    case "createInArea": {
      const labels = action.areas.map((area) => ACCESS_AREA_LABELS[area]);
      return `O cadastro é feito por quem tem acesso à ${labels.join(" ou à ")}.`;
    }
  }
}
