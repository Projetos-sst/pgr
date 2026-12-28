import Link from "next/link";

import { rowActionClass } from "../../_ui/row-actions";

function CopyIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </svg>
  );
}

export function CopyGesToolbarLink({
  href = "/ges/copy",
  label = "Copiar GES",
}: {
  href?: string;
  label?: string;
}) {
  return (
    <Link
      href={href}
      className="glass-input text-text-muted hover:text-text flex h-11 items-center gap-2 rounded-xl px-[18px] text-[13px] font-bold transition-colors"
    >
      <CopyIcon size={16} />
      {label}
    </Link>
  );
}

export function CopyGesLink({ id, name }: { id: string; name: string }) {
  const label = `Copiar GES ${name}`;
  return (
    <Link
      href={`/ges/copy?from=${encodeURIComponent(id)}`}
      aria-label={label}
      title="Copiar GES"
      className={rowActionClass}
    >
      <CopyIcon size={16} />
    </Link>
  );
}
