import Link from "next/link";
import { redirect } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getProfile } from "@/shared/server/actions/platform/profile";

import { ListErrorState } from "../_ui/list-error-state";
import { PageHeader } from "../_ui/list";
import { AvatarField } from "./_components/avatar-field";
import { ProfileForm } from "./_components/profile-form";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ tab?: string }>;

function DisplayField({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-text-subtle text-xs font-medium tracking-wide uppercase">
        {label}
      </span>
      <span className="text-text text-sm font-semibold">{value || "—"}</span>
    </div>
  );
}

export default async function PerfilPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  // A Equipe tem uma tela só, `/team` (F8 · P8, G-29). A antiga aba "Equipe e Acessos"
  // repetia a lista com texto fixo ("Acesso ao Sistema", "Ativo"); links salvos caem lá.
  if (sp.tab === "team") redirect("/team");
  const activeTab = sp.tab === "security" ? "security" : "profile";

  const result = await getProfile();

  if (!result.ok) {
    return (
      <div className="flex flex-col gap-6 px-6 py-8">
        <PageHeader title="Meu perfil" />
        {/* G-33: falha de leitura com "Tentar novamente", não um estado vazio. */}
        <ListErrorState
          title="Não foi possível carregar o perfil"
          description="A leitura falhou. Seus dados continuam guardados; tente novamente em instantes."
          code={result.error.code}
          retryHref={activeTab === "security" ? "/profile?tab=security" : "/profile"}
        />
      </div>
    );
  }

  const profile = result.data;
  const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(" ");

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      {/* Top Header com Breadcrumb */}
      <div className="glass-panel flex flex-col gap-3 rounded-2xl border border-white/60 p-5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#5b63f5]/15 text-[#5b63f5]">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-[#1b1f2e]">
              Meu Perfil
            </h1>
            <nav className="flex items-center gap-1.5 text-xs text-[#8c91a8]">
              <Link href="/welcome" className="hover:text-[#5b63f5]">
                Usuário
              </Link>
              <span>›</span>
              <span className="font-semibold text-[#52576e]">Perfil</span>
            </nav>
          </div>
        </div>

        {/* Tab Bar de Navegação (Perfil / Segurança) */}
        <div className="mt-2 flex items-center gap-2 border-t border-black/5 pt-3">
          <Link
            href="/profile?tab=profile"
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all ${
              activeTab === "profile"
                ? "bg-[#5b63f5] text-white shadow-md shadow-[#5b63f5]/30"
                : "bg-white/50 text-[#52576e] hover:bg-white/80"
            }`}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
            <span>Perfil</span>
          </Link>

          <Link
            href="/profile?tab=security"
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all ${
              activeTab === "security"
                ? "bg-[#5b63f5] text-white shadow-md shadow-[#5b63f5]/30"
                : "bg-white/50 text-[#52576e] hover:bg-white/80"
            }`}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
            <span>Segurança</span>
          </Link>
        </div>
      </div>

      {/* Conteúdo da Aba 1: PERFIL */}
      {activeTab === "profile" ? (
        <div className="flex flex-col gap-6">
          <section className="glass-panel flex flex-col gap-4 rounded-2xl border border-white/60 p-6 shadow-md">
            <h2 className="text-xs font-extrabold tracking-wider text-[#8c91a8] uppercase">
              Dados de Acesso (Gerenciados pela Plataforma)
            </h2>
            <AvatarField />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <DisplayField label="Nome Completo" value={fullName || null} />
              <DisplayField label="E-mail de Login" value={profile.email} />
            </div>
          </section>

          <section className="glass-panel flex flex-col gap-4 rounded-2xl border border-white/60 p-6 shadow-md">
            <h2 className="text-xs font-extrabold tracking-wider text-[#8c91a8] uppercase">
              Dados do Perfil Profissional
            </h2>
            <ProfileForm
              initial={{
                phone: profile.phone,
                cpf: profile.cpf,
                jobTitle: profile.jobTitle,
              }}
            />
          </section>
        </div>
      ) : null}

      {/* Conteúdo da Aba 2: SEGURANÇA */}
      {activeTab === "security" ? (
        <div className="flex flex-col gap-6">
          <section className="glass-panel flex flex-col gap-5 rounded-2xl border border-white/60 p-6 shadow-md">
            <div>
              <h2 className="text-base font-extrabold text-[#1b1f2e]">
                Segurança da Conta
              </h2>
              <p className="text-xs font-medium text-[#7a7f97]">
                Gerencie suas credenciais de acesso, alteração de senha e fatores de
                autenticação.
              </p>
            </div>

            <div className="flex flex-col gap-4 border-t border-black/5 pt-4">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h4 className="text-sm font-bold text-[#1b1f2e]">Senha de Acesso</h4>
                  <p className="text-xs font-medium text-[#8c91a8]">
                    Altere sua senha de login periodicamente para garantir a segurança da
                    conta.
                  </p>
                </div>
                <Link
                  href="https://accounts.clerk.dev"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-xl bg-[#5b63f5] px-4 py-2 text-xs font-bold text-white shadow-md shadow-[#5b63f5]/25 transition-transform hover:scale-[1.02]"
                >
                  Alterar Senha →
                </Link>
              </div>

              <div className="flex flex-col gap-1 border-t border-black/5 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h4 className="text-sm font-bold text-[#1b1f2e]">
                    Autenticação em Duas Etapas (2FA)
                  </h4>
                  <p className="text-xs font-medium text-[#8c91a8]">
                    Adicione uma camada extra de proteção via aplicativo autenticador ou
                    SMS.
                  </p>
                </div>
                <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-700">
                  Proteção Ativa
                </span>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
