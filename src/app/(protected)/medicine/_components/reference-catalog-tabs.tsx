import Link from "next/link";

const TABS = [
  { href: "/medicine/procedures", label: "Tabela 27 do eSocial" },
  { href: "/medicine/annex-i", label: "Anexo I da NR-7 (Quadros 1 e 2)" },
] as const;

/** Abas dos catálogos de referência da Medicina (só consulta). */
export function ReferenceCatalogTabs({
  current,
}: {
  current: (typeof TABS)[number]["href"];
}) {
  return (
    <nav aria-label="Catálogos de referência" className="flex flex-wrap gap-2">
      {TABS.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.href === current ? "page" : undefined}
          className={`rounded-full px-4 py-1.5 text-xs font-bold ${
            tab.href === current
              ? "bg-[#5b63f5] text-white"
              : "bg-white/50 text-[#52576e] hover:bg-white/80"
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
