import Link from "next/link";
import { redirect } from "next/navigation";
import { headers } from "next/headers";

import { NoTenantContextError, UnauthorizedError } from "@/shared/auth/errors";
import { requireTenantContext } from "@/shared/auth/require-tenant-context";
import { loadOwnAccessAreas } from "@/shared/server/platform/capabilities";
import { loadOfficeTrailBadge } from "@/shared/server/platform/onboarding-progress";

import { TenantSwitcher } from "../_components/tenant-switcher";
import { UserProfilePill } from "./_components/user-profile-pill";
import { NavMenu } from "./_components/nav-menu";
import { NotificationsBell } from "./_ui/notifications-bell";
import { AppFooter } from "./_ui/app-footer";
import { HeaderActions } from "./_components/header-actions";
import { isOfficeRole } from "./_components/nav-config";

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let session: Awaited<ReturnType<typeof requireTenantContext>>;
  try {
    session = await requireTenantContext();
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      const h = await headers();
      const pathname = h.get("x-pathname") ?? "/dashboard";
      redirect(`/sign-in?redirect_url=${encodeURIComponent(pathname)}`);
    }
    if (err instanceof NoTenantContextError) {
      // NÃO é `/sign-in`: quem chega aqui JÁ está autenticado, e o Clerk devolve
      // sessão ativa para a área autenticada — que é este mesmo layout. O destino
      // antigo fechava um laço de redirecionamento em cima de um estado que tem
      // tratamento próprio (FR-024 exige o bloqueio, não um destino específico).
      redirect("/no-organization");
    }
    throw err;
  }

  // Badge da Trilha de Sucesso (recorte Escritório, D-11): some sozinho quando o
  // escritório tem o primeiro documento disponível — PGR publicado ou PCMSO assinado
  // vigente (sem flag persistida; `client` recebe `ok:false`, sem badge). Roda em toda
  // navegação: lê só isso (uma consulta), nunca o progresso inteiro da Trilha.
  const badge = await loadOfficeTrailBadge();
  const showOnboardingBadge = badge.ok && badge.data.show;
  // Mesma leitura de escopo das capacidades da página (`React.cache` por request): o
  // colaborador lê o escopo uma vez; o owner, nenhuma.
  const areas = await loadOwnAccessAreas(session);
  const { role } = session;
  // Header por papel (F8 · P8, G-03): Trilha, Pendências e o sino são do escritório; o
  // `client` levaria 403 em todos. O papel vem da sessão, nunca de input.
  const isOffice = isOfficeRole(role);

  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-40 flex h-[72px] w-full max-w-full items-center justify-between gap-1.5 border-b border-white/55 bg-white/42 px-2.5 saturate-[180%] backdrop-blur-[34px] sm:gap-4 sm:px-6 xl:gap-6 xl:px-8">
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-4 xl:gap-6">
          <Link
            href="/welcome"
            className="group flex shrink-0 items-center gap-2.5 transition-transform duration-200 active:scale-95"
          >
            <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[11px] bg-[#5b63f5] text-sm font-extrabold text-white shadow-[0_4px_14px_rgba(91,99,245,0.4)] transition-all duration-300 group-hover:scale-105 group-hover:shadow-[0_6px_20px_rgba(91,99,245,0.6)]">
              P
            </span>
            <span className="hidden text-base font-extrabold tracking-tight text-[#1b1f2e] transition-colors duration-200 group-hover:text-[#5b63f5] sm:inline">
              PGR-e
            </span>
          </Link>
          <NavMenu role={role} showOnboardingBadge={showOnboardingBadge} areas={areas} />
        </div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          <div className="flex items-center gap-1">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="hidden text-[#5b63f5] sm:block"
            >
              <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
              <line x1="9" y1="6" x2="9" y2="6.01" />
              <line x1="15" y1="6" x2="15" y2="6.01" />
              <line x1="9" y1="10" x2="9" y2="10.01" />
              <line x1="15" y1="10" x2="15" y2="10.01" />
              <line x1="9" y1="14" x2="9" y2="14.01" />
              <line x1="15" y1="14" x2="15" y2="14.01" />
              <line x1="9" y1="18" x2="15" y2="18" />
            </svg>
            <TenantSwitcher />
          </div>
          {isOffice ? (
            <>
              <div className="hidden items-center md:flex">
                <HeaderActions showOnboardingBadge={showOnboardingBadge} />
              </div>
              <NotificationsBell />
            </>
          ) : null}
          <UserProfilePill role={role} />
        </div>
      </header>
      <main className="flex flex-1 flex-col">
        <div className="mx-auto w-full max-w-[1320px] flex-1">{children}</div>
      </main>
      {/*
        Rodapé do shell: aparece em 39 dos 40 mockups do redesign (`*.dc.html`),
        logo é global e não da `/welcome`. O link "Política de Privacidade" do
        mockup fica de fora enquanto a rota não existir — link morto seria pior
        que a ausência.
      */}
      <AppFooter />
    </div>
  );
}
