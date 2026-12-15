import { homeHrefFor, isOfficeRole } from "@/app/(protected)/_components/nav-config";

import { ErrorState } from "./error-state";

/**
 * Conteúdo do 403 por papel (F8 · P8, G-02). Antes, todo 403 mandava para `/dashboard`,
 * que também é proibido para o `client` — um beco. Agora:
 * - `client`: diz que a tela é do escritório, o que ele pode fazer, e leva a `/welcome`;
 * - equipe do escritório: diz que o papel não alcança a tela e leva ao painel;
 * - sem papel conhecido (sem sessão ou sem organização): leva a `/welcome`, que o layout
 *   protegido resolve (entrar ou escolher organização).
 * Presentational puro: o papel chega do `forbidden.tsx`, que o lê da sessão.
 */
export function ForbiddenView({ role }: { role: string | null }) {
  const home = homeHrefFor(role);

  if (role !== null && !isOfficeRole(role)) {
    return (
      <ErrorState
        code="403"
        eyebrow="Permissão"
        title="Esta tela é da equipe do escritório"
        description="Seu acesso é de cliente: aqui você indica quem autoriza os riscos da sua empresa e acompanha a sua identidade profissional. As demais telas são usadas pelo escritório de SST que atende você."
        actions={[
          { label: "Ir para o início", href: home },
          {
            label: "Autorizações de riscos",
            href: "/risk-authorizations",
            variant: "quiet",
          },
        ]}
      />
    );
  }

  return (
    <ErrorState
      code="403"
      eyebrow="Permissão"
      title="Você não tem permissão"
      description={
        role === null
          ? "Esta tela não está disponível para a sua sessão."
          : "Esta tela não está disponível para o seu papel nesta organização. Se precisar dela, peça acesso ao administrador do escritório."
      }
      actions={[
        { label: role === null ? "Ir para o início" : "Voltar ao painel", href: home },
      ]}
    />
  );
}
