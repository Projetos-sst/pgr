import type { AccessArea } from "@/shared/domains/platform/access-scopes";

/**
 * Público de um item do menu (F8 · P8, G-01). `office` = equipe do escritório (`owner` e
 * `collaborator`, os papéis que `requireOfficeStaffPage` admite); `client` = cliente do
 * escritório. Sem `audiences`, o item é só do escritório. O menu é conforto, não segurança:
 * a barreira continua nos guards de página e de servidor. Um item só pode ser marcado para
 * o `client` se a página de destino o admitir (teste estático em `nav-client-guards.test.ts`).
 */
export type NavAudience = "office" | "client";

export type SubMenuItem = {
  href: string;
  label: string;
  iconName?: string;
};

export type MenuItem = {
  href?: string;
  label: string;
  iconName?: string;
  area?: AccessArea;
  audiences?: readonly NavAudience[];
  children?: SubMenuItem[];
};

export type NavEntry =
  | {
      kind: "link";
      href: string;
      label: string;
      iconName?: string;
      audiences?: readonly NavAudience[];
    }
  | {
      kind: "group";
      label: string;
      iconName?: string;
      area?: AccessArea;
      items: MenuItem[];
    };

const OFFICE_AND_CLIENT: readonly NavAudience[] = ["office", "client"];

export const NAV: NavEntry[] = [
  { kind: "link", href: "/dashboard", label: "Dashboard" },
  // Início do cliente (§8.2): `/welcome` é a única página "de casa" que ele abre.
  { kind: "link", href: "/welcome", label: "Boas-vindas", audiences: ["client"] },
  {
    kind: "group",
    label: "Módulos",
    iconName: "folder",
    items: [
      { href: "/pgr", label: "PGR", iconName: "alert-triangle", area: "safety" },
      { href: "/pgr-basic-offer", label: "Oferta de PGR básico", iconName: "file-text" },
      { href: "/esocial", label: "eSocial — eventos SST", iconName: "file-text" },
      { href: "/reports", label: "Relatórios em PDF", iconName: "file-check" },
      { href: "/schedule", label: "Agenda", iconName: "calendar" },
    ],
  },
  {
    kind: "group",
    label: "Cadastro",
    iconName: "user-plus",
    items: [
      { href: "/companies", label: "Empresas", iconName: "building" },
      { href: "/work-units", label: "Unidades de obra", iconName: "map-pin" },
      { href: "/job-roles", label: "Funções", iconName: "briefcase-user" },
      { href: "/ges", label: "GES", iconName: "layers" },
      { href: "/employees", label: "Funcionários", iconName: "users" },
      { href: "/categories", label: "Categorias", iconName: "tag" },
      { href: "/vehicles", label: "Veículos", iconName: "car" },
      {
        href: "/form-controls",
        label: "Controle de formulários",
        iconName: "file-check",
      },
    ],
  },
  {
    kind: "group",
    label: "Gestão de Segurança",
    iconName: "shield",
    area: "safety",
    items: [
      { href: "/risks", label: "Riscos", iconName: "alert-triangle" },
      {
        href: "/risk-methodology",
        label: "Metodologia de Avaliação de Riscos",
        iconName: "sliders",
      },
      { href: "/risk-audits", label: "Auditorias de Risco", iconName: "clipboard-check" },
      { href: "/incidents", label: "Incidentes", iconName: "alert-circle" },
      { href: "/action-plans", label: "Gestão de Planos de Ação", iconName: "calendar" },
      { href: "/service-orders", label: "Gestão de OS", iconName: "file-edit" },
      {
        href: "/work-permits",
        label: "Permissões de trabalho (PT)",
        iconName: "check-circle",
      },
      {
        label: "EPI",
        iconName: "hardhat",
        children: [
          { href: "/epi-catalog", label: "Catálogo de EPI", iconName: "hardhat" },
          { href: "/epi-stock", label: "Estoque de EPI", iconName: "briefcase" },
          { href: "/epi-deliveries", label: "Entregas de EPI", iconName: "users" },
          { href: "/epi-returns", label: "Devoluções de EPI", iconName: "rotate-ccw" },
        ],
      },
      {
        label: "Treinamentos",
        iconName: "book-open",
        children: [
          {
            href: "/training-catalog",
            label: "Catálogo de treinamentos",
            iconName: "book-open",
          },
          {
            href: "/training-compliance",
            label: "Conformidade por função",
            iconName: "check-square",
          },
          {
            href: "/training-expiry",
            label: "Vencimento de Treinamentos",
            iconName: "clock",
          },
        ],
      },
      {
        label: "Inspeções",
        iconName: "search",
        children: [
          {
            href: "/inspection-plans",
            label: "Planos de Inspeção",
            iconName: "clipboard-list",
          },
          {
            href: "/vehicular-inspections",
            label: "Inspeções Veiculares",
            iconName: "car",
          },
          {
            href: "/safety-inspections",
            label: "Inspeções de Segurança",
            iconName: "shield",
          },
          {
            href: "/equipment-inspections",
            label: "Inspeções de equipamentos",
            iconName: "wrench",
          },
        ],
      },
      {
        label: "Riscos psicossociais",
        iconName: "heart",
        children: [
          {
            href: "/psychosocial/campaigns",
            label: "Campanhas Psicossociais",
            iconName: "heart",
          },
          {
            href: "/psychosocial/risk-factors",
            label: "Fatores de risco psicossociais",
            iconName: "heart",
          },
        ],
      },
    ],
  },
  {
    kind: "group",
    label: "Medicina do Trabalho",
    iconName: "activity",
    area: "health",
    items: [
      { href: "/medicine", label: "Painel", iconName: "clipboard-list" },
      {
        href: "/risk-authorizations",
        label: "Autorizações de riscos",
        iconName: "shield",
        audiences: OFFICE_AND_CLIENT,
      },
      { href: "/medical-risks", label: "Riscos para PCMSO", iconName: "alert-triangle" },
      { href: "/health-exams", label: "Exames e ASO", iconName: "activity" },
      {
        href: "/health-exams/complementares",
        label: "Complementares sem exame clínico",
        iconName: "clipboard-list",
      },
      { href: "/medicos", label: "Médicos", iconName: "stethoscope" },
      { href: "/clinics", label: "Clínicas", iconName: "building" },
      {
        href: "/professional-identity",
        label: "Minha identidade profissional",
        iconName: "briefcase-user",
        audiences: OFFICE_AND_CLIENT,
      },
      {
        href: "/incidents",
        label: "Incidentes",
        iconName: "alert-circle",
      },
      {
        href: "/psychosocial/campaigns",
        label: "Campanhas Psicossociais",
        iconName: "heart",
      },
    ],
  },
  {
    kind: "group",
    label: "Qualidade",
    iconName: "quality",
    items: [
      {
        href: "/documents",
        label: "GED — Gestão Eletrônica de Documentos",
        iconName: "folder-archive",
      },
      {
        href: "/retention",
        label: "Guarda e descarte de documentos",
        iconName: "shield",
      },
    ],
  },
];

export function menuItemHrefs(item: MenuItem): string[] {
  const own = item.href ? [item.href] : [];
  const nested = item.children?.map((child) => child.href) ?? [];
  return [...own, ...nested];
}

export function groupHrefs(label: string): string[] {
  return NAV.flatMap((entry) =>
    entry.kind === "group" && entry.label === label
      ? entry.items.flatMap(menuItemHrefs)
      : [],
  );
}

export function allNavHrefs(nav: NavEntry[] = NAV): string[] {
  return nav.flatMap((entry) =>
    entry.kind === "link" ? [entry.href] : entry.items.flatMap(menuItemHrefs),
  );
}

/**
 * Papéis que a navegação trata como equipe do escritório. Espelha `OFFICE_STAFF_ROLES`
 * (`shared/auth/require-office-staff.ts`, server-only); a igualdade é fixada em teste.
 * Papel desconhecido cai no público `client` (menor privilégio), como em `toDomainRole`.
 */
const OFFICE_ROLES: ReadonlySet<string> = new Set(["owner", "collaborator"]);

export function isOfficeRole(role: string): boolean {
  return OFFICE_ROLES.has(role);
}

export function navAudienceFor(role: string): NavAudience {
  return isOfficeRole(role) ? "office" : "client";
}

/**
 * Destino "de casa" por papel (G-02): o 403 e os atalhos mandam o `client` para
 * `/welcome` — `/dashboard` também é proibido para ele.
 */
export function homeHrefFor(role: string | null): string {
  return role !== null && isOfficeRole(role) ? "/dashboard" : "/welcome";
}

function inAreas(areas: readonly AccessArea[], area?: AccessArea): boolean {
  return area === undefined || areas.includes(area);
}

function forAudience(
  audience: NavAudience,
  audiences: readonly NavAudience[] = ["office"],
): boolean {
  return audiences.includes(audience);
}

/**
 * Menu visível para o papel e as áreas da sessão (G-01). Os dois vêm do servidor
 * (`requireTenantContext` e `getOwnAccessAreasAction`), nunca de input. Grupo que fica
 * sem itens some.
 */
export function visibleNav(areas: readonly AccessArea[], role: string): NavEntry[] {
  const audience = navAudienceFor(role);
  return NAV.flatMap((entry): NavEntry[] => {
    if (entry.kind === "link") {
      return forAudience(audience, entry.audiences) ? [entry] : [];
    }
    if (!inAreas(areas, entry.area)) return [];
    const items = entry.items.filter(
      (item) => inAreas(areas, item.area) && forAudience(audience, item.audiences),
    );
    return items.length > 0 ? [{ ...entry, items }] : [];
  });
}
