import Link from "next/link";

import type { TrailStepStatus } from "@/shared/domains/platform/success-trail";

/** O que o cartão de uma etapa precisa — vale para o recorte Escritório e para os serviços. */
export type TrailStepCardData = {
  key: string;
  title: string;
  description: string;
  status: TrailStepStatus;
  cta: { href: string; label: string } | null;
  reason?: string;
  blockedBy?: string[];
  /** Passos concretos (só nos passos que os têm). */
  tips?: string[];
};

function stepTitles(keys: readonly string[], all: readonly TrailStepCardData[]): string {
  return keys.map((key) => all.find((s) => s.key === key)?.title ?? key).join(", ");
}

/**
 * Ação (ou motivo de não haver ação) de uma etapa. Só `todo` tem link: quem não pode concluir
 * vê "Aguardando…", sem botão (princípio 5); etapa bloqueada mostra o pré-requisito; falha de
 * leitura mostra "Tentar novamente" (nunca "pendente" nem "concluído").
 */
function StepAction({
  step,
  all,
  retryHref,
}: {
  step: TrailStepCardData;
  all: readonly TrailStepCardData[];
  retryHref: string;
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
          <Link href={retryHref} className="font-bold text-red-800 underline">
            Tentar novamente
          </Link>
        </span>
      );
    case "restricted":
      return null;
  }
}

/** `number` é a posição na trilha visível: os opcionais continuam a contagem dos essenciais. */
export function TrailStepCard({
  step,
  number,
  all,
  retryHref,
  children,
}: {
  step: TrailStepCardData;
  number: number;
  all: readonly TrailStepCardData[];
  retryHref: string;
  /** Detalhe extra da etapa (ex.: a conferência do PGR na assinatura). */
  children?: React.ReactNode;
}) {
  const done = step.status === "done";
  return (
    <div
      data-testid={`trail-step-${step.key}`}
      data-status={step.status}
      className={`glass-panel flex flex-col gap-3 rounded-2xl border p-5 shadow-md transition-all ${
        done ? "border-[#5b63f5]/20 bg-[#5b63f5]/5" : "border-white/60"
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-4">
          <span
            data-testid="trail-step-number"
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
              done
                ? "bg-[#5b63f5] text-white shadow-md shadow-[#5b63f5]/30"
                : "bg-[#5b63f5]/15 text-[#5b63f5]"
            }`}
          >
            {done ? "✓" : number}
          </span>
          <div>
            <h3 className="text-base font-bold text-[#1b1f2e]">{step.title}</h3>
            <p className="mt-0.5 text-xs font-medium text-[#7a7f97]">
              {step.description}
            </p>
            {!done && step.tips?.length ? (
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

        <StepAction step={step} all={all} retryHref={retryHref} />
      </div>
      {children}
    </div>
  );
}

/** Barra de progresso das essenciais. */
export function TrailProgressBar({
  completed,
  total,
  percent,
  label = "passos concluídos",
}: {
  completed: number;
  total: number;
  percent: number;
  label?: string;
}) {
  return (
    <div className="glass-panel overflow-hidden rounded-2xl border border-white/60 p-5 shadow-lg">
      <div className="flex items-center justify-between text-xs font-bold text-[#52576e]">
        <span>
          {completed} de {total} {label}
        </span>
        <span className="font-extrabold text-[#5b63f5]">{percent}%</span>
      </div>
      <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-black/5">
        <div
          className="h-full rounded-full bg-[#5b63f5] shadow-sm shadow-[#5b63f5]/40 transition-all duration-500"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

/** Lista numerada de etapas: essenciais, depois opcionais (a numeração continua). */
export function TrailStepList({
  steps,
  retryHref,
  detail,
}: {
  steps: readonly (TrailStepCardData & { group: "essential" | "optional" })[];
  retryHref: string;
  detail?: (step: TrailStepCardData) => React.ReactNode;
}) {
  const essential = steps.filter((s) => s.group === "essential");
  const optional = steps.filter((s) => s.group === "optional");
  const optionalDone = optional.filter((s) => s.status === "done").length;
  const card = (step: TrailStepCardData, number: number) => (
    <TrailStepCard
      key={step.key}
      step={step}
      number={number}
      all={steps}
      retryHref={retryHref}
    >
      {detail?.(step)}
    </TrailStepCard>
  );
  return (
    <>
      <div className="flex flex-col gap-3">
        <span className="text-text-muted text-[11px] font-extrabold tracking-wider uppercase">
          Essenciais
        </span>
        {essential.map((step, idx) => card(step, idx + 1))}
      </div>
      {optional.length > 0 ? (
        <div className="flex flex-col gap-3">
          <span className="text-text-muted text-[11px] font-extrabold tracking-wider uppercase">
            Opcionais — {optionalDone} de {optional.length} concluídos
          </span>
          {optional.map((step, idx) => card(step, essential.length + idx + 1))}
        </div>
      ) : null}
    </>
  );
}
