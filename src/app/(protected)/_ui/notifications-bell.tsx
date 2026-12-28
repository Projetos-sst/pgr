"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { getNotificationsBadgeAction } from "@/shared/server/actions/platform/notifications";

import { NOTIFICATIONS_READ_KEY } from "../notifications/_components/use-read-notifications";

function loadReadKeys(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(NOTIFICATIONS_READ_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

type BellState = { kind: "loading" } | { kind: "ok"; unread: number } | { kind: "error" };

/**
 * Sino da equipe (F8 · P9): a mesma fonte das Pendências, por uma leitura mínima (um comando
 * `exists` por provedor visível, sem contagens). Falha → "!" com o motivo, nunca "sem avisos".
 */
export function NotificationsBell() {
  const [state, setState] = useState<BellState>({ kind: "loading" });

  useEffect(() => {
    let active = true;
    getNotificationsBadgeAction()
      .then((result) => {
        if (!active) return;
        if (!result.ok) return setState({ kind: "error" });
        const read = loadReadKeys();
        const unread = result.data.keys.filter((key) => !read.has(key)).length;
        setState(result.data.failed ? { kind: "error" } : { kind: "ok", unread });
      })
      .catch(() => {
        if (active) setState({ kind: "error" });
      });
    return () => {
      active = false;
    };
  }, []);

  const title =
    state.kind === "error"
      ? "Notificações — não foi possível verificar as pendências agora"
      : "Notificações";

  return (
    <Link
      href="/notifications"
      title={title}
      aria-label={title}
      className="group relative flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-[12px] border border-white/50 bg-white/34 text-[#5b63f5] saturate-[170%] backdrop-blur-[20px] transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/55 active:scale-[0.95]"
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        className="transition-transform duration-200 group-hover:rotate-12"
        aria-hidden="true"
      >
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
      {state.kind === "error" ? (
        <span
          data-testid="notifications-bell-error"
          className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white shadow-xs"
        >
          !
        </span>
      ) : state.kind === "ok" && state.unread > 0 ? (
        <span
          data-testid="notifications-bell-count"
          className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white shadow-xs"
        >
          {state.unread}
        </span>
      ) : null}
    </Link>
  );
}
