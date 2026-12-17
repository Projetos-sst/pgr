"use client";

import Link from "next/link";

import type { AppNotification } from "@/shared/domains/platform/notifications";

import { useReadNotifications } from "./use-read-notifications";

export function NotificationsList({
  notifications,
}: {
  notifications: AppNotification[];
}) {
  const { read, markRead, markAll } = useReadNotifications();
  // Aviso de erro não é "lido": é o estado da leitura (some quando a leitura volta a funcionar).
  const readable = notifications.filter((n) => n.status !== "error");
  const unreadCount = readable.filter((n) => !read.has(n.key)).length;

  if (notifications.length === 0) {
    return (
      <div className="glass-card text-text-subtle px-6 py-12 text-center text-sm">
        Nenhuma notificação pendente.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-text-subtle text-sm">
          {unreadCount} não lida(s) de {readable.length}
        </span>
        {unreadCount > 0 ? (
          <button
            type="button"
            onClick={() => markAll(readable.map((n) => n.key))}
            className="text-text-muted text-sm hover:underline"
          >
            Marcar todas como lidas
          </button>
        ) : null}
      </div>

      <ul className="flex flex-col gap-2">
        {notifications.map((n) => {
          const isError = n.status === "error";
          const isRead = !isError && read.has(n.key);
          return (
            <li
              key={n.key}
              role={isError ? "alert" : undefined}
              className={`glass-card flex items-start justify-between gap-4 px-4 py-3 ${
                isRead ? "opacity-60" : ""
              } ${isError ? "border border-amber-200 bg-amber-50/60" : ""}`}
            >
              <Link href={n.href} className="flex flex-col gap-0.5">
                <span className="text-text flex items-center gap-2 text-sm font-medium">
                  {!isRead && n.severity === "high" ? (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" />
                  ) : null}
                  {n.title}
                </span>
                <span className="text-text-muted text-sm">{n.description}</span>
              </Link>
              {!isRead && !isError ? (
                <button
                  type="button"
                  onClick={() => markRead(n.key)}
                  className="text-text-subtle shrink-0 text-xs hover:underline"
                >
                  Marcar como lida
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
