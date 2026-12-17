import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listNotificationsAction } from "@/shared/server/actions/platform/notifications";

import { ListErrorState } from "../_ui/list-error-state";
import { PageHeader } from "../_ui/list";
import { NotificationsList } from "./_components/notifications-list";

export const dynamic = "force-dynamic";

export default async function NotificacoesPage() {
  await requireOfficeStaffPage();
  const result = await listNotificationsAction();

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Notificações"
        description="Avisos das suas Pendências: a mesma fonte, com o mesmo acesso."
        action={
          <Link
            href="/pending-items"
            className="text-primary text-sm font-semibold hover:underline"
          >
            Abrir Pendências →
          </Link>
        }
      />
      {result.ok ? (
        <NotificationsList notifications={result.data} />
      ) : (
        <ListErrorState
          title="Não foi possível carregar as notificações"
          description="Isso não significa que não há avisos. Tente novamente em instantes."
          code={result.error.code}
          retryHref="/notifications"
        />
      )}
    </div>
  );
}
