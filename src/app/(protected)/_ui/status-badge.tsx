import type { HTMLAttributes, ReactNode } from "react";

export type StatusTone = "green" | "amber" | "red" | "neutral" | "indigo" | "blue";

/*
 * Pílula de status do redesign: ponto colorido + rótulo, fundo translúcido na
 * mesma matiz do texto. É o ÚNICO `StatusBadge` do app (F8 · P6): o
 * `data-list.tsx` reexporta este. Os tons usam os tokens do `@theme`
 * (`globals.css`), não hex; o texto usa os tokens `badge-*`, com contraste AA
 * contra o fundo do badge (guarda: `__tests__/status-badge-contrast.test.ts`).
 * A cor nunca é o único sinal: o rótulo é sempre texto visível.
 */
export const STATUS_TONE_CLASSES: Record<StatusTone, string> = {
  green: "bg-accent-green/15 text-badge-green",
  amber: "bg-accent-amber/20 text-badge-amber",
  red: "bg-danger/15 text-badge-red",
  neutral: "bg-text-subtle/15 text-text-muted",
  indigo: "bg-primary/12 text-badge-indigo",
  blue: "bg-accent-blue/15 text-badge-blue",
};

const DOT_CLASSES: Record<StatusTone, string> = {
  green: "bg-accent-green",
  amber: "bg-accent-amber-strong",
  red: "bg-danger",
  neutral: "bg-text-subtle",
  indigo: "bg-primary",
  blue: "bg-accent-blue",
};

type StatusBadgeProps = {
  tone: StatusTone;
  /** Rótulo; `children` também serve (API antiga do `data-list`). */
  label?: ReactNode;
  children?: ReactNode;
  /** Rótulos longos ("Aguardando aprovação · administrador do escritório") podem quebrar linha. */
  wrap?: boolean;
} & Omit<HTMLAttributes<HTMLSpanElement>, "children" | "className">;

export function StatusBadge({
  tone,
  label,
  children,
  wrap = false,
  ...rest
}: StatusBadgeProps) {
  return (
    <span
      {...rest}
      className={`rounded-pill inline-flex w-fit items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold ${
        wrap ? "" : "whitespace-nowrap"
      } ${STATUS_TONE_CLASSES[tone]}`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLASSES[tone]}`}
      />
      {label ?? children}
    </span>
  );
}
