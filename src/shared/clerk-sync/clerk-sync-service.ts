import "server-only";

import type { WebhookEvent } from "@clerk/nextjs/server";

import {
  deleteOrgMembership,
  upsertOrgMembership,
} from "@/shared/db/repositories/org-memberships";
import { deleteOrg, replaceOrg, upsertOrg } from "@/shared/db/repositories/orgs";
import { deleteUser, replaceUser, upsertUser } from "@/shared/db/repositories/users";
import { provisionPersonalTenant } from "@/shared/tenant/provision-personal-tenant";

import {
  type ClerkOrgEventData,
  type ClerkUserEventData,
  ClerkUserPayload,
  nameFromUser,
  OrganizationMembershipPayload,
  type OrganizationMembershipPayloadT,
  orgEventToRow,
  toOrgMembershipRow,
  toOrgRow,
  toUserRow,
  userEventToRow,
} from "./event-mappers";
import { logClerkSync } from "./log";

export type ClerkSyncResult =
  | { status: "ok" }
  | { status: "ignored" }
  | { status: "invalid_payload" }
  | { status: "retained" };

const OK: ClerkSyncResult = { status: "ok" };
const RETAINED: ClerkSyncResult = { status: "retained" };
const IGNORED: ClerkSyncResult = { status: "ignored" };
const INVALID_PAYLOAD: ClerkSyncResult = { status: "invalid_payload" };

export async function handleClerkEvent(event: WebhookEvent): Promise<ClerkSyncResult> {
  switch (event.type) {
    case "user.created":
      return syncUser(event.data, { provisionTenant: true });
    case "user.updated":
      return syncUser(event.data, { provisionTenant: false });
    case "user.deleted":
      return removeUser(event.data.id);
    case "organization.created":
    case "organization.updated":
      return syncOrg(event.data);
    case "organization.deleted":
      return removeOrg(event.data.id);
    case "organizationMembership.created":
    case "organizationMembership.updated":
      return syncMembership(event);
    case "organizationMembership.deleted":
      return removeMembership(event);
    default:
      return IGNORED;
  }
}

async function syncUser(
  data: ClerkUserEventData,
  options: { provisionTenant: boolean },
): Promise<ClerkSyncResult> {
  const parsed = ClerkUserPayload.safeParse(data);
  if (!parsed.success) {
    logClerkSync("error", {
      operation: "user.sync",
      phase: "rejected",
      reason: "invalid_payload",
    });
    return INVALID_PAYLOAD;
  }

  await replaceUser(userEventToRow(parsed.data));

  if (options.provisionTenant) {
    await provisionPersonalTenant({
      userId: parsed.data.id,
      name: nameFromUser(parsed.data),
    });
  }

  logClerkSync("info", {
    operation: "user.sync",
    phase: "finish",
    user_id: parsed.data.id,
  });
  return OK;
}

async function removeUser(id: string | undefined): Promise<ClerkSyncResult> {
  if (!id) return IGNORED;
  await deleteUser(id);
  logClerkSync("info", { operation: "user.delete", phase: "finish", user_id: id });
  return OK;
}

async function syncOrg(data: ClerkOrgEventData): Promise<ClerkSyncResult> {
  await replaceOrg(orgEventToRow(data));
  logClerkSync("info", { operation: "org.sync", phase: "finish", org_id: data.id });
  return OK;
}

/**
 * `organization.deleted` (NOB-110, F2a, D2.9): o escritório com registro de saúde sob guarda (NR-7
 * 7.6.1.1) não é apagado. O gatilho `orgs_health_records_guard` (0108) recusa; aqui o resultado é
 * `retained`, com log sem dado clínico (só o org_id), e o webhook responde 200 para o Clerk não
 * reenviar sem fim. Os dados ficam para a exportação; o procedimento manual está no api-design.
 */
async function removeOrg(id: string | undefined): Promise<ClerkSyncResult> {
  if (!id) return IGNORED;
  try {
    await deleteOrg(id);
  } catch (error) {
    if (!isHealthRecordsRetained(error)) throw error;
    logClerkSync("error", {
      operation: "org.delete_blocked_retention",
      phase: "rejected",
      org_id: id,
      reason: "health_records_retained",
    });
    return RETAINED;
  }
  logClerkSync("info", { operation: "org.delete", phase: "finish", org_id: id });
  return OK;
}

/** Recusa do gatilho de guarda: o PostgREST traz code/hint (sem o nome da constraint). */
function isHealthRecordsRetained(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { code?: unknown; hint?: unknown; constraint_name?: unknown };
  return (
    e.code === "23503" &&
    (e.hint === "orgs_health_records_retained" ||
      e.constraint_name === "orgs_health_records_retained")
  );
}

async function syncMembership(event: WebhookEvent): Promise<ClerkSyncResult> {
  const payload = parseMembershipPayload(event);
  if (!payload) return INVALID_PAYLOAD;

  await upsertUser(toUserRow(payload));
  await upsertOrg(toOrgRow(payload));
  await upsertOrgMembership(toOrgMembershipRow(payload));

  logClerkSync("info", {
    operation: "membership.sync",
    phase: "finish",
    org_id: payload.organization.id,
    user_id: payload.public_user_data.user_id,
  });
  return OK;
}

async function removeMembership(event: WebhookEvent): Promise<ClerkSyncResult> {
  const payload = parseMembershipPayload(event);
  if (!payload) return INVALID_PAYLOAD;

  await deleteOrgMembership({
    orgId: payload.organization.id,
    userId: payload.public_user_data.user_id,
  });

  logClerkSync("info", {
    operation: "membership.delete",
    phase: "finish",
    org_id: payload.organization.id,
    user_id: payload.public_user_data.user_id,
  });
  return OK;
}

function parseMembershipPayload(
  event: WebhookEvent,
): OrganizationMembershipPayloadT | null {
  const parsed = OrganizationMembershipPayload.safeParse(event.data);
  if (parsed.success) return parsed.data;

  logClerkSync("error", {
    operation: "membership.sync",
    phase: "rejected",
    type: event.type,
    reason: "invalid_payload",
  });
  return null;
}
