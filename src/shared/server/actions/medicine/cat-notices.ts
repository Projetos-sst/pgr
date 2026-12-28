"use server";
import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import {
  createCatNotice,
  getCatNotice,
  listCompanyCatNotices,
  listEmployeeCatNotices,
  recordCatNoticeEvent,
} from "@/shared/server/medicine/cat-notice-core";

/**
 * Indicação de CAT pelo médico (NOB-110, F6b, lacuna 10). Mesmo núcleo do REST. A auditoria grava
 * só operação, escritório e conta (nada da nota).
 */
export async function listEmployeeCatNoticesAction(employeeId: string) {
  return officeAction("medicine.cat_notices.list_employee", (ctx) =>
    listEmployeeCatNotices(ctx, employeeId),
  );
}

export async function listCompanyCatNoticesAction(companyId: string) {
  return officeAction("medicine.cat_notices.list_company", (ctx) =>
    listCompanyCatNotices(ctx, companyId),
  );
}

export async function getCatNoticeAction(id: string) {
  return officeAction("medicine.cat_notices.get", (ctx) => getCatNotice(ctx, id));
}

export async function createCatNoticeAction(employeeId: string, input: unknown) {
  return officeAction(
    "medicine.cat_notices.create",
    async (ctx) => {
      const view = await createCatNotice(ctx, employeeId, input);
      revalidatePath(`/employees/${view.employeeId}`);
      if (view.healthExamId)
        revalidatePath(`/health-exams/${view.healthExamId}/clinical-record`);
      return view;
    },
    { audit: true },
  );
}

export async function recordCatNoticeEventAction(id: string, input: unknown) {
  return officeAction(
    "medicine.cat_notices.event",
    async (ctx) => {
      const view = await recordCatNoticeEvent(ctx, id, input);
      revalidatePath(`/employees/${view.employeeId}`);
      revalidatePath("/pending-items");
      return view;
    },
    { audit: true },
  );
}
