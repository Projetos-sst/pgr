"use server";

import { revalidatePath } from "next/cache";

import type { PageParams } from "@/shared/pagination";
import {
  createHealthCampaign,
  deleteHealthCampaign,
  getHealthCampaign,
  healthCampaignHistory,
  healthCampaignResponsibleOptions,
  listHealthCampaigns,
  recordHealthCampaignExecution,
  suggestHealthCampaigns,
  updateHealthCampaign,
} from "@/shared/server/medicine/health-campaigns-core";
import { officeAction } from "@/shared/server/office-action";

/** Campanhas de saúde da empresa (NOB-108): equipe do escritório planeja e registra. */
const revalidate = (companyId: string, campaignId?: string) => {
  revalidatePath(`/companies/${companyId}/health-campaigns`);
  if (campaignId)
    revalidatePath(`/companies/${companyId}/health-campaigns/${campaignId}`);
  revalidatePath(`/companies/${companyId}/pcmso-readiness`);
};

export async function listHealthCampaignsAction(
  companyId: string,
  params: PageParams & { year?: number | string; status?: string } = {},
) {
  return officeAction("medicine.health_campaigns.list", (ctx) =>
    listHealthCampaigns(ctx, companyId, params),
  );
}

/** Contas elegíveis como responsável (equipe do escritório com acesso à empresa). */
export async function healthCampaignResponsibleOptionsAction(companyId: string) {
  return officeAction("medicine.health_campaigns.responsible_options", (ctx) =>
    healthCampaignResponsibleOptions(ctx, companyId),
  );
}

export async function getHealthCampaignAction(companyId: string, id: string) {
  return officeAction("medicine.health_campaigns.get", (ctx) =>
    getHealthCampaign(ctx, companyId, id),
  );
}

export async function healthCampaignHistoryAction(companyId: string, id: string) {
  return officeAction("medicine.health_campaigns.history", (ctx) =>
    healthCampaignHistory(ctx, companyId, id),
  );
}

export async function createHealthCampaignAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.health_campaigns.create",
    async (ctx) => {
      const row = await createHealthCampaign(ctx, companyId, input);
      revalidate(companyId);
      return row;
    },
    { audit: true },
  );
}

export async function updateHealthCampaignAction(
  companyId: string,
  id: string,
  input: unknown,
) {
  return officeAction(
    "medicine.health_campaigns.update",
    async (ctx) => {
      const row = await updateHealthCampaign(ctx, companyId, id, input);
      revalidate(companyId, id);
      return row;
    },
    { audit: true },
  );
}

export async function recordHealthCampaignExecutionAction(
  companyId: string,
  id: string,
  input: unknown,
) {
  return officeAction(
    "medicine.health_campaigns.execution",
    async (ctx) => {
      const row = await recordHealthCampaignExecution(ctx, companyId, id, input);
      revalidate(companyId, id);
      return row;
    },
    { audit: true },
  );
}

export async function deleteHealthCampaignAction(companyId: string, id: string) {
  return officeAction(
    "medicine.health_campaigns.delete",
    async (ctx) => {
      await deleteHealthCampaign(ctx, companyId, id);
      revalidate(companyId);
      return { id };
    },
    { audit: true },
  );
}

export async function suggestHealthCampaignsAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.health_campaigns.suggest",
    async (ctx) => {
      const result = await suggestHealthCampaigns(ctx, companyId, input);
      revalidate(companyId);
      return result;
    },
    { audit: true },
  );
}
