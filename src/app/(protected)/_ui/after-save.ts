import { safeReturnTo } from "./safe-return-to";

/**
 * Destino depois de salvar (F8 · P3, L3). Regras:
 *
 * - **Edição** volta para onde já voltava (ou para o detalhe, quando ele existe); nunca
 *   segue o fluxo de criação.
 * - **Criação** continua o trabalho: a empresa abre os Serviços dela, o GES abre as
 *   funções, o funcionário, o risco e a OS abrem o detalhe.
 * - **Trilha de Sucesso** (`?onboarding=1`): quando a próxima etapa é do próprio registro
 *   salvo (serviço da empresa, GES da unidade, funções do GES), o destino é essa etapa e o
 *   `onboarding=1` continua na URL; senão, volta para `/getting-started`, que deriva o
 *   próximo passo real por papel e área (o formulário não sabe disso).
 * - **`returnTo`** (vindo da URL) só vale depois de `safeReturnTo`.
 */
export type SaveMode = "create" | "update";

export const TRAIL_HOME = "/getting-started";

/** Acrescenta `onboarding=1` antes do `#`, preservando a query existente. */
export function withOnboarding(path: string, onboarding: boolean): string {
  if (!onboarding) return path;
  const hashAt = path.indexOf("#");
  const base = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  return `${base}${base.includes("?") ? "&" : "?"}onboarding=1${hash}`;
}

type Created = { mode: SaveMode; id: string; onboarding?: boolean };

/** Empresa nova → Serviços dela (o owner habilita; o colaborador vê "Solicite ao administrador"). */
export function companyAfterSave({ mode, id, onboarding = false }: Created): string {
  if (mode === "update") return "/companies";
  return withOnboarding(`/companies/${id}/services`, onboarding);
}

/** Unidade nova → de volta ao GES que pediu (`returnTo`) ou, na Trilha, ao Novo GES da empresa. */
export function workUnitAfterSave({
  mode,
  companyId,
  onboarding = false,
  returnTo,
}: {
  mode: SaveMode;
  companyId: string;
  onboarding?: boolean;
  returnTo?: unknown;
}): string {
  const back = safeReturnTo(returnTo);
  if (back) return back;
  if (mode === "create" && onboarding) {
    return withOnboarding(`/ges/new?companyId=${encodeURIComponent(companyId)}`, true);
  }
  return "/work-units";
}

/** GES novo → a gestão de funções dele (G-10); edição continua indo para a lista. */
export function gesAfterSave({ mode, id, onboarding = false }: Created): string {
  if (mode === "update") return "/ges";
  return `${withOnboarding(`/ges/${id}/edit`, onboarding)}#funcoes`;
}

/** Função → de volta às funções do GES que pediu (`returnTo`); senão, a lista. */
export function jobRoleAfterSave({ returnTo }: { returnTo?: unknown }): string {
  return safeReturnTo(returnTo) ?? "/job-roles";
}

/** Funcionário → ficha (G-13); na Trilha, o próximo passo. */
export function employeeAfterSave({ mode, id, onboarding = false }: Created): string {
  return mode === "create" && onboarding ? TRAIL_HOME : `/employees/${id}`;
}

/** Risco → detalhe, onde ficam avaliações e medidas (G-15); na Trilha, o próximo passo. */
export function riskAfterSave({ mode, id, onboarding = false }: Created): string {
  return mode === "create" && onboarding ? TRAIL_HOME : `/risks/${id}`;
}

/** OS → detalhe, onde fica a assinatura (G-22); na Trilha, o próximo passo. */
export function serviceOrderAfterSave({ mode, id, onboarding = false }: Created): string {
  return mode === "create" && onboarding ? TRAIL_HOME : `/service-orders/${id}`;
}

/** Medida → de volta a quem pediu (ex.: o PGR, G-17); senão, as medidas do risco. */
export function controlMeasureAfterSave({
  riskId,
  returnTo,
}: {
  riskId: string;
  returnTo?: unknown;
}): string {
  return safeReturnTo(returnTo) ?? `/risks/${riskId}/control-measures`;
}
