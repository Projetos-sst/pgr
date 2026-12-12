/**
 * Aptidões para atividades específicas no ASO (NOB-110; NR-7 7.5.19.2 e 7.5.3) contra Postgres
 * efêmero:
 * - atividades críticas do plano: só a coordenadora, só no rascunho (servidor, action, REST e SQL);
 * - aptidões do exame: só o médico examinador (servidor, REST e SQL direto: RLS + gatilho, 42501);
 *   owner, equipe e outro médico recusados;
 * - atividade crítica sem aptidão bloqueia a prévia e a confirmação do examinador (422);
 * - aptidão mudada depois do ASO assinado o desatualiza; o documento assinado não muda;
 * - fluxo B: aptidão exigida pelo plano precisa constar no documento externo;
 * - outro tenant: 404.
 * Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));
jest.mock("@/shared/integrations/storage/documents-storage", () => {
  const actual = jest.requireActual("@/shared/integrations/storage/documents-storage");
  return {
    signedAsoPath: actual.signedAsoPath,
    SIGNED_DOWNLOAD_URL_TTL_SECONDS: actual.SIGNED_DOWNLOAD_URL_TTL_SECONDS,
    putSignedAsoObject: jest.fn(),
    removeDocumentObject: jest.fn(),
    getSignedDownloadUrl: jest.fn(),
  };
});
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type { AsoContent } from "@/shared/domains/medicine/aso";
import { createHealthExam, annulHealthExam } from "@/shared/db/repositories/health-exams";
import {
  putSignedAsoObject,
  removeDocumentObject,
} from "@/shared/integrations/storage/documents-storage";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  addCriticalActivity,
  approve,
  copyPreviousCriticalActivities,
  createDraft,
  decideItem,
  getPlan,
  removeCriticalActivity,
  withdrawPreviousCriticalActivity,
} from "@/shared/server/medicine/exam-plan-core";
import {
  addProcedure,
  confirmExaminerConclusion,
  generateDocument,
  getAsoReadiness,
  getDocument,
} from "@/shared/server/medicine/aso-core";
import {
  listSignedAsos,
  registerSignedAso,
} from "@/shared/server/medicine/aso-signed-core";
import {
  getSpecificAptitudes,
  putSpecificAptitudes,
} from "@/shared/server/medicine/specific-aptitudes-core";
import {
  addExamPlanCriticalActivityAction,
  removeExamPlanCriticalActivityAction,
} from "@/shared/server/actions/medicine/exam-plans";
import { putSpecificAptitudesAction } from "@/shared/server/actions/medicine/aso";
import {
  GET as GET_APTITUDES,
  PUT as PUT_APTITUDES,
} from "@/app/api/v1/health-exams/[id]/specific-aptitudes/route";
import {
  GET as LIST_ACTIVITIES,
  POST as ADD_ACTIVITY,
} from "@/app/api/v1/exam-plans/[id]/critical-activities/route";
import { DELETE as REMOVE_ACTIVITY } from "@/app/api/v1/exam-plans/[id]/critical-activities/[activityId]/route";
import { POST as COPY_PREVIOUS } from "@/app/api/v1/exam-plans/[id]/critical-activities/copy-previous/route";
import { POST as WITHDRAW_PREVIOUS } from "@/app/api/v1/exam-plans/[id]/critical-activities/withdrawals/route";
import { POST as POST_SIGNED } from "@/app/api/v1/health-exams/[id]/signed-asos/route";
import { linkByInvitation as link } from "../_helpers/professional-link";
import { adminClient, applyMigrations } from "../_helpers/db";
import { recordExaminerNote } from "../_helpers/examiner-note";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const staff: TenantContext = { ...owner, userId: "staff", role: "collaborator" };
const coordinator: TenantContext = { ...owner, userId: "coord", role: "collaborator" };
const examiner: TenantContext = { ...owner, userId: "examiner", role: "collaborator" };
const otherDoctor: TenantContext = {
  ...owner,
  userId: "other-doc",
  role: "collaborator",
};
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-000000000191";
const EXAMINER = "aaaaaaaa-0000-4000-8000-000000000192";
const OTHER_DOCTOR = "aaaaaaaa-0000-4000-8000-000000000193";
const EXTERNAL_EXAMINER = "aaaaaaaa-0000-4000-8000-000000000194";
const HEIGHT = "Aptidão para trabalho em altura não registrada (NR-35 35.4.4.1).";

const jsonReq = (ctx: TenantContext, method = "GET", body?: unknown) =>
  new NextRequest("http://localhost/api/v1/health-exams", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const pdf = (text = "ASO assinado fictício") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "aso.pdf", { type: "application/pdf" });

(enabled ? describe : describe.skip)("Aptidões específicas no ASO (NOB-110)", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };
  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages = warning`;
    await applyMigrations(admin);
    runtime = (await import("postgres")).default(
      process.env.INTEGRATION_APP_RUNTIME_URL!,
      { max: 1, prepare: false },
    );
  });
  afterAll(async () => {
    process.env = originalEnv;
    await runtime?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    (putSignedAsoObject as jest.Mock).mockResolvedValue(undefined);
    (removeDocumentObject as jest.Mock).mockResolvedValue(undefined);
    await seedPgrBase(admin);
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('coord','c@example.test'),('examiner','e@example.test'),('other-doc','x@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','coord','collaborator'),('org_a','examiner','collaborator'),('org_a','other-doc','collaborator'),('org_b','owner-b','owner')`;
    await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, affiliation, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '71001', 'physician', 'MA', 'internal', 'active'),
      (${EXAMINER}, 'org_a', 'Dr. Examinador Fictício', '71002', 'physician', 'MA', 'external', 'active'),
      (${OTHER_DOCTOR}, 'org_a', 'Dra. Outra Fictícia', '71003', 'physician', 'MA', 'external', 'active'),
      (${EXTERNAL_EXAMINER}, 'org_a', 'Dra. Clínica Externa Fictícia', '88001', 'physician', 'PI', 'external', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
    await admin`update risks set noxious_agent_code='02.01.001' where id=${I.riskA}`;
    const source = await registerMedicalRiskSource(owner, I.companyA, {
      kind: "internal",
      pgrId: I.pgrA,
    });
    await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
    await link(owner, COORDINATOR, { userId: "coord", reason: "Coordenadora fictícia." });
    await link(owner, EXAMINER, { userId: "examiner", reason: "Examinador fictício." });
    await link(owner, OTHER_DOCTOR, {
      userId: "other-doc",
      reason: "Médica sem relação.",
    });
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
  });

  /** Rascunho com a audiometria mantida (GES A); `activities` declaradas pela coordenadora. */
  const draftPlan = async () => {
    const plan = await createDraft(staff, I.companyA);
    const [item] = (await getPlan(staff, plan.id)).items;
    await decideItem(coordinator, plan.id, item.id, {
      decision: "kept",
      periodicity: "Admissional, anual e demissional",
    });
    return plan;
  };
  const approvedPlan = async (activities: string[] = ["height_work"]) => {
    const plan = await draftPlan();
    for (const activityCode of activities)
      await addCriticalActivity(coordinator, plan.id, {
        exposureGroup: "GES A",
        activityCode,
      });
    await approve(coordinator, plan.id, { note: "Aprovação fictícia." });
    return plan;
  };

  const newExam = async (overrides: Record<string, unknown> = {}) => {
    const exam = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
      ...overrides,
    } as Parameters<typeof createHealthExam>[1]);
    // F2b (0110): o examinador registra o atendimento no prontuário (pré-requisito do fluxo A).
    await recordExaminerNote(admin, exam.id);
    return exam;
  };

  const blocking = async (examId: string) =>
    (await getAsoReadiness(staff, examId)).items
      .filter((i) => i.severity === "blocking")
      .map((i) => i.code);

  const asRuntime = <T>(
    actor: string,
    fn: (tx: postgres.TransactionSql) => Promise<T>,
    org = "org_a",
  ) =>
    runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', ${org}, true)`;
      await tx`select set_config('app.current_actor', ${actor}, true)`;
      return fn(tx);
    }) as Promise<T>;

  it("atividades críticas do plano: só a coordenadora, só no rascunho (servidor, action, REST e SQL)", async () => {
    const plan = await draftPlan();
    const input = { exposureGroup: "GES A", activityCode: "height_work" };
    for (const who of [staff, owner, examiner])
      await expect(addCriticalActivity(who, plan.id, input)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
    expect(await addExamPlanCriticalActivityAction(plan.id, input)).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
    expect(
      (await ADD_ACTIVITY(jsonReq(staff, "POST", input), params(plan.id))).status,
    ).toBe(403);
    // Fora do catálogo fechado (nada de "ECG obrigatório"): 422 no REST.
    expect(
      (
        await ADD_ACTIVITY(
          jsonReq(coordinator, "POST", { ...input, activityCode: "ecg" }),
          params(plan.id),
        )
      ).status,
    ).toBe(422);

    (requireOfficeStaff as jest.Mock).mockResolvedValue(coordinator);
    const added = await addExamPlanCriticalActivityAction(plan.id, input);
    expect(added).toMatchObject({ ok: true, data: { activityCode: "height_work" } });
    await expect(addCriticalActivity(coordinator, plan.id, input)).rejects.toMatchObject({
      code: "DUPLICATE",
    });
    const created = await ADD_ACTIVITY(
      jsonReq(coordinator, "POST", {
        exposureGroup: "GES A",
        jobRole: "Pedreiro",
        activityCode: "confined_space",
      }),
      params(plan.id),
    );
    expect(created.status).toBe(201);
    const confined = await created.json();
    const listed = await LIST_ACTIVITIES(jsonReq(staff), params(plan.id));
    expect(
      (await listed.json()).map((a: { activityCode: string }) => a.activityCode),
    ).toEqual(["height_work", "confined_space"]);
    expect(
      (
        await REMOVE_ACTIVITY(jsonReq(staff, "DELETE"), {
          params: Promise.resolve({ id: plan.id, activityId: confined.id }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await REMOVE_ACTIVITY(jsonReq(coordinator, "DELETE"), {
          params: Promise.resolve({ id: plan.id, activityId: confined.id }),
        })
      ).status,
    ).toBe(204);
    expect((await getPlan(staff, plan.id)).events.map((e) => e.event)).toEqual(
      expect.arrayContaining(["critical_activity_added", "critical_activity_removed"]),
    );

    // SQL direto como app_runtime: a equipe não insere; a coordenadora não mexe no aprovado.
    await expect(
      asRuntime(
        "staff",
        (tx) =>
          tx`insert into medical_exam_plan_critical_activities (org_id, company_id, plan_id, exposure_group, activity_code, created_by)
           values ('org_a', ${I.companyA}, ${plan.id}, 'GES A', 'ionizing_radiation', 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await approve(coordinator, plan.id, { note: "Aprovação fictícia." });
    const activityId = (added as { data: { id: string } }).data.id;
    await expect(
      addCriticalActivity(coordinator, plan.id, {
        ...input,
        activityCode: "confined_space",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      removeCriticalActivity(coordinator, plan.id, activityId),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await removeExamPlanCriticalActivityAction(plan.id, activityId)).toMatchObject(
      {
        ok: false,
        error: { code: "VALIDATION" },
      },
    );
    await expect(
      asRuntime(
        "coord",
        (tx) =>
          tx`insert into medical_exam_plan_critical_activities (org_id, company_id, plan_id, exposure_group, activity_code, created_by)
           values ('org_a', ${I.companyA}, ${plan.id}, 'GES A', 'ionizing_radiation', 'coord')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    const deleted = await asRuntime(
      "coord",
      (tx) =>
        tx`delete from medical_exam_plan_critical_activities where id=${activityId} returning id`,
    );
    expect(deleted).toHaveLength(0);
    await expect(
      asRuntime(
        "coord",
        (tx) =>
          tx`update medical_exam_plan_critical_activities set activity_code='confined_space' where id=${activityId}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Outro tenant: o plano não existe.
    expect((await LIST_ACTIVITIES(jsonReq(ownerB), params(plan.id))).status).toBe(404);
    expect(
      (await ADD_ACTIVITY(jsonReq(ownerB, "POST", input), params(plan.id))).status,
    ).toBe(404);
  });

  it("plano aprovado antes das atividades críticas: nada é exigido nem preenchido", async () => {
    await approvedPlan([]);
    const exam = await newExam();
    await addProcedure(staff, exam.id, { code: "0281", performedAt: "2026-10-18" });
    expect(await blocking(exam.id)).toEqual([]);
    expect((await getAsoReadiness(staff, exam.id)).requiredSpecificActivities).toEqual(
      [],
    );
    expect(
      await admin`select id from medical_exam_plan_critical_activities`,
    ).toHaveLength(0);
  });

  it("só o examinador registra as aptidões; owner, equipe e outro médico recusados (app, REST e SQL)", async () => {
    await approvedPlan();
    const exam = await newExam();
    const body = {
      aptitudes: [
        { activityCode: "height_work", result: "fit", notes: "Sem mal súbito referido." },
      ],
    };
    for (const who of [owner, staff, otherDoctor, coordinator])
      await expect(putSpecificAptitudes(who, exam.id, body)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    (requireOfficeStaff as jest.Mock).mockResolvedValue(owner);
    expect(await putSpecificAptitudesAction(exam.id, body)).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
    expect(
      (await PUT_APTITUDES(jsonReq(staff, "PUT", body), params(exam.id))).status,
    ).toBe(403);
    expect(
      (
        await PUT_APTITUDES(
          jsonReq(examiner, "PUT", { aptitudes: [{ activityCode: "x", result: "fit" }] }),
          params(exam.id),
        )
      ).status,
    ).toBe(422);
    const ok = await PUT_APTITUDES(jsonReq(examiner, "PUT", body), params(exam.id));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual([
      expect.objectContaining({
        activityCode: "height_work",
        result: "fit",
        recordedBy: "examiner",
        recordedByMedicoId: EXAMINER,
        recordedByName: "Dr. Examinador Fictício",
        byCurrentExaminer: true,
      }),
    ]);
    // Leitura da equipe (o ASO consigna); outro tenant: 404.
    const read = await GET_APTITUDES(jsonReq(staff), params(exam.id));
    expect(await read.json()).toMatchObject({
      requiredActivities: ["height_work"],
      aptitudes: [{ activityCode: "height_work", result: "fit" }],
    });
    expect((await GET_APTITUDES(jsonReq(ownerB), params(exam.id))).status).toBe(404);
    expect(
      (await PUT_APTITUDES(jsonReq(ownerB, "PUT", body), params(exam.id))).status,
    ).toBe(404);
    await expect(getSpecificAptitudes(ownerB, exam.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // SQL direto como app_runtime: owner e equipe não inserem (gatilho/RLS 42501), nem o
    // examinador em nome de outro médico; UPDATE/DELETE de quem não é o examinador não alcançam a linha.
    for (const actor of ["owner", "staff"])
      await expect(
        asRuntime(
          actor,
          (tx) =>
            tx`insert into health_exam_specific_aptitudes (org_id, company_id, health_exam_id, activity_code, result, recorded_by, recorded_by_medico_id)
             values ('org_a', ${I.companyA}, ${exam.id}, 'confined_space', 'fit', ${actor}, ${EXAMINER})`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asRuntime(
        "examiner",
        (tx) =>
          tx`insert into health_exam_specific_aptitudes (org_id, company_id, health_exam_id, activity_code, result, recorded_by, recorded_by_medico_id)
           values ('org_a', ${I.companyA}, ${exam.id}, 'confined_space', 'fit', 'examiner', ${OTHER_DOCTOR})`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    for (const actor of ["owner", "staff", "other-doc"]) {
      const updated = await asRuntime(
        actor,
        (tx) =>
          tx`update health_exam_specific_aptitudes set result='unfit', recorded_by=${actor} where health_exam_id=${exam.id} returning id`,
      );
      expect(updated).toHaveLength(0);
      const removed = await asRuntime(
        actor,
        (tx) =>
          tx`delete from health_exam_specific_aptitudes where health_exam_id=${exam.id} returning id`,
      );
      expect(removed).toHaveLength(0);
    }
    // O examinador não troca a atividade de uma linha (só a avaliação e a autoria).
    await expect(
      asRuntime(
        "examiner",
        (tx) =>
          tx`update health_exam_specific_aptitudes set activity_code='confined_space' where health_exam_id=${exam.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    expect(
      await admin`select activity_code, result from health_exam_specific_aptitudes where health_exam_id=${exam.id}`,
    ).toEqual([{ activity_code: "height_work", result: "fit" }]);

    // Conjunto completo: o que não vier é retirado.
    expect(await putSpecificAptitudes(examiner, exam.id, { aptitudes: [] })).toEqual([]);
  });

  it("atividade crítica sem aptidão bloqueia a prévia e a conclusão; registrada (até inapto) libera sem mudar a aptidão geral", async () => {
    await approvedPlan();
    const exam = await newExam({ aptitude: "fit_with_restrictions" });
    await addProcedure(staff, exam.id, { code: "0281", performedAt: "2026-10-18" });
    expect(await blocking(exam.id)).toEqual(
      expect.arrayContaining(["specific_aptitude_missing_height_work"]),
    );
    expect(
      (await getAsoReadiness(staff, exam.id)).items.find(
        (i) => i.code === "specific_aptitude_missing_height_work",
      )?.message,
    ).toBe(HEIGHT);
    await expect(
      confirmExaminerConclusion(examiner, exam.id, { conclusion: "fit" }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringContaining(HEIGHT),
    });

    await putSpecificAptitudes(examiner, exam.id, {
      aptitudes: [{ activityCode: "height_work", result: "unfit" }],
    });
    await confirmExaminerConclusion(examiner, exam.id, { conclusion: "fit" });
    expect(await blocking(exam.id)).toEqual([]);
    const doc = await generateDocument(staff, exam.id);
    const content = (await getDocument(staff, doc.id)).content as AsoContent;
    expect(content.schemaVersion).toBe(5);
    expect(content.conclusion.result).toBe("fit");
    expect(content.specificAptitudes).toEqual([
      {
        activityCode: "height_work",
        label: "Trabalho em altura",
        result: "unfit",
        resultLabel: "inapto",
        reference: "NR-35 35.4.4.1",
      },
    ]);
    // Sem nota, sem dado clínico na prévia.
    expect(JSON.stringify(content)).not.toContain("notes");
  });

  it("prévia bloqueada sem a aptidão exigida (422); atividade fora do plano é voluntária e entra no ASO", async () => {
    await approvedPlan();
    const exam = await newExam();
    await addProcedure(staff, exam.id, { code: "0281", performedAt: "2026-10-18" });
    await expect(generateDocument(staff, exam.id)).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringContaining(HEIGHT),
    });
    await putSpecificAptitudes(examiner, exam.id, {
      aptitudes: [
        { activityCode: "height_work", result: "fit" },
        { activityCode: "ionizing_radiation", result: "fit" },
      ],
    });
    const doc = await generateDocument(staff, exam.id);
    const content = (await getDocument(staff, doc.id)).content as AsoContent;
    expect(content.specificAptitudes.map((a) => a.activityCode)).toEqual([
      "height_work",
      "ionizing_radiation",
    ]);
  });

  it("aptidão mudada depois do ASO assinado: desatualizado; o documento assinado não muda", async () => {
    await approvedPlan();
    const exam = await newExam();
    await addProcedure(staff, exam.id, { code: "0281", performedAt: "2026-10-18" });
    await putSpecificAptitudes(examiner, exam.id, {
      aptitudes: [{ activityCode: "height_work", result: "fit" }],
    });
    const preview = await generateDocument(staff, exam.id);
    const signed = await registerSignedAso(
      examiner,
      exam.id,
      {
        origin: "examiner",
        previewDocumentId: preview.id,
        signatureMethod: "icp_brasil",
        verificationReference: "Verificador ITI, relatório fictício 019",
        signerName: "Dr. Examinador Fictício",
        signerRegistration: "71002",
        signerUf: "MA",
        conclusion: "fit",
        signedOn: "2026-10-21",
      },
      pdf(),
    );
    const before = (await listSignedAsos(staff, exam.id)).find(
      (d) => d.id === signed.id,
    )!;
    expect(before).toMatchObject({ outdated: false, outdatedComparable: true });
    const [row] =
      await admin`select file_sha256, preview_document_id from aso_signed_documents where id=${signed.id}`;

    await putSpecificAptitudes(examiner, exam.id, {
      aptitudes: [{ activityCode: "height_work", result: "unfit" }],
    });
    const after = (await listSignedAsos(staff, exam.id)).find((d) => d.id === signed.id)!;
    expect(after).toMatchObject({ outdated: true, outdatedComparable: true });
    expect(
      await admin`select file_sha256, preview_document_id from aso_signed_documents where id=${signed.id}`,
    ).toEqual([row]);
    const archived = (await getDocument(staff, preview.id)).content as AsoContent;
    expect(archived.specificAptitudes[0].result).toBe("fit");
  });

  it("fluxo B: aptidão exigida pelo plano precisa constar no documento externo (422); consta → registrado", async () => {
    await approvedPlan();
    const exam = await newExam({
      doctorId: EXTERNAL_EXAMINER,
      examType: "admissional",
    });
    await addProcedure(coordinator, exam.id, {
      code: "0281",
      performedAt: "2026-10-19",
      resultInterpretation: "normal",
    });
    const external = (overrides: Record<string, string> = {}) => ({
      origin: "external_clinic",
      signatureMethod: "handwritten",
      verificationReference: "Original físico na pasta fictícia 19",
      signerName: "Dra. Clínica Externa Fictícia",
      signerRegistration: "88001",
      signerUf: "PI",
      conclusion: "fit",
      signedOn: "2026-10-21",
      docWorkerName: "Func A",
      docWorkerCpf: "123.456.789-01",
      docCompanyCnpj: "11.222.333/0001-81",
      docExamType: "admissional",
      docExamDate: "2026-10-20",
      ...overrides,
    });
    await expect(
      registerSignedAso(staff, exam.id, external(), pdf()),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(
        /Trabalho em altura \(NR-35 35\.4\.4\.1\).*não consta/,
      ),
    });
    expect(
      await admin`select id from aso_signed_documents where health_exam_id=${exam.id}`,
    ).toHaveLength(0);
    expect(putSignedAsoObject).not.toHaveBeenCalled();

    // REST multipart, como a tela envia: docAptitude_<atividade> = fit/unfit.
    const form = new FormData();
    for (const [key, value] of Object.entries(
      external({ docAptitude_height_work: "unfit" }),
    ))
      form.set(key, value);
    form.set("file", pdf());
    const response = await POST_SIGNED(
      new NextRequest("http://localhost/api/v1/health-exams", {
        method: "POST",
        body: form,
        headers: {
          "x-dev-tenant": staff.tenantId,
          "x-dev-user": staff.userId,
          "x-dev-role": staff.role,
        },
      }),
      params(exam.id),
    );
    expect(response.status).toBe(201);
    const created = await response.json();
    expect(created).toMatchObject({
      externalStatus: "conferred",
      effective: true,
      docFacts: {
        specificAptitudes: [{ activityCode: "height_work", result: "unfit" }],
      },
    });
    expect(
      await admin`select doc_specific_aptitudes from aso_signed_documents where id=${created.id}`,
    ).toEqual([
      { doc_specific_aptitudes: [{ activityCode: "height_work", result: "unfit" }] },
    ]);
  });

  it("nova versão do plano não perde a atividade crítica: aprovação recusada até copiar ou retirar com motivo", async () => {
    await approvedPlan(["height_work"]);
    // v2 sem a atividade: 422, a exigência não some em silêncio.
    const v2 = await draftPlan();
    expect((await getPlan(staff, v2.id)).previousCriticalActivities).toEqual([
      expect.objectContaining({ activityCode: "height_work", state: "pending" }),
    ]);
    await expect(
      approve(coordinator, v2.id, { note: "Aprovação fictícia." }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/Trabalho em altura \(GES A · todas as funções\)/),
    });
    // Copiar: só a coordenadora (REST 403 para a equipe), 201 com a atividade e o GES de origem.
    expect((await COPY_PREVIOUS(jsonReq(staff, "POST"), params(v2.id))).status).toBe(403);
    const copied = await COPY_PREVIOUS(jsonReq(coordinator, "POST"), params(v2.id));
    expect(copied.status).toBe(201);
    expect(await copied.json()).toMatchObject({
      copied: [{ activityCode: "height_work", exposureGroup: "GES A", gesId: I.gesA }],
    });
    expect((await copyPreviousCriticalActivities(coordinator, v2.id)).copied).toEqual([]);
    expect((await getPlan(staff, v2.id)).previousCriticalActivities).toEqual([
      expect.objectContaining({ state: "carried" }),
    ]);
    await approve(coordinator, v2.id, { note: "Aprovação fictícia." });

    // v3: retirada com motivo libera a aprovação e fica no histórico do plano.
    const v3 = await draftPlan();
    const withdrawal = {
      exposureGroup: "GES A",
      activityCode: "height_work",
      reason: "Atividade em altura terceirizada desde 2026-11.",
    };
    await expect(
      withdrawPreviousCriticalActivity(staff, v3.id, withdrawal),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(
      (
        await WITHDRAW_PREVIOUS(
          jsonReq(coordinator, "POST", { ...withdrawal, reason: "" }),
          params(v3.id),
        )
      ).status,
    ).toBe(422);
    const withdrawn = await WITHDRAW_PREVIOUS(
      jsonReq(coordinator, "POST", withdrawal),
      params(v3.id),
    );
    expect(withdrawn.status).toBe(201);
    await expect(
      withdrawPreviousCriticalActivity(coordinator, v3.id, withdrawal),
    ).rejects.toMatchObject({ code: "DUPLICATE" });
    const detail = await getPlan(staff, v3.id);
    expect(detail.previousCriticalActivities).toEqual([
      expect.objectContaining({ state: "withdrawn", reason: withdrawal.reason }),
    ]);
    expect(
      detail.events.find((e) => e.event === "critical_activity_withdrawn"),
    ).toMatchObject({ actor: "coord", details: expect.objectContaining(withdrawal) });
    await approve(coordinator, v3.id, { note: "Aprovação fictícia." });
    expect((await getPlan(staff, v3.id)).criticalActivities).toEqual([]);
  });

  it("Q-09: a aprovação trava o plano e confere as atividades críticas depois da trava", async () => {
    await approvedPlan(["height_work"]);
    const v2 = await draftPlan();
    await copyPreviousCriticalActivities(coordinator, v2.id);
    // Remoção concorrente da atividade levada (trava do plano + DELETE, confirmados depois de a
    // aprovação começar). Antes, a aprovação lia as atividades sem trava e aprovava sem a
    // "retirada com motivo"; agora espera a trava e vê a remoção.
    let settled = false;
    let approval: Promise<unknown> = Promise.resolve();
    await admin.begin(async (tx) => {
      await tx`select 1 from medical_exam_plans where id = ${v2.id} for update`;
      await tx`delete from medical_exam_plan_critical_activities where plan_id = ${v2.id}`;
      approval = approve(coordinator, v2.id, { note: "Aprovação fictícia." }).finally(
        () => {
          settled = true;
        },
      );
      approval.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 800));
      expect(settled).toBe(false);
    });
    await expect(approval).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/Trabalho em altura/),
    });
    expect((await getPlan(staff, v2.id)).status).toBe("draft");
  });

  it("aptidão retirada depois do ASO assinado ou troca de examinador: assinado fica desatualizado", async () => {
    await approvedPlan();
    const signFor = async (examId: string) => {
      await addProcedure(staff, examId, { code: "0281", performedAt: "2026-10-18" });
      await putSpecificAptitudes(examiner, examId, {
        aptitudes: [{ activityCode: "height_work", result: "fit" }],
      });
      const preview = await generateDocument(staff, examId);
      return registerSignedAso(
        examiner,
        examId,
        {
          origin: "examiner",
          previewDocumentId: preview.id,
          signatureMethod: "icp_brasil",
          verificationReference: "Verificador ITI, relatório fictício 020",
          signerName: "Dr. Examinador Fictício",
          signerRegistration: "71002",
          signerUf: "MA",
          conclusion: "fit",
          signedOn: "2026-10-21",
        },
        pdf(),
      );
    };
    const state = async (examId: string, id: string) =>
      (await listSignedAsos(staff, examId)).find((d) => d.id === id)!;

    // Retirada: a conferência passa a bloquear (aptidão exigida ausente), e ainda assim o
    // assinado fica desatualizado (antes: "não comparável").
    const exam = await newExam();
    const signed = await signFor(exam.id);
    expect(await state(exam.id, signed.id)).toMatchObject({ outdated: false });
    await putSpecificAptitudes(examiner, exam.id, { aptitudes: [] });
    expect(await blocking(exam.id)).toContain("specific_aptitude_missing_height_work");
    expect(await state(exam.id, signed.id)).toMatchObject({
      outdated: true,
      outdatedComparable: true,
    });

    // Troca de examinador (A → B): as aptidões de A deixam de contar → desatualizado.
    const exam2 = await newExam({ performedAt: "2026-10-19" });
    const signed2 = await signFor(exam2.id);
    await admin`update health_exams set doctor_id=${OTHER_DOCTOR} where id=${exam2.id}`;
    expect(await state(exam2.id, signed2.id)).toMatchObject({
      outdated: true,
      outdatedComparable: true,
    });
    // Volta para A (A → B → A): a aptidão antiga continua sem valer até A registrar de novo.
    await admin`update health_exams set doctor_id=${EXAMINER} where id=${exam2.id}`;
    expect((await getSpecificAptitudes(staff, exam2.id)).aptitudes).toEqual([
      expect.objectContaining({ activityCode: "height_work", byCurrentExaminer: false }),
    ]);
    expect(await blocking(exam2.id)).toContain("specific_aptitude_missing_height_work");
    expect(await state(exam2.id, signed2.id)).toMatchObject({ outdated: true });
    await putSpecificAptitudes(examiner, exam2.id, {
      aptitudes: [{ activityCode: "height_work", result: "fit" }],
    });
    expect((await getSpecificAptitudes(staff, exam2.id)).aptitudes).toEqual([
      expect.objectContaining({ byCurrentExaminer: true }),
    ]);
    expect(await blocking(exam2.id)).not.toContain(
      "specific_aptitude_missing_height_work",
    );

    // Histórico só de inclusão: registro, mudança, retirada e trocas de examinador.
    const events =
      await admin`select kind, result_before, result_after, medico_before, medico_after, actor
      from health_exam_specific_aptitude_events where health_exam_id in (${exam.id}, ${exam2.id})
      order by occurred_at, id`;
    expect(events.filter((e) => e.kind === "withdrawn")).toEqual([
      expect.objectContaining({ result_before: "fit", actor: "examiner" }),
    ]);
    expect(events.filter((e) => e.kind === "examiner_changed")).toEqual([
      expect.objectContaining({ medico_before: EXAMINER, medico_after: OTHER_DOCTOR }),
      expect.objectContaining({ medico_before: OTHER_DOCTOR, medico_after: EXAMINER }),
    ]);
    expect(events.filter((e) => e.kind === "changed")).toEqual([
      expect.objectContaining({
        result_before: "fit",
        result_after: "fit",
        actor: "examiner",
      }),
    ]);
    expect(events.filter((e) => e.kind === "recorded")).toHaveLength(2);
    // O app_runtime só lê o histórico.
    await expect(
      asRuntime(
        "examiner",
        (tx) =>
          tx`insert into health_exam_specific_aptitude_events (org_id, company_id, health_exam_id, kind)
           values ('org_a', ${I.companyA}, ${exam.id}, 'recorded')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asRuntime(
        "examiner",
        (tx) =>
          tx`delete from health_exam_specific_aptitude_events where health_exam_id=${exam.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("autoria e hora da aptidão fixadas pelo banco; exame excluído leva as aptidões e o histórico", async () => {
    await approvedPlan();
    const exam = await newExam();
    await asRuntime(
      "examiner",
      (tx) =>
        tx`insert into health_exam_specific_aptitudes (org_id, company_id, health_exam_id, activity_code, result, recorded_by, recorded_by_medico_id, recorded_at)
         values ('org_a', ${I.companyA}, ${exam.id}, 'height_work', 'fit', 'someone-else', ${EXAMINER}, '2000-01-01')`,
    );
    const [row] =
      await admin`select recorded_by, recorded_at from health_exam_specific_aptitudes where health_exam_id=${exam.id}`;
    expect(row.recorded_by).toBe("examiner");
    expect(new Date(row.recorded_at).getFullYear()).toBeGreaterThan(2000);
    await asRuntime(
      "examiner",
      (tx) =>
        tx`update health_exam_specific_aptitudes set recorded_at='2000-01-01', recorded_by='someone-else' where health_exam_id=${exam.id}`,
    );
    const [after] =
      await admin`select recorded_by, recorded_at from health_exam_specific_aptitudes where health_exam_id=${exam.id}`;
    expect(after.recorded_by).toBe("examiner");
    expect(new Date(after.recorded_at).getFullYear()).toBeGreaterThan(2000);

    // NOB-110 (F2a): o exame não é apagado (antes a cascata levava aptidões e eventos); a anulação
    // preserva aptidões e histórico (FK RESTRICT, 0108).
    await expect(
      annulHealthExam(staff, exam.id, "Exame registrado para o trabalhador errado."),
    ).resolves.toMatchObject({ action: "annulled" });
    expect(
      (
        await admin`select id from health_exam_specific_aptitude_events where health_exam_id=${exam.id}`
      ).length,
    ).toBeGreaterThan(0);
    expect(
      (
        await admin`select id from health_exam_specific_aptitudes where health_exam_id=${exam.id}`
      ).length,
    ).toBeGreaterThan(0);
  });

  it("fluxo B: plano com atividade crítica e trabalhador sem GES → 422", async () => {
    await approvedPlan();
    await admin`update employees set ges_id=null where id=${I.employeeA}`;
    const exam = await newExam({ doctorId: EXTERNAL_EXAMINER, examType: "admissional" });
    await expect(
      registerSignedAso(
        staff,
        exam.id,
        {
          origin: "external_clinic",
          signatureMethod: "handwritten",
          verificationReference: "Original físico na pasta fictícia 20",
          signerName: "Dra. Clínica Externa Fictícia",
          signerRegistration: "88001",
          signerUf: "PI",
          conclusion: "fit",
          signedOn: "2026-10-21",
          docWorkerName: "Func A",
          docWorkerCpf: "123.456.789-01",
          docCompanyCnpj: "11.222.333/0001-81",
          docExamType: "admissional",
          docExamDate: "2026-10-20",
          docAptitude_height_work: "fit",
        },
        pdf(),
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/sem GES/),
    });
    expect(putSignedAsoObject).not.toHaveBeenCalled();
  });
});
