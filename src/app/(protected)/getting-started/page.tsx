import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { loadOnboardingProgress } from "@/shared/server/platform/onboarding-progress";
import { getTenantSwitcher } from "@/shared/tenant/switcher";
import type {
  OnboardingProgress,
  OnboardingStepView,
} from "@/shared/domains/platform/onboarding";

import { ListErrorState } from "../_ui/list-error-state";

export const dynamic = "force-dynamic";

function stepTitles(keys: readonly string[], all: readonly OnboardingStepView[]): string {
  return keys.map((key) => all.find((s) => s.key === key)?.title ?? key).join(", ");
}

/**
 * Ação (ou motivo de não haver ação) de um passo pendente. Só `todo` tem link para o
 * formulário: quem não pode concluir o passo vê "Aguardando…", sem botão (princípio 5);
 * passo bloqueado mostra o pré-requisito; falha de leitura mostra "Tentar novamente".
 */
function StepAction({
  step,
  all,
}: {
  step: OnboardingStepView;
  all: readonly OnboardingStepView[];
}) {
  const pill =
    "self-start rounded-full border px-3.5 py-1 text-xs font-bold sm:self-auto sm:text-right";
  switch (step.status) {
    case "done":
      return (
        <span className={`${pill} border-[#5b63f5]/30 bg-[#5b63f5]/10 text-[#5b63f5]`}>
          ✓ Concluído
        </span>
      );
    case "todo":
      return step.cta ? (
        <Link
          href={step.cta.href}
          aria-label={`${step.cta.label}: ${step.title}`}
          className="self-start rounded-xl bg-[#5b63f5] px-4 py-2 text-xs font-bold text-white shadow-md shadow-[#5b63f5]/30 transition-all hover:scale-[1.02] hover:bg-[#4a52e3] sm:self-auto"
        >
          {step.cta.label} →
        </Link>
      ) : null;
    case "waiting":
      return (
        <span className={`${pill} border-amber-300 bg-amber-50 text-amber-800`}>
          {step.reason}
        </span>
      );
    case "blocked":
      return (
        <span className={`${pill} text-text-muted border-black/10 bg-black/5`}>
          {step.reason ?? `Depende de: ${stepTitles(step.blockedBy ?? [], all)}`}
        </span>
      );
    case "not_applicable":
      return (
        <span className={`${pill} text-text-muted border-black/10 bg-black/5`}>
          Não se aplica{step.reason ? ` — ${step.reason}` : ""}
        </span>
      );
    case "error":
      return (
        <span
          role="alert"
          className="flex flex-col items-start gap-1 text-xs sm:items-end"
        >
          <span className="font-semibold text-red-800">{step.reason}</span>
          <Link href="/getting-started" className="font-bold text-red-800 underline">
            Tentar novamente
          </Link>
        </span>
      );
    case "restricted":
      return null;
  }
}

/** `number` é a posição na Trilha visível: os opcionais continuam a contagem dos essenciais. */
function StepCard({
  step,
  number,
  all,
}: {
  step: OnboardingStepView;
  number: number;
  all: readonly OnboardingStepView[];
}) {
  return (
    <div
      data-testid={`trail-step-${step.key}`}
      data-status={step.status}
      className={`glass-panel flex flex-col gap-3 rounded-2xl border p-5 shadow-md transition-all sm:flex-row sm:items-center sm:justify-between ${
        step.done ? "border-[#5b63f5]/20 bg-[#5b63f5]/5" : "border-white/60"
      }`}
    >
      <div className="flex items-start gap-4">
        <span
          data-testid="trail-step-number"
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
            step.done
              ? "bg-[#5b63f5] text-white shadow-md shadow-[#5b63f5]/30"
              : "bg-[#5b63f5]/15 text-[#5b63f5]"
          }`}
        >
          {step.done ? "✓" : number}
        </span>
        <div>
          <h3 className="text-base font-bold text-[#1b1f2e]">{step.title}</h3>
          <p className="mt-0.5 text-xs font-medium text-[#7a7f97]">{step.description}</p>
          {!step.done ? (
            <ul className="mt-2.5 flex flex-col gap-1.5">
              {step.tips.map((tip) => (
                <li key={tip} className="flex items-start gap-2 text-xs text-[#52576e]">
                  <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-[#5b63f5]/60" />
                  {tip}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      <StepAction step={step} all={all} />
    </div>
  );
}

export default async function PrimeirosPassosPage() {
  await requireOfficeStaffPage();
  const switcher = await getTenantSwitcher();
  const activeOrg = switcher?.options.find((o) => o.isActive);
  const orgName = activeOrg?.name ?? "sua organização";
  const result = await loadOnboardingProgress();

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      {/* Top Header Banner com o Indigo principal (#5b63f5) */}
      <div className="flex items-center gap-3.5">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#5b63f5]/15 text-[#5b63f5] shadow-xs">
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
          </svg>
        </div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#1b1f2e]">
            Trilha de Sucesso — {orgName}
          </h1>
          <p className="text-xs font-medium text-[#7a7f97]">
            Acompanhe o progresso real de configuração e implantação dos módulos.
          </p>
        </div>
      </div>

      {result.ok ? (
        <TrailProgress progress={result.data} />
      ) : (
        <ListErrorState
          code={result.error.code}
          title="Não foi possível carregar a Trilha de Sucesso"
          description="Isso não significa que nenhum passo foi concluído. Tente novamente."
          retryHref="/getting-started"
        />
      )}
    </div>
  );
}

function TrailProgress({ progress }: { progress: OnboardingProgress }) {
  const all = [...progress.steps, ...progress.bonusSteps];
  // Passo fora da área de acesso do colaborador não aparece (§3.3, regra 6).
  const steps = progress.steps.filter((s) => s.status !== "restricted");
  const bonusSteps = progress.bonusSteps.filter((s) => s.status !== "restricted");
  const restricted = all.length - steps.length - bonusSteps.length;
  const bonusDone = bonusSteps.filter((s) => s.done).length;

  return (
    <>
      {progress.allDone ? (
        <div className="glass-panel flex items-center gap-4 rounded-2xl border border-[#10b981]/30 bg-[#10b981]/10 p-5 shadow-lg">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#10b981] text-lg font-bold text-white shadow-md shadow-[#10b981]/30">
            ✓
          </span>
          <div>
            <h2 className="text-base font-bold text-[#0e9f6e]">
              Tudo pronto! Os passos essenciais estão concluídos.
            </h2>
            <p className="mt-0.5 text-xs font-medium text-[#3d4258]">
              {restricted > 0
                ? "Os passos essenciais dentro do seu acesso estão concluídos."
                : "Sua organização já tem a cadeia completa do PGR cadastrada."}{" "}
              {bonusDone < bonusSteps.length
                ? "Os passos opcionais abaixo cobrem outros módulos de alto uso."
                : "Você também concluiu os passos opcionais — bom trabalho."}
            </p>
          </div>
        </div>
      ) : (
        <div className="glass-panel overflow-hidden rounded-2xl border border-white/60 p-5 shadow-lg">
          <div className="flex items-center justify-between text-xs font-bold text-[#52576e]">
            <span>
              {progress.completed} de {progress.total} passos concluídos
            </span>
            <span className="font-extrabold text-[#5b63f5]">{progress.percent}%</span>
          </div>
          <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-black/5">
            <div
              className="h-full rounded-full bg-[#5b63f5] shadow-sm shadow-[#5b63f5]/40 transition-all duration-500"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Passos essenciais — cadeia núcleo do PGR */}
      <div className="flex flex-col gap-3">
        <span className="text-text-muted text-[11px] font-extrabold tracking-wider uppercase">
          Essenciais
        </span>
        {steps.map((step, idx) => (
          <StepCard key={step.key} step={step} number={idx + 1} all={all} />
        ))}
      </div>

      {/* Passos opcionais — módulos de alto uso fora da cadeia núcleo */}
      {bonusSteps.length > 0 ? (
        <div className="flex flex-col gap-3">
          <span className="text-text-muted text-[11px] font-extrabold tracking-wider uppercase">
            Opcionais — {bonusDone} de {bonusSteps.length} concluídos
          </span>
          {bonusSteps.map((step, idx) => (
            <StepCard
              key={step.key}
              step={step}
              number={steps.length + idx + 1}
              all={all}
            />
          ))}
        </div>
      ) : null}

      {restricted > 0 ? (
        <p className="text-text-muted text-xs font-medium">
          {restricted === 1
            ? "1 passo da Trilha está fora do seu acesso."
            : `${restricted} passos da Trilha estão fora do seu acesso.`}{" "}
          Se precisar deles, fale com o administrador do escritório.
        </p>
      ) : null}
    </>
  );
}
