/**
 * Tela do ASO (NOB-152): com bloqueio na conferência não oferece a prévia; sem bloqueio oferece;
 * a última versão aparece com aviso de prévia, conclusão e assinatura pendente; o ASO assinado
 * (NOB-163) aparece com vigente, substituído, conferência e motivo. Fictício.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";

import AsoPage from "@/app/(protected)/health-exams/[id]/aso/page";
import { S2220Panel } from "@/app/(protected)/health-exams/[id]/aso/s2220-controls";
import {
  asoChecklist,
  asoReadiness,
  composeAso,
  plannedComplementaryStatus,
  type AsoFacts,
} from "@/shared/domains/medicine/aso";
import { getHealthExamAction } from "@/shared/server/actions/pgr/health-exams";
import {
  canActAsPcmsoCoordinatorAction,
  canInterpretProcedureResultsAction,
  canRecordSpecificAptitudesAction,
  canReleaseExternalAsoAction,
  getAsoDocumentAction,
  getSpecificAptitudesAction,
  getAsoReadinessAction,
  listAsoDocumentsAction,
  listAsoDeliveriesAction,
  listExamProceduresAction,
  listSignedAsosAction,
} from "@/shared/server/actions/medicine/aso";
import {
  generateS2220FromSignedAsoAction,
  getS2220ForSignedAsoAction,
} from "@/shared/server/actions/esocial/s2220";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn().mockResolvedValue({ role: "collaborator" }),
}));
jest.mock("@/shared/server/actions/pgr/health-exams", () => ({
  getHealthExamAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/esocial/s2220", () => ({
  getS2220ForSignedAsoAction: jest.fn().mockResolvedValue({ ok: true, data: null }),
  generateS2220FromSignedAsoAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/medicine/aso", () => ({
  getAsoReadinessAction: jest.fn(),
  listExamProceduresAction: jest.fn(),
  listAsoDocumentsAction: jest.fn(),
  listExaminerConclusionsAction: jest.fn().mockResolvedValue({ ok: true, data: [] }),
  getAsoDocumentAction: jest.fn(),
  addExamProcedureAction: jest.fn(),
  removeExamProcedureAction: jest.fn(),
  generateAsoDocumentAction: jest.fn(),
  listSignedAsosAction: jest.fn(),
  registerSignedAsoAction: jest.fn(),
  getSignedAsoDownloadAction: jest.fn(),
  listAsoDeliveriesAction: jest.fn(),
  registerAsoDeliveryAction: jest.fn(),
  voidAsoDeliveryAction: jest.fn(),
  reviewAsoDeliveryEvidenceAction: jest.fn(),
  getAsoDeliveryEvidenceAction: jest.fn(),
  listProcedureWaiversAction: jest.fn().mockResolvedValue({ ok: true, data: [] }),
  recordProcedureWaiverAction: jest.fn(),
  revokeProcedureWaiverAction: jest.fn(),
  listProcedureReusesAction: jest.fn().mockResolvedValue({ ok: true, data: [] }),
  recordProcedureReuseAction: jest.fn(),
  revokeProcedureReuseAction: jest.fn(),
  canActAsPcmsoCoordinatorAction: jest.fn().mockResolvedValue({ ok: true, data: false }),
  setExamProcedureResultStatusAction: jest.fn(),
  getExternalConferenceExamAction: jest.fn().mockResolvedValue({ ok: true, data: null }),
  canReleaseExternalAsoAction: jest.fn().mockResolvedValue({ ok: true, data: null }),
  canInterpretProcedureResultsAction: jest
    .fn()
    .mockResolvedValue({ ok: true, data: false }),
  previewExternalConferenceAction: jest.fn(),
  recordExternalReleaseAction: jest.fn(),
  revokeExternalReleaseAction: jest.fn(),
  getSpecificAptitudesAction: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { aptitudes: [], requiredActivities: [] } }),
  canRecordSpecificAptitudesAction: jest
    .fn()
    .mockResolvedValue({ ok: true, data: false }),
  putSpecificAptitudesAction: jest.fn(),
}));

const EXAM = "e1111111-1111-4111-8111-111111111111";
const content = composeAso({
  exam: {
    examType: "periodic",
    performedAt: "2026-10-20",
    aptitude: "fit",
    clinicalExamModality: "in_person",
    companyId: "c1",
  },
  examinerConclusion: null,
  employee: {
    fullName: "Pessoa Fictícia",
    cpf: "00000000191",
    companyId: "c1",
    jobRole: "Soldador",
    gesId: "g1",
    gesName: "Produção",
  },
  company: { razaoSocial: "Empresa Fictícia", cnpj: "11222333000181" },
  examiner: {
    name: "Dr. Examinador",
    profession: "physician",
    registration: "CRM 1/MA",
    registrationUf: "MA",
  },
  coordinator: null,
  risks: {
    validated: [{ description: "Ruído", agentType: "physical" }],
    pending: 0,
    usableSources: 1,
  },
  procedures: [
    { procedureCode: "0281", otherDescription: null, performedAt: "2026-10-18" },
  ],
  plannedProcedures: null,
  riskAbsence: null,
});
const DOC = {
  id: "d1",
  version: 1,
  generatedAt: "2026-11-02T10:00:00.000Z",
  contentSha256: "b".repeat(64),
};

beforeEach(() => {
  jest.clearAllMocks();
  (getHealthExamAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: { id: EXAM, examType: "periodic", performedAt: "2026-10-20", notes: "sigilo" },
  });
  (listExamProceduresAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
  (listSignedAsosAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
  (listAsoDeliveriesAction as jest.Mock).mockResolvedValue({
    ok: true,
    data: {
      currentSignedDocumentId: null,
      summary: {
        state: "none",
        physicalCopyPending: false,
        previousVersionDelivered: false,
      },
      deliveries: [],
    },
  });
});

const SIGNED_FOR_LOAD_ERROR = {
  id: "s1",
  origin: "external_clinic",
  previewDocumentId: null,
  signatureMethod: "handwritten",
  signerName: "Dra. Clínica Fictícia",
  signerRegistration: "88001",
  signerUf: "PI",
  conclusion: "fit",
  signedOn: "2026-10-21",
  fileSha256: "c".repeat(64),
  sizeBytes: 10,
  registeredBy: "staff",
  registeredAt: "2026-10-22T10:00:00.000Z",
  verificationReference: "Original na pasta 1",
  replacesId: null,
  replaceReason: null,
  replacedById: null,
};

async function renderPage() {
  render(await AsoPage({ params: Promise.resolve({ id: EXAM }) }));
}

describe("AsoPage", () => {
  it("com bloqueio, não oferece a prévia e mostra o item pendente", async () => {
    const items = [
      {
        code: "examiner_missing",
        item: "e" as const,
        severity: "blocking" as const,
        message: "Médico examinador não informado no exame.",
        reference: "MED-01",
      },
    ];
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items, checklist: asoChecklist(items) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    await renderPage();
    expect(screen.getByRole("status")).toHaveTextContent(
      "A prévia não pode ser gerada: 1",
    );
    expect(screen.getByText(/Bloqueia: Médico examinador/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Gerar prévia do ASO" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("sigilo")).not.toBeInTheDocument();
  });

  it("sem bloqueio, oferece gerar e mostra a última prévia com aviso e assinatura pendente", async () => {
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [DOC] });
    (getAsoDocumentAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { ...DOC, content },
    });
    await renderPage();
    expect(
      screen.getByRole("button", { name: "Gerar prévia do ASO" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(/PRÉVIA/);
    expect(
      within(screen.getByRole("article")).getByText(/Apto para a função/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Assinatura do médico examinador pendente/),
    ).toBeInTheDocument();
    expect(screen.getByText(`SHA-256 ${"b".repeat(64)}`)).toBeInTheDocument();
    expect(screen.queryByText("sigilo")).not.toBeInTheDocument();
  });

  it("ASO assinado: sem registro avisa que não há ASO oficial e oferece o registro", async () => {
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    await renderPage();
    expect(screen.getByText(/Nenhum ASO assinado registrado/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Registrar ASO assinado" }),
    ).toBeInTheDocument();
  });

  it("ASO assinado com substituição: vigente, substituído, conferência e motivo", async () => {
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    const signed = {
      origin: "external_clinic",
      previewDocumentId: null,
      signatureMethod: "handwritten",
      signerName: "Dra. Clínica Fictícia",
      signerRegistration: "88001",
      signerUf: "PI",
      conclusion: "fit",
      signedOn: "2026-10-21",
      fileSha256: "c".repeat(64),
      sizeBytes: 10,
      registeredBy: "staff",
      registeredAt: "2026-10-22T10:00:00.000Z",
    };
    (listSignedAsosAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [
        {
          ...signed,
          id: "s1",
          verificationReference: "Original na pasta 1",
          replacesId: null,
          replaceReason: null,
          replacedById: "s2",
        },
        {
          ...signed,
          id: "s2",
          verificationReference: "Original na pasta 2",
          replacesId: "s1",
          replaceReason: "Data corrigida pela clínica.",
          replacedById: null,
        },
      ],
    });
    await renderPage();
    // F8 · M3: estado da versão pelo vocabulário único (§7.3).
    expect(screen.getByTestId("aso-signed-state-s2")).toHaveAttribute(
      "data-document-state",
      "available",
    );
    expect(screen.getByTestId("aso-signed-state-s1")).toHaveAttribute(
      "data-document-state",
      "superseded",
    );
    expect(
      screen.getByRole("img", { name: /^Estado do ASO assinado: Disponível\./ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Vigente/)).not.toBeInTheDocument();
    expect(screen.getByText(/Conferência: Original na pasta 2/)).toBeInTheDocument();
    expect(screen.getByText(/Motivo: Data corrigida pela clínica/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Registrar substituição" }),
    ).toBeInTheDocument();
  });
  it("F2b: sem registro clínico do examinador, a conferência mostra a pendência com o atalho e o registro do fluxo A fica indisponível", async () => {
    const items = [
      {
        code: "examiner_clinical_record_missing",
        item: "g" as const,
        severity: "warning" as const,
        message: "O médico examinador ainda não registrou o atendimento.",
        reference: "NR-7 7.6.1; CEM art. 87",
      },
    ];
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items, checklist: asoChecklist(items) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [DOC] });
    (getAsoDocumentAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { ...DOC, content },
    });
    await renderPage();
    expect(
      screen.getByRole("heading", { name: /Registro clínico do atendimento/ }),
    ).toBeInTheDocument();
    const shortcut = screen.getByRole("link", {
      name: "Abrir o prontuário para registrar o atendimento",
    });
    expect(shortcut).toHaveAttribute("href", `/health-exams/${EXAM}/clinical-record`);
    // A prévia continua oferecida (só aviso).
    expect(screen.getByRole("button", { name: /Gerar/ })).toBeInTheDocument();
    // Fluxo A escolhido: motivo, atalho e envio indisponível.
    fireEvent.change(screen.getByLabelText(/Origem do documento assinado/), {
      target: { value: "examiner" },
    });
    expect(
      screen.getByRole("link", { name: "Abrir o prontuário do exame" }),
    ).toHaveAttribute("href", `/health-exams/${EXAM}/clinical-record`);
    expect(screen.getByRole("button", { name: "Registrar ASO assinado" })).toBeDisabled();
    // Fluxo B não depende do prontuário da plataforma.
    fireEvent.change(screen.getByLabelText(/Origem do documento assinado/), {
      target: { value: "external_clinic" },
    });
    expect(screen.getByRole("button", { name: "Registrar ASO assinado" })).toBeEnabled();
  });

  it("F2b: selo do registro clínico por ASO assinado; legado ausente em âmbar, nunca como erro", async () => {
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    const signed = {
      ...SIGNED_FOR_LOAD_ERROR,
      origin: "examiner",
      previewDocumentId: "d1",
      signatureMethod: "icp_brasil",
    };
    (listSignedAsosAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [
        { ...signed, id: "s1", replacedById: "s2", clinicalRecordStatus: "missing" },
        {
          ...signed,
          id: "s2",
          replacesId: "s1",
          replaceReason: "Correção fictícia.",
          clinicalRecordStatus: "present",
        },
      ],
    });
    await renderPage();
    const legacy = screen.getByText("Registro clínico: ausente (legado)");
    expect(legacy).toHaveClass("text-amber-900");
    expect(legacy.closest("[role=alert]")).toBeNull();
    expect(screen.getByText("Registro clínico: presente")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Registro clínico do atendimento/ }),
    ).not.toBeInTheDocument();
  });

  it("S-2220 (NOB-140): ASO vigente oferece gerar sem transmissão, pede a ordem da audiometria e mostra o evento atual", async () => {
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (listExamProceduresAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [
        {
          id: "p0281",
          procedureCode: "0281",
          otherDescription: null,
          performedAt: "2026-10-18",
          resultStatus: "available",
          resultInterpretation: null,
        },
      ],
    });
    (listSignedAsosAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [
        {
          id: "s1",
          origin: "external_clinic",
          previewDocumentId: null,
          signatureMethod: "handwritten",
          verificationReference: "Original na pasta 1",
          signerName: "Dra. Clínica Fictícia",
          signerRegistration: "88001",
          signerUf: "PI",
          conclusion: "fit",
          signedOn: "2026-10-21",
          fileSha256: "c".repeat(64),
          sizeBytes: 10,
          replacesId: null,
          replaceReason: null,
          registeredBy: "staff",
          registeredAt: "2026-10-22T10:00:00.000Z",
          replacedById: null,
        },
      ],
    });
    (getS2220ForSignedAsoAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        eventId: "ev1",
        status: "draft",
        xml: "<eSocial/>",
        createdAt: "2026-12-10T10:00:00.000Z",
        updatedAt: "2026-12-10T10:00:00.000Z",
      },
    });
    (generateS2220FromSignedAsoAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { xml: "<eSocial/>", schemaVersion: "S-1.3", problems: [], eventId: "ev1" },
    });
    await renderPage();
    expect(getS2220ForSignedAsoAction).toHaveBeenCalledWith(EXAM, "s1");
    // Mostra o que está gravado (validado na geração), sem revalidar no XSD a cada render.
    expect(screen.getByText(/Evento atual: Rascunho/)).toHaveTextContent(
      /validado no XSD na geração/,
    );
    const order = screen.getByLabelText(/Audiometria de 18\/10\/2026: ordem do exame/);
    fireEvent.change(order, { target: { value: "initial" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Gerar S-2220 (sem transmissão)" }),
    );
    await screen.findByText(/Rascunho gravado e válido/);
    expect(generateS2220FromSignedAsoAction).toHaveBeenCalledWith(EXAM, "s1", {
      audiometryOrders: [{ procedureId: "p0281", order: "initial" }],
    });
  });
  it("ASO assinado vigente divergente do exame (MED-11): aviso de substituição; sem divergência, sem aviso", async () => {
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    const signed = {
      id: "s1",
      origin: "examiner",
      previewDocumentId: "d1",
      signatureMethod: "icp_brasil",
      verificationReference: "Verificador ITI 001",
      signerName: "Dr. Examinador",
      signerRegistration: "1",
      signerUf: "MA",
      conclusion: "unfit",
      signedOn: "2026-10-21",
      fileSha256: "c".repeat(64),
      sizeBytes: 10,
      replacesId: null,
      replaceReason: null,
      registeredBy: "examiner",
      registeredAt: "2026-10-22T10:00:00.000Z",
      replacedById: null,
    };
    const warning = /Os dados do exame mudaram depois do ASO assinado vigente/;
    (listSignedAsosAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [{ ...signed, outdated: true }],
    });
    const { unmount } = render(await AsoPage({ params: Promise.resolve({ id: EXAM }) }));
    expect(screen.getByText(warning)).toHaveTextContent(
      "Gere nova prévia, colha a assinatura e registre a substituição.",
    );
    unmount();

    (listSignedAsosAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [{ ...signed, outdated: false }],
    });
    await renderPage();
    expect(
      screen.getByRole("img", { name: /^Estado do ASO assinado: Disponível\./ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it("entrega: sem ASO assinado não oferece registro; com ASO, mostra a situação, avisos e histórico", async () => {
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    await renderPage();
    expect(screen.getByText(/a prévia não é entregue como ASO/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/O que registrar/)).not.toBeInTheDocument();
  });

  it("entrega com ASO vigente: situação registrada, via física pendente e versão substituída no histórico", async () => {
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    const signed = {
      origin: "external_clinic",
      previewDocumentId: null,
      signatureMethod: "handwritten",
      verificationReference: "Original na pasta 1",
      signerName: "Dra. Clínica Fictícia",
      signerRegistration: "88001",
      signerUf: "PI",
      conclusion: "fit",
      signedOn: "2026-10-21",
      fileSha256: "c".repeat(64),
      sizeBytes: 10,
      replaceReason: null,
      registeredBy: "staff",
      registeredAt: "2026-10-22T10:00:00.000Z",
    };
    (listSignedAsosAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [
        { ...signed, id: "s1", replacesId: null, replacedById: "s2" },
        {
          ...signed,
          id: "s2",
          replacesId: "s1",
          replaceReason: "Data corrigida pela clínica.",
          replacedById: null,
        },
      ],
    });
    const event = {
      channelDescription: null,
      evidenceKind: null,
      evidenceSha256: null,
      hasEvidence: false,
      voidsId: null,
      voidReason: null,
    };
    (listAsoDeliveriesAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        currentSignedDocumentId: "s2",
        summary: {
          state: "registered",
          physicalCopyPending: true,
          previousVersionDelivered: false,
        },
        deliveries: [
          {
            ...event,
            id: "d1",
            signedDocumentId: "s1",
            kind: "made_available",
            method: "physical_copy",
            occurredAt: "2026-10-22T13:00:00.000Z",
            evidenceReference: "Recibo da versão 1",
          },
          {
            ...event,
            id: "d2",
            signedDocumentId: "s2",
            kind: "physical_copy_requested",
            method: null,
            occurredAt: "2026-10-23T11:00:00.000Z",
            evidenceReference: null,
          },
        ],
      },
    });
    await renderPage();
    expect(screen.getByText("Entrega registrada, sem comprovante")).toBeInTheDocument();
    expect(screen.getByText(/pediu a via física/)).toBeInTheDocument();
    expect(screen.getByText(/versão substituída/)).toBeInTheDocument();
    expect(screen.getByText(/Evidência: Recibo da versão 1/)).toBeInTheDocument();
    expect(screen.queryByText(/Recebimento confirmado/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/O que registrar/)).toBeInTheDocument();
  });
  it("conferência do comprovante (NOB-167): pendente oferece a ação; conferido mostra resultado, método e revisor", async () => {
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    const signed = {
      id: "s1",
      origin: "external_clinic",
      previewDocumentId: null,
      signatureMethod: "handwritten",
      verificationReference: "Original na pasta 1",
      signerName: "Dra. Clínica Fictícia",
      signerRegistration: "88001",
      signerUf: "PI",
      conclusion: "fit",
      signedOn: "2026-10-21",
      fileSha256: "c".repeat(64),
      sizeBytes: 10,
      replacesId: null,
      replaceReason: null,
      registeredBy: "staff",
      registeredAt: "2026-10-22T10:00:00.000Z",
      replacedById: null,
    };
    (listSignedAsosAction as jest.Mock).mockResolvedValue({ ok: true, data: [signed] });
    const base = {
      signedDocumentId: "s1",
      channelDescription: null,
      voidsId: null,
      voidReason: null,
      reviewsId: null,
      reviewMethod: null,
      reviewResult: null,
      reviewReference: null,
      recordedBy: "staff",
    };
    (listAsoDeliveriesAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        currentSignedDocumentId: "s1",
        summary: {
          state: "evidence_checked",
          physicalCopyPending: false,
          previousVersionDelivered: false,
        },
        deliveries: [
          {
            ...base,
            id: "d1",
            kind: "made_available",
            method: "physical_copy",
            occurredAt: "2026-10-22T13:00:00.000Z",
            evidenceReference: "Recibo 1",
            evidenceKind: "signed_receipt",
            evidenceSha256: "e".repeat(64),
            hasEvidence: true,
          },
          {
            ...base,
            id: "d2",
            kind: "made_available",
            method: "physical_copy",
            occurredAt: "2026-10-23T13:00:00.000Z",
            evidenceReference: "Recibo 2",
            evidenceKind: "signed_receipt",
            evidenceSha256: "f".repeat(64),
            hasEvidence: true,
          },
          {
            ...base,
            id: "r1",
            kind: "evidence_reviewed",
            method: null,
            occurredAt: "2026-10-23T14:00:00.000Z",
            evidenceReference: null,
            evidenceKind: null,
            evidenceSha256: null,
            hasEvidence: false,
            reviewsId: "d1",
            reviewMethod: "documentary",
            reviewResult: "confirmed",
            reviewReference: "Nome e CPF conferidos",
            recordedBy: "revisora",
          },
        ],
      },
    });
    await renderPage();
    expect(screen.getByText(/Comprovante conferido documentalmente/)).toBeInTheDocument();
    expect(screen.getByText(/Conferência do comprovante: Conferido/)).toBeInTheDocument();
    expect(
      screen.getByText(/Nome e CPF conferidos · revisor revisora/),
    ).toBeInTheDocument();
    // Só o comprovante ainda não conferido oferece a ação.
    expect(screen.getAllByRole("button", { name: "Conferir comprovante" })).toHaveLength(
      1,
    );
    expect(screen.getAllByText("Comprovante aguardando conferência.")).toHaveLength(1);
  });

  it("falha de leitura não vira lista vazia: avisa a falha e não afirma que o exame não tem ASO oficial", async () => {
    const fail = { ok: false, error: { code: "UNKNOWN", message: "Erro inesperado." } };
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue(fail);
    (listExamProceduresAction as jest.Mock).mockResolvedValue(fail);
    (listSignedAsosAction as jest.Mock).mockResolvedValue(fail);
    (listAsoDeliveriesAction as jest.Mock).mockResolvedValue(fail);
    await renderPage();
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent);
    expect(alerts).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Não foi possível carregar os exames complementares/),
        expect.stringMatching(/Não foi possível carregar as prévias/),
        expect.stringMatching(/Não foi possível carregar os ASOs assinados/),
        expect.stringMatching(/Não foi possível carregar as entregas/),
      ]),
    );
    expect(screen.queryByText(/Nenhum ASO assinado registrado/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Registre o ASO assinado antes/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Registrar ASO assinado" }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Tentar novamente" })[0]).toHaveAttribute(
      "href",
      `/health-exams/${EXAM}/aso`,
    );
  });

  it("falha só nas entregas, com ASO vigente: avisa a falha sem oferecer novo registro às cegas", async () => {
    (getAsoReadinessAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], checklist: asoChecklist([]) },
    });
    (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    (listSignedAsosAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: [SIGNED_FOR_LOAD_ERROR],
    });
    (listAsoDeliveriesAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "UNKNOWN", message: "Erro inesperado." },
    });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Não foi possível carregar as entregas/,
    );
    expect(screen.queryByText(/Registre o ASO assinado antes/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar" })).not.toBeInTheDocument();
  });
  describe("NOB-110: prévias v3/v4, PDF e complementares previstos", () => {
    const ready = () =>
      (getAsoReadinessAction as jest.Mock).mockResolvedValue({
        ok: true,
        data: { items: [], checklist: asoChecklist([]), planned: null },
      });

    it("prévia v3 arquivada (sem grupos, RQE e modalidade) aparece como antes", async () => {
      ready();
      const v3 = {
        ...content,
        schemaVersion: 3,
        riskGroups: undefined,
        company: { razaoSocial: "Empresa Fictícia", cnpj: "11222333000181" },
        procedures: {
          clinical: { performedAt: "2026-10-20" },
          complementary: [
            {
              procedureCode: "0281",
              description: "Audiometria",
              performedAt: "2026-10-18",
            },
          ],
        },
        examiner: { ...content.examiner, rqe: undefined },
      };
      (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [DOC] });
      (getAsoDocumentAction as jest.Mock).mockResolvedValue({
        ok: true,
        data: { ...DOC, content: v3 },
      });
      await renderPage();
      const article = within(screen.getByRole("article"));
      expect(article.getByText("Ruído")).toBeInTheDocument();
      expect(article.getByText("Exame clínico — 2026-10-20")).toBeInTheDocument();
      expect(article.queryByText(/· RQE/)).not.toBeInTheDocument();
      // Cada versão arquivada tem o PDF da prévia.
      expect(screen.getByRole("link", { name: "Baixar PDF da prévia" })).toHaveAttribute(
        "href",
        `/api/v1/health-exams/${EXAM}/aso-documents/d1/pdf`,
      );
    });

    it("prévia v4: riscos agrupados (psicossociais com ergonômicos), RQE e modalidade", async () => {
      ready();
      const v4 = composeAso({
        exam: {
          examType: "periodic",
          performedAt: "2026-10-20",
          aptitude: "fit",
          companyId: "c1",
          clinicalExamModality: "in_person",
        },
        examinerConclusion: null,
        employee: {
          fullName: "Pessoa Fictícia",
          cpf: "00000000191",
          companyId: "c1",
          jobRole: "Soldador",
          gesId: "g1",
          gesName: "Produção",
        },
        company: { razaoSocial: "Empresa Fictícia", cnpj: "11222333000181" },
        examiner: {
          name: "Dr. Examinador",
          profession: "physician",
          registration: "CRM 1/MA",
          registrationUf: "MA",
          rqe: "4321",
        },
        coordinator: null,
        risks: {
          validated: [
            { description: "Postura", agentType: "ergonomic" },
            { description: "Metas abusivas", agentType: "psychosocial" },
          ],
          pending: 0,
          usableSources: 1,
        },
        procedures: [],
        plannedProcedures: null,
        riskAbsence: null,
      });
      (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [DOC] });
      (getAsoDocumentAction as jest.Mock).mockResolvedValue({
        ok: true,
        data: { ...DOC, content: v4 },
      });
      await renderPage();
      const article = within(screen.getByRole("article"));
      expect(article.getByText("Ergonômicos e psicossociais:")).toBeInTheDocument();
      expect(article.getByText(/Postura; Metas abusivas/)).toBeInTheDocument();
      expect(article.getByText(/RQE 4321/)).toBeInTheDocument();
      expect(article.getByText(/Exame clínico \(Presencial\)/)).toBeInTheDocument();
    });

    describe("aptidões específicas (NR-7 7.5.19.2)", () => {
      const requiring = () =>
        (getAsoReadinessAction as jest.Mock).mockResolvedValue({
          ok: true,
          data: {
            items: [],
            checklist: asoChecklist([]),
            planned: null,
            requiredSpecificActivities: ["height_work"],
          },
        });

      it("examinador vê o formulário com a atividade exigida; a equipe só lê", async () => {
        requiring();
        (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
        (canRecordSpecificAptitudesAction as jest.Mock).mockResolvedValueOnce({
          ok: true,
          data: true,
        });
        await renderPage();
        expect(
          screen.getByText("Exigidas pelo plano: Trabalho em altura (NR-35 35.4.4.1)"),
        ).toBeInTheDocument();
        expect(
          screen.getByText(
            /Trabalho em altura \(NR-35 35\.4\.4\.1\) · exigida pelo plano aprovado/,
          ),
        ).toBeInTheDocument();
        expect(
          screen.getByRole("button", {
            name: "Registrar aptidões como médico examinador",
          }),
        ).toBeInTheDocument();
      });

      it("equipe: lista as aptidões registradas, sem formulário", async () => {
        requiring();
        (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
        (getSpecificAptitudesAction as jest.Mock).mockResolvedValueOnce({
          ok: true,
          data: {
            requiredActivities: ["height_work"],
            aptitudes: [
              {
                activityCode: "height_work",
                result: "unfit",
                notes: null,
                recordedByName: "Dr. Examinador",
                recordedAt: "2026-10-20T13:00:00.000Z",
              },
            ],
          },
        });
        await renderPage();
        expect(
          screen.getByText(/Trabalho em altura: inapto · Dr. Examinador em/),
        ).toBeInTheDocument();
        expect(
          screen.queryByRole("button", {
            name: "Registrar aptidões como médico examinador",
          }),
        ).not.toBeInTheDocument();
      });

      it("prévia v5 mostra a seção só quando há aptidões", async () => {
        ready();
        const v5 = { ...content, schemaVersion: 5, specificAptitudes: [] };
        (listAsoDocumentsAction as jest.Mock).mockResolvedValue({
          ok: true,
          data: [DOC],
        });
        (getAsoDocumentAction as jest.Mock).mockResolvedValueOnce({
          ok: true,
          data: { ...DOC, content: v5 },
        });
        const { unmount } = render(
          await AsoPage({ params: Promise.resolve({ id: EXAM }) }),
        );
        expect(
          within(screen.getByRole("article")).queryByText(/Aptidões específicas/),
        ).not.toBeInTheDocument();
        unmount();
        (getAsoDocumentAction as jest.Mock).mockResolvedValueOnce({
          ok: true,
          data: {
            ...DOC,
            content: {
              ...v5,
              specificAptitudes: [
                {
                  activityCode: "height_work",
                  label: "Trabalho em altura",
                  result: "fit",
                  resultLabel: "apto",
                  reference: "NR-35 35.4.4.1",
                },
              ],
            },
          },
        });
        await renderPage();
        const article = within(screen.getByRole("article"));
        expect(
          article.getByText("Aptidões específicas (NR-7 7.5.19.2)"),
        ).toBeInTheDocument();
        expect(
          article.getByText("Trabalho em altura: apto (NR-35 35.4.4.1)"),
        ).toBeInTheDocument();
      });

      it("fluxo B: a aptidão exigida pelo plano é campo obrigatório do documento externo", async () => {
        requiring();
        (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
        await renderPage();
        fireEvent.change(screen.getByLabelText(/Origem do documento assinado/), {
          target: { value: "external_clinic" },
        });
        const required = screen.getByLabelText(
          /Trabalho em altura \(NR-35 35\.4\.4\.1\) · exigida pelo plano/,
        );
        // Sem `required` nativo (o servidor devolve o 422 com a mensagem da NR-35 no resumo).
        expect(required).toHaveAttribute("name", "docAptitude_height_work");
        expect(
          within(required).getByRole("option", { name: "Selecione" }),
        ).toBeInTheDocument();
        const optional = screen.getByLabelText(/Espaço confinado \(NR-33 33\.5\.19\.2\)/);
        expect(
          within(optional).getByRole("option", { name: "Não consta no documento" }),
        ).toBeInTheDocument();
      });
    });

    const plannedFacts = (examType: AsoFacts["exam"]["examType"]): AsoFacts => ({
      exam: {
        examType,
        performedAt: "2026-10-20",
        aptitude: "fit",
        companyId: "c1",
        clinicalExamModality: "in_person",
      },
      examinerConclusion: null,
      employee: {
        fullName: "Pessoa Fictícia",
        cpf: "00000000191",
        companyId: "c1",
        jobRole: "Soldador",
        gesId: "g1",
        gesName: "Produção",
      },
      company: { razaoSocial: "Empresa Fictícia", cnpj: "11222333000181" },
      examiner: null,
      coordinator: null,
      risks: { validated: [], pending: 0, usableSources: 1 },
      procedures: [],
      plannedProcedures: [
        {
          procedureCode: "0281",
          otherDescription: null,
          examTypes: ["admissional", "periodic", "dismissal"],
          periodicityMonths: 12,
        },
      ],
      riskAbsence: null,
    });
    const mockReadiness = (facts: AsoFacts) => {
      const items = asoReadiness(facts);
      (getAsoReadinessAction as jest.Mock).mockResolvedValue({
        ok: true,
        data: {
          items,
          checklist: asoChecklist(items),
          planned: plannedComplementaryStatus(facts),
        },
      });
      (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
    };

    it("complementar previsto não realizado: bloqueio exato e situação; periódico sem exceção da NR-7 não oferece dispensa nem ao coordenador", async () => {
      mockReadiness(plannedFacts("periodic"));
      (canActAsPcmsoCoordinatorAction as jest.Mock).mockResolvedValueOnce({
        ok: true,
        data: true,
      });
      await renderPage();
      expect(
        screen.getByText(
          /0281 Audiometria tonal ocupacional: previsto no plano aprovado para o exame Periódico e não realizado/,
        ),
      ).toBeInTheDocument();
      expect(screen.getByText(/Não realizado — ASO pendente/)).toBeInTheDocument();
      expect(
        screen.queryByRole("button", {
          name: "Registrar dispensa como médico responsável pelo PCMSO",
        }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Gerar prévia do ASO" }),
      ).not.toBeInTheDocument();
    });

    it("demissional: só o coordenador em vigor vê a dispensa, com a exceção da NR-7 a citar", async () => {
      mockReadiness(plannedFacts("dismissal"));
      (getHealthExamAction as jest.Mock).mockResolvedValue({
        ok: true,
        data: { id: EXAM, examType: "dismissal", performedAt: "2026-10-20", notes: "" },
      });
      const { unmount } = render(
        await AsoPage({ params: Promise.resolve({ id: EXAM }) }),
      );
      expect(
        screen.queryByRole("button", {
          name: "Registrar dispensa como médico responsável pelo PCMSO",
        }),
      ).not.toBeInTheDocument();
      unmount();
      (canActAsPcmsoCoordinatorAction as jest.Mock).mockResolvedValueOnce({
        ok: true,
        data: true,
      });
      await renderPage();
      expect(
        screen.getByRole("button", {
          name: "Registrar dispensa como médico responsável pelo PCMSO",
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("option", { name: /NR-7 Anexo II, 4\.1\.1/ }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("option", { name: /Não exigido nesta ocasião/ }),
      ).not.toBeInTheDocument();
    });
  });

  describe("ASO de clínica externa: conferência de 6 campos e liberação clínica (NOB-163, P4)", () => {
    const external = {
      ...SIGNED_FOR_LOAD_ERROR,
      conclusion: "unfit",
      docFacts: {
        workerName: "Func A",
        workerCpfMasked: "***.***.***-01",
        companyCnpj: "11222333000181",
        examType: "periodic",
        examDate: "2026-10-20",
      },
      clinicalPendencies: [
        {
          field: "alteredResult",
          kind: "clinical",
          expected: "0281 Audiometria tonal ocupacional",
          found: "resultado alterado",
        },
      ],
      externalStatus: "pending_clinical_release",
      effective: false,
      activeRelease: null,
    };
    const withSigned = (doc: Record<string, unknown>) => {
      (getAsoReadinessAction as jest.Mock).mockResolvedValue({
        ok: true,
        data: { items: [], checklist: asoChecklist([]) },
      });
      (listAsoDocumentsAction as jest.Mock).mockResolvedValue({ ok: true, data: [] });
      (listSignedAsosAction as jest.Mock).mockResolvedValue({ ok: true, data: [doc] });
      (listAsoDeliveriesAction as jest.Mock).mockResolvedValue({
        ok: true,
        data: {
          currentSignedDocumentId: doc.id,
          summary: {
            state: "none",
            physicalCopyPending: false,
            previousVersionDelivered: false,
          },
          deliveries: [],
        },
      });
    };

    /** C-04: o formulário oferece só o pedido de via física (a entrega fica bloqueada). */
    const expectOnlyPhysicalCopyRequest = () => {
      expect(screen.getByText("O que registrar")).toBeInTheDocument();
      expect(
        screen.getByRole("option", { name: "Pedido de via física pelo trabalhador" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("option", { name: "Entrega do ASO ao trabalhador" }),
      ).not.toBeInTheDocument();
    };

    it("pendência clínica: não efetivo, sem entrega; equipe não vê a liberação", async () => {
      withSigned(external);
      await renderPage();
      expect(
        screen.getByText(
          /Pendência clínica \(resultado alterado ou sem interpretação\): o ASO da clínica externa não é efetivo/,
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          /Complementar a revisar pelo coordenador do PCMSO: 0281 Audiometria tonal ocupacional \(resultado alterado\)/,
        ),
      ).toBeInTheDocument();
      expect(screen.getByText(/CPF \*\*\*\.\*\*\*\.\*\*\*-01/)).toBeInTheDocument();
      expect(
        screen.getByText(/não é efetivo: .*não pode ser disponibilizado ao trabalhador/),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Liberar pendência clínica" }),
      ).not.toBeInTheDocument();
      // NOB-110 (auditoria C-04): sem entrega, mas o pedido de via física continua registrável
      // (antes o formulário sumia e o pedido do trabalhador não podia ser registrado).
      expectOnlyPhysicalCopyRequest();
    });

    it("coordenador em vigor vê a liberação, com a conclusão mantida no examinador", async () => {
      withSigned(external);
      (canReleaseExternalAsoAction as jest.Mock).mockResolvedValueOnce({
        ok: true,
        data: "coordinator_release",
      });
      await renderPage();
      expect(
        screen.getByRole("button", { name: "Liberar pendência clínica" }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Liberação clínica pelo coordenador do PCMSO — a conclusão continua sendo do médico examinador Dra. Clínica Fictícia, CRM 88001/PI.",
        ),
      ).toBeInTheDocument();
    });

    it("liberado: efetivo, mostra quem liberou e a autoria do examinador", async () => {
      withSigned({
        ...external,
        externalStatus: "clinically_released",
        effective: true,
        activeRelease: {
          id: "r1",
          kind: "coordinator_release",
          releasedByMedicoId: "m1",
          releasedByName: "Dra. Coordenadora Fictícia",
          justification: "Restrição compatível com a função.",
          recordedAt: "2026-10-23T10:00:00.000Z",
        },
      });
      await renderPage();
      expect(
        screen.getByText(/Liberado por Dra. Coordenadora Fictícia/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/não é efetivo: /)).not.toBeInTheDocument();
      expect(screen.getByText("O que registrar")).toBeInTheDocument();
    });

    it("signatário coordenador: nada automático — ele registra a avaliação pela conta dele", async () => {
      withSigned(external);
      (canReleaseExternalAsoAction as jest.Mock).mockResolvedValueOnce({
        ok: true,
        data: "examiner_attestation",
      });
      await renderPage();
      // Continua pendente até o ato do próprio examinador-coordenador.
      expect(
        screen.getByText(/não é efetivo: .*não pode ser disponibilizado ao trabalhador/),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", {
          name: "Avaliação dos resultados pelo próprio médico examinador (coordenador do PCMSO)",
        }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Liberar pendência clínica" }),
      ).not.toBeInTheDocument();
    });

    it("avaliação do próprio examinador registrada: efetivo, sem mudar a conclusão nem a autoria", async () => {
      withSigned({
        ...external,
        externalStatus: "examiner_attested",
        effective: true,
        activeRelease: {
          id: "r1",
          kind: "examiner_attestation",
          releasedByMedicoId: "m1",
          releasedByName: "Dra. Clínica Fictícia",
          justification: "Audiometria avaliada, compatível com a função.",
          recordedAt: "2026-10-23T10:00:00.000Z",
        },
      });
      await renderPage();
      expect(
        screen.getByText(
          /Avaliação dos resultados pelo próprio médico examinador \(coordenador do PCMSO\) — Dra\. Clínica Fictícia, CRM 88001\/PI\. A conclusão e a autoria do documento não mudam\./,
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Registrada por Dra\. Clínica Fictícia/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/não é efetivo: /)).not.toBeInTheDocument();
    });

    it("resultado pendente hoje: pendente de resultado, sem entrega", async () => {
      withSigned({
        ...external,
        clinicalPendencies: [],
        externalStatus: "pending_result",
        effective: false,
      });
      await renderPage();
      expect(screen.getByText(/Pendente de resultado:/)).toBeInTheDocument();
      expect(
        screen.getByText(/não é efetivo: há complementar com resultado pendente/),
      ).toBeInTheDocument();
      expectOnlyPhysicalCopyRequest();
    });

    it("interpretação mudou depois do registro: pendente de revisão clínica, sem entrega", async () => {
      withSigned({
        ...external,
        clinicalPendencies: [],
        externalStatus: "pending_clinical_review",
        effective: false,
      });
      await renderPage();
      expect(screen.getByText(/Pendente de revisão clínica/)).toBeInTheDocument();
      expectOnlyPhysicalCopyRequest();
    });

    it("interpretação do resultado: só para o examinador ou o coordenador em vigor", async () => {
      (listExamProceduresAction as jest.Mock).mockResolvedValue({
        ok: true,
        data: [
          {
            id: "p1",
            procedureCode: "0281",
            otherDescription: null,
            performedAt: "2026-10-18",
            resultStatus: "available",
            resultInterpretation: null,
          },
        ],
      });
      await renderPage();
      expect(
        screen.queryByRole("button", { name: "Marcar alterado" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByLabelText(
          /Interpretação do resultado \(só com resultado disponível/,
        ),
      ).not.toBeInTheDocument();
      (canInterpretProcedureResultsAction as jest.Mock).mockResolvedValueOnce({
        ok: true,
        data: true,
      });
      await renderPage();
      expect(screen.getByRole("button", { name: "Marcar alterado" })).toBeInTheDocument();
    });

    it("legado sem os 6 campos: aviso de registro anterior à conferência", async () => {
      withSigned({
        ...SIGNED_FOR_LOAD_ERROR,
        docFacts: null,
        clinicalPendencies: [],
        externalStatus: "legacy",
        effective: true,
        activeRelease: null,
      });
      await renderPage();
      expect(
        screen.getByText(/registrado antes da conferência de 6 campos/),
      ).toBeInTheDocument();
    });
  });

  it("A2: rascunho de S-2220 gerado antes de o ASO mudar aparece desatualizado, com o motivo (não é apagado)", () => {
    const view = {
      eventId: "ev1",
      status: "draft",
      updatedAt: "2026-12-10T10:00:00.000Z",
    };
    const { unmount } = render(
      <S2220Panel examId={EXAM} signedId="s1" audiometries={[]} current={view} />,
    );
    expect(screen.getByText(/Evento atual: Rascunho/)).toHaveTextContent(
      /validado no XSD na geração/,
    );
    expect(screen.queryByText(/desatualizado/)).not.toBeInTheDocument();
    unmount();
    render(
      <S2220Panel
        examId={EXAM}
        signedId="s1"
        audiometries={[]}
        current={{
          ...view,
          stale: true,
          staleReasons: [
            {
              code: "aso.outdated",
              message: "Os dados do exame mudaram depois da assinatura.",
            },
          ],
        }}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "Evento atual: Rascunho desatualizado — ASO alterado após a geração; gere novamente",
    );
    expect(alert).toHaveTextContent(/Os dados do exame mudaram depois da assinatura/);
    expect(screen.queryByText(/validado no XSD na geração/)).not.toBeInTheDocument();
  });

  it("revisão F12R: S-2220 do fluxo antigo (PROT-) ou da simulação nunca aparece como Enviado/Aceito", () => {
    const base = { eventId: "ev1", updatedAt: "2026-12-10T10:00:00.000Z" };
    const { unmount } = render(
      <S2220Panel
        examId={EXAM}
        signedId="s1"
        audiometries={[]}
        current={{ ...base, status: "accepted", protocolNumber: "PROT-0123" }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Evento atual: Registro anterior: não houve transmissão · gerado em",
    );
    expect(screen.queryByText(/Aceito|Enviado/)).not.toBeInTheDocument();
    unmount();
    render(
      <S2220Panel
        examId={EXAM}
        signedId="s1"
        audiometries={[]}
        current={{ ...base, status: "sent", protocolNumber: "SIMULADO-abc" }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Evento atual: Simulação · gerado em",
    );
    expect(screen.queryByText(/Aceito|Enviado/)).not.toBeInTheDocument();
  });
});
