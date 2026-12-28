import "server-only";

import { listMembershipsByOrg } from "@/shared/db/repositories/org-memberships";

export const REMOVED_MEMBER_LABEL = "usuário removido da equipe";

export async function memberNamesById(orgId: string): Promise<Map<string, string>> {
  const { rows } = await listMembershipsByOrg(orgId, { pageSize: 1000 });
  return new Map(
    rows.map((row) => {
      const name = [row.firstName, row.lastName].filter(Boolean).join(" ").trim();
      return [row.userId, name || row.email || REMOVED_MEMBER_LABEL];
    }),
  );
}
