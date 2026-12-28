"use client";

export function TextButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-primary focus-visible:outline-primary w-fit text-xs font-bold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {label}
    </button>
  );
}
