import { withReturnTo } from "./return-to";
import { safeReturnTo } from "./safe-return-to";

/**
 * Destino depois de salvar (F8 · P3, L3). Regras:
 *
 * - **Edição** volta para onde já voltava (ou para o detalhe, quando ele existe); nunca
 *   segue o fluxo de criação.
 * - **Criação** continua o trabalho: a empresa abre o hub dela (na Trilha, os Serviços), o GES abre as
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

/**
 * Empresa editada: volta para quem pediu (`returnTo` seguro — ex.: a pendência de CNPJ do PGR
 * volta à Identificação dele, revisão P2-3); senão, a lista.
 *
 * Empresa nova (G-08/U-05):
 * - na Trilha (`?onboarding=1`): a próxima etapa é habilitar um serviço, então abre os Serviços
 *   dela mantendo a Trilha (o owner habilita; o colaborador vê "Solicite ao administrador");
 * - fora da Trilha: abre o hub da empresa (F8 · P5), a porta de entrada dela.
 */
export function companyAfterSave({
  mode,
  id,
  onboarding = false,
  returnTo,
}: Created & { returnTo?: unknown }): string {
  if (mode === "update") return safeReturnTo(returnTo) ?? "/companies";
  return onboarding
    ? withOnboarding(`/companies/${id}/services`, true)
    : `/companies/${id}`;
}

/**
 * O `returnTo` do GES leva a empresa escolhida lá (`?companyId=`). Se a unidade foi salva
 * noutra empresa, a volta usa a empresa salva — senão o GES abriria na empresa antiga,
 * que continua sem unidade.
 */
function withSavedCompany(path: string, companyId: string): string {
  const url = new URL(path, "http://after-save.invalid");
  const requested = url.searchParams.get("companyId");
  if (requested === null || requested === companyId) return path;
  url.searchParams.set("companyId", companyId);
  return `${url.pathname}${url.search}${url.hash}`;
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
  if (back) return withSavedCompany(back, companyId);
  if (mode === "create" && onboarding) {
    return withOnboarding(`/ges/new?companyId=${encodeURIComponent(companyId)}`, true);
  }
  return "/work-units";
}

/** GES novo → a gestão de funções dele (G-10); edição continua indo para a lista. */
export function gesAfterSave({
  mode,
  id,
  onboarding = false,
  returnTo,
}: Created & { returnTo?: unknown }): string {
  if (mode === "update") return safeReturnTo(returnTo) ?? "/ges";
  return `${withOnboarding(`/ges/${id}/edit`, onboarding)}#funcoes`;
}

export function gesCreatedForPgrDestination({
  id,
  pgrId,
}: {
  id: string;
  pgrId: string;
}): string {
  return withReturnTo(`/ges/${id}/edit`, `/pgr/${pgrId}?tab=ges`);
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
export function riskAfterSave({
  mode,
  id,
  onboarding = false,
  returnTo,
}: Created & { returnTo?: unknown }): string {
  if (mode === "update") return safeReturnTo(returnTo) ?? `/risks/${id}`;
  return onboarding ? TRAIL_HOME : `/risks/${id}`;
}

/** OS → detalhe, onde fica a assinatura (G-22); na Trilha, o próximo passo. */
export function serviceOrderAfterSave({ mode, id, onboarding = false }: Created): string {
  return mode === "create" && onboarding ? TRAIL_HOME : `/service-orders/${id}`;
}

export function assessmentAfterSave({
  riskId,
  returnTo,
}: {
  riskId: string;
  returnTo?: unknown;
}): string {
  return safeReturnTo(returnTo) ?? `/risks/${riskId}/assessments`;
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
