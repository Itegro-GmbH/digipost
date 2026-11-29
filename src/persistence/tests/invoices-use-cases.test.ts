// `createInvoiceUseCases` (decisions/0079-outgoing-invoices.md) with typed fakes: no database,
// no vi.mock. The renderer is a fake here (its own test runs the real library); the document
// side is a stub of the three `DocumentUseCases` methods invoicing calls. The Unit of Work rolls
// the fake repositories back when its work throws, like Postgres would.
import { describe, expect, it, vi } from "vitest";

import { emptyDraftContent, HELL_TEMPLATE_VERSION, InvoiceValidationError, type InvoiceDraftContent, type InvoiceRenderer } from "@/modules/invoicing";
import type { Repositories, UnitOfWork } from "@/persistence/repositories/contracts";
import type { DocumentUseCases } from "@/persistence/use-cases/documents-use-cases";
import { createContactUseCases } from "@/persistence/use-cases/contacts-use-cases";
import { createInvoiceUseCases, INVOICE_ERROR, InvoiceInvalidError } from "@/persistence/use-cases/invoices-use-cases";
import { UseCaseError } from "@/persistence/use-cases/errors";
import { contactRow, createFakeContactRepository } from "@/persistence/tests/support/fake-contacts-repositories";
import { createFakeInvoiceRepository } from "@/persistence/tests/support/fake-invoices-repositories";
import { createFakeWorkspaceRepository, workspaceRow } from "@/persistence/tests/support/fake-workspaces-repositories";
import { withUnusedRepositories } from "@/persistence/tests/support/unused-repositories";
import { createFakeObjectStorage } from "@/platform/object-storage/tests/support/fake-object-storage";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const CONTACT_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_CONTACT_ID = "66666666-6666-4666-8666-666666666666";
const USER = { userId: "33333333-3333-4333-8333-333333333333", userEmail: "anna@muster.de" };
// 2026-11-05 10:00 in Berlin.
const NOW = new Date("2026-11-05T09:00:00Z");

const COMPLETE: InvoiceDraftContent = {
  ...emptyDraftContent(),
  buyer: { name: "Kunde KG", addressLine1: "Weg 2", addressLine2: "", postalCode: "50667", city: "Köln", country: "DE", vatId: "", email: "", orderReference: "", buyerReference: "" },
  lines: [{ name: "Beratung", description: "", quantity: "2", unit: "HUR", unitPrice: "95.00", vatRate: "19" }],
};

function fakeRenderer(overrides: Partial<InvoiceRenderer> = {}): InvoiceRenderer {
  return {
    check: vi.fn(async () => ({ violations: [], totals: { netCents: 19000, vatCents: 3610, grossCents: 22610 } })),
    checkLogo: vi.fn(async () => []),
    render: vi.fn(async (input) => {
      const sign = input.type === "correction" ? -1 : 1;
      return { pdf: new TextEncoder().encode(`%PDF ${input.number}`), xml: `<xml>${input.number}</xml>`, pageCount: 1, totals: { netCents: sign * 19000, vatCents: sign * 3610, grossCents: sign * 22610 } };
    }),
    ...overrides,
  };
}

function setup(options: { renderer?: InvoiceRenderer; companyIncomplete?: boolean; documents?: Partial<DocumentUseCases> } = {}) {
  const { repo: workspace } = createFakeWorkspaceRepository([
    workspaceRow({
      id: WORKSPACE_ID,
      name: "Muster GmbH",
      companyAddressLine1: options.companyIncomplete ? null : "Hauptstraße 1",
      companyPostalCode: "10115",
      companyCity: "Berlin",
      companyVatId: "DE123456789",
      companyIbans: ["DE89370400440532013000"],
      companyDomains: ["muster.de"],
      companyRegisterCourt: "Amtsgericht Berlin",
      companyRegisterNumber: "HRB 12345",
      companyManagingDirectors: "Erika Muster",
    }),
    workspaceRow({ id: OTHER_WORKSPACE_ID, name: "Andere GmbH" }),
  ]);
  const invoiceFake = createFakeInvoiceRepository();
  const contactFake = createFakeContactRepository([
    contactRow({ id: CONTACT_ID, workspaceId: WORKSPACE_ID, name: "Kunde KG", nameNormalized: "kunde", source: "manual", city: "Köln" }),
    contactRow({ id: OTHER_CONTACT_ID, workspaceId: OTHER_WORKSPACE_ID, name: "Fremd AG", nameNormalized: "fremd", source: "manual" }),
  ]);
  const document = { findById: async () => null };
  const repos = withUnusedRepositories({ workspace, invoice: invoiceFake.repo, contact: contactFake.repo, document } as unknown as Partial<Repositories>);
  const uow: UnitOfWork = {
    async transaction(work) {
      const snapshot = invoiceFake.snapshot();
      const contactSnapshot = { rows: contactFake.state.map((row) => ({ ...row })), sequences: new Map(contactFake.sequences) };
      try {
        return await work(repos);
      } catch (err) {
        invoiceFake.restore(snapshot);
        contactFake.state.splice(0, contactFake.state.length, ...contactSnapshot.rows);
        contactFake.sequences.clear();
        for (const [key, value] of contactSnapshot.sequences) contactFake.sequences.set(key, value);
        throw err;
      }
    },
  };
  const contacts = createContactUseCases({ repos, uow, now: () => NOW });
  const { storage, objects } = createFakeObjectStorage();
  let documentCount = 0;
  const documents = {
    precheckQuota: vi.fn(async () => undefined),
    createForIssuedInvoice: vi.fn(async (_repos: Repositories, input: { workspaceId: string; pdfBytes: Uint8Array }) => {
      documentCount += 1;
      const storageKey = `workspaces/${input.workspaceId}/documents/doc-${documentCount}/original.pdf`;
      await storage.putObject({ key: storageKey, body: input.pdfBytes, contentType: "application/pdf" });
      return { documentId: `doc-${documentCount}`, storageKey };
    }),
    linkIssuedInvoiceCounterparty: vi.fn(async () => undefined),
    ...options.documents,
  };
  const renderer = options.renderer ?? fakeRenderer();
  let ids = 0;
  const useCases = createInvoiceUseCases({
    repos,
    uow,
    objectStorage: storage,
    renderer,
    documents: documents as unknown as DocumentUseCases,
    contacts,
    now: () => NOW,
    generateId: () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(++ids).padStart(12, "0")}`,
  });
  return { useCases, invoices: invoiceFake.state.invoices, objects, documents, renderer, contactRows: contactFake.state, storage };
}

async function draftWith(useCases: ReturnType<typeof setup>["useCases"], content: InvoiceDraftContent = COMPLETE) {
  const { id } = await useCases.createDraft({ workspaceId: WORKSPACE_ID, userId: USER.userId });
  await useCases.updateDraft({ workspaceId: WORKSPACE_ID, draftId: id, content });
  return id;
}

describe("createInvoiceUseCases (decisions/0079-outgoing-invoices.md)", () => {
  it("prefills a new draft with the workspace's first own IBAN", async () => {
    const { useCases } = setup();
    const { id } = await useCases.createDraft({ workspaceId: WORKSPACE_ID, userId: USER.userId });
    expect((await useCases.getDraft(WORKSPACE_ID, id))?.content.paymentIban).toBe("DE89370400440532013000");
  });

  it("never returns another workspace's draft", async () => {
    const { useCases } = setup();
    const id = await draftWith(useCases);
    expect(await useCases.getDraft(OTHER_WORKSPACE_ID, id)).toBeNull();
    await expect(useCases.deleteDraft(OTHER_WORKSPACE_ID, id)).rejects.toMatchObject({ code: INVOICE_ERROR.notFound });
  });

  it("numbers finalized invoices <year>-<sequence>, in order, and deletes the draft", async () => {
    const { useCases, invoices, objects, documents } = setup();
    const first = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });
    const second = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });

    expect(invoices.map((row) => [row.number, row.issueDate, row.type])).toEqual([
      ["2026-0001", "2026-11-05", "invoice"],
      ["2026-0002", "2026-11-05", "invoice"],
    ]);
    expect(await useCases.listDrafts(WORKSPACE_ID)).toEqual([]);
    const issued = await useCases.getInvoice(WORKSPACE_ID, first.invoiceId);
    expect(issued).toMatchObject({ number: "2026-0001", grossCents: 22610, dueDate: "2026-11-19", documentId: null, events: [{ kind: "issued", actorEmail: USER.userEmail }] });
    // PDF + XML archived under the workspace prefix, plus the inbox document's copy.
    expect([...objects.keys()].filter((key) => key.includes("/invoices/"))).toHaveLength(4);
    expect(documents.createForIssuedInvoice).toHaveBeenCalledTimes(2);
    expect(documents.linkIssuedInvoiceCounterparty).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: WORKSPACE_ID, buyer: expect.objectContaining({ name: "Kunde KG" }) }));
    expect(second.invoiceId).not.toBe(first.invoiceId);
  });

  it("refuses to finalize while the company profile lacks what section 14 UStG requires", async () => {
    const { useCases, invoices } = setup({ companyIncomplete: true });
    const draftId = await draftWith(useCases);
    await expect(useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId, ...USER })).rejects.toMatchObject({ code: INVOICE_ERROR.companyProfileIncomplete });
    expect(invoices).toHaveLength(0);
  });

  it("refuses an incomplete draft with its violations, before taking a number", async () => {
    const { useCases, invoices, documents } = setup();
    const draftId = await draftWith(useCases, { ...COMPLETE, lines: [{ ...COMPLETE.lines[0]!, unitPrice: "" }] });
    const err = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId, ...USER }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvoiceInvalidError);
    expect((err as InvoiceInvalidError).violations.map((v) => v.rule)).toContain("DP-INV-004");
    expect(invoices).toHaveLength(0);
    expect(documents.precheckQuota).not.toHaveBeenCalled();
  });

  it("hands the number back and removes every written object when rendering fails", async () => {
    let fail = true;
    const renderer = fakeRenderer({
      render: vi.fn(async (input) => {
        if (fail) throw new InvoiceValidationError([{ rule: "BR-CO-10", path: "lines[0]", message: "" }]);
        return { pdf: new Uint8Array([1]), xml: `<xml>${input.number}</xml>`, pageCount: 1, totals: { netCents: 1, vatCents: 0, grossCents: 1 } };
      }),
    });
    const { useCases, invoices, objects } = setup({ renderer });
    const draftId = await draftWith(useCases);

    await expect(useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId, ...USER })).rejects.toBeInstanceOf(InvoiceInvalidError);
    expect(invoices).toHaveLength(0);
    expect(objects.size).toBe(0);
    expect(await useCases.getDraft(WORKSPACE_ID, draftId)).not.toBeNull();

    fail = false;
    await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId, ...USER });
    expect(invoices.map((row) => row.number)).toEqual(["2026-0001"]);
  });

  it("rolls everything back when the inbox document hits the quota", async () => {
    const { useCases, invoices, objects } = setup({
      documents: {
        createForIssuedInvoice: vi.fn(async () => {
          throw new UseCaseError("quota_monthly_exceeded");
        }),
      },
    });
    const draftId = await draftWith(useCases);
    await expect(useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId, ...USER })).rejects.toMatchObject({ code: "quota_monthly_exceeded" });
    expect(invoices).toHaveLength(0);
    expect(objects.size).toBe(0);
  });

  it("a second finalize of the same draft finds it gone", async () => {
    const { useCases, invoices } = setup();
    const draftId = await draftWith(useCases);
    await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId, ...USER });
    await expect(useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId, ...USER })).rejects.toMatchObject({ code: INVOICE_ERROR.notFound });
    expect(invoices).toHaveLength(1);
  });

  it("cancels an invoice with a new numbered correction invoice and leaves the original untouched", async () => {
    const { useCases, invoices, renderer } = setup();
    const { invoiceId } = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });
    const originalBefore = { ...invoices[0]! };

    const { invoiceId: cancellationId } = await useCases.cancelInvoice({ workspaceId: WORKSPACE_ID, invoiceId, ...USER });

    expect(invoices[0]).toEqual(originalBefore);
    const cancellation = await useCases.getInvoice(WORKSPACE_ID, cancellationId);
    expect(cancellation).toMatchObject({ number: "2026-0002", type: "cancellation", cancelsId: invoiceId, cancelsNumber: "2026-0001", grossCents: -22610, dueDate: null });
    expect(vi.mocked(renderer.render).mock.calls[1]![0]).toMatchObject({ type: "correction", precedingInvoices: [{ number: "2026-0001" }] });
    const original = await useCases.getInvoice(WORKSPACE_ID, invoiceId);
    expect(original).toMatchObject({ cancelledById: cancellationId, cancelledByNumber: "2026-0002" });
    expect(original?.events.map((event) => event.kind)).toEqual(["issued", "cancelled"]);
  });

  it("refuses to cancel twice, or to cancel a cancellation", async () => {
    const { useCases, invoices } = setup();
    const { invoiceId } = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });
    const { invoiceId: cancellationId } = await useCases.cancelInvoice({ workspaceId: WORKSPACE_ID, invoiceId, ...USER });

    await expect(useCases.cancelInvoice({ workspaceId: WORKSPACE_ID, invoiceId, ...USER })).rejects.toMatchObject({ code: INVOICE_ERROR.alreadyCancelled });
    await expect(useCases.cancelInvoice({ workspaceId: WORKSPACE_ID, invoiceId: cancellationId, ...USER })).rejects.toMatchObject({ code: INVOICE_ERROR.notCancellable });
    expect(invoices).toHaveLength(2);
  });

  it("never cancels another workspace's invoice", async () => {
    const { useCases } = setup();
    const { invoiceId } = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });
    await expect(useCases.cancelInvoice({ workspaceId: OTHER_WORKSPACE_ID, invoiceId, ...USER })).rejects.toMatchObject({ code: INVOICE_ERROR.notFound });
    expect(await useCases.getInvoiceFile(OTHER_WORKSPACE_ID, invoiceId, "pdf")).toBeNull();
  });

  it("serves the archived files and streams every one into the archive, oldest first", async () => {
    const { useCases } = setup();
    const { invoiceId } = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });
    await useCases.cancelInvoice({ workspaceId: WORKSPACE_ID, invoiceId, ...USER });

    const pdf = await useCases.getInvoiceFile(WORKSPACE_ID, invoiceId, "pdf");
    expect(pdf).toMatchObject({ fileName: "Rechnung-2026-0001.pdf", contentType: "application/pdf" });
    expect(new TextDecoder().decode(pdf!.bytes)).toBe("%PDF 2026-0001");

    const names: string[] = [];
    for await (const entry of useCases.archiveEntries(WORKSPACE_ID)) names.push(entry.name);
    expect(names).toEqual(["rechnungen/Rechnung-2026-0001.pdf", "rechnungen/Rechnung-2026-0001.xml", "rechnungen/Storno-2026-0002.pdf", "rechnungen/Storno-2026-0002.xml"]);
    expect(await useCases.countIssued(WORKSPACE_ID)).toBe(2);
  });

  it("drops a contact id that does not belong to the workspace", async () => {
    const { useCases } = setup();
    const { id } = await useCases.createDraft({ workspaceId: WORKSPACE_ID, userId: USER.userId });
    const saved = await useCases.updateDraft({ workspaceId: WORKSPACE_ID, draftId: id, content: { ...COMPLETE, contactId: "44444444-4444-4444-8444-444444444444" } });
    expect(saved.content.contactId).toBeNull();
  });
});

// A 1x1 RGB PNG: signature, IHDR (colour type 2), IDAT, IEND. Only its magic bytes matter here;
// the real library is exercised in `src/modules/invoicing/tests/einvoice-renderer.test.ts`.
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00,
]);
const OTHER_PNG = new Uint8Array([...PNG, 0x00]);

describe("customer numbers and the invoice logo (decisions/0079's \"Logo and customer numbers\")", () => {
  it("assigns the contact's customer number at finalizing and puts it into the input as BT-46", async () => {
    const { useCases, invoices, renderer, contactRows } = setup();
    const draftId = await draftWith(useCases, { ...COMPLETE, contactId: CONTACT_ID });

    const { invoiceId } = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId, ...USER });

    expect(contactRows.find((row) => row.id === CONTACT_ID)?.ownCustomerNumber).toBe("K-00001");
    expect(invoices[0]).toMatchObject({ buyerCustomerNumber: "K-00001", contactId: CONTACT_ID });
    expect(invoices[0]!.einvoiceInput.buyer.id).toBe("K-00001");
    expect(vi.mocked(renderer.render).mock.calls[0]![0].buyer.id).toBe("K-00001");
    expect(await useCases.getInvoice(WORKSPACE_ID, invoiceId)).toMatchObject({ buyerCustomerNumber: "K-00001" });
  });

  it("keeps a contact's customer number on its next invoice and on the cancellation", async () => {
    const { useCases, invoices } = setup();
    const { invoiceId } = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases, { ...COMPLETE, contactId: CONTACT_ID }), ...USER });
    await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases, { ...COMPLETE, contactId: CONTACT_ID }), ...USER });
    await useCases.cancelInvoice({ workspaceId: WORKSPACE_ID, invoiceId, ...USER });

    expect(invoices.map((row) => [row.number, row.buyerCustomerNumber])).toEqual([
      ["2026-0001", "K-00001"],
      ["2026-0002", "K-00001"],
      ["2026-0003", "K-00001"],
    ]);
  });

  it("issues an invoice to a freehand buyer without a customer number", async () => {
    const { useCases, invoices, contactRows } = setup();
    await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });
    expect(invoices[0]).toMatchObject({ buyerCustomerNumber: null, contactId: null });
    expect(invoices[0]!.einvoiceInput.buyer.id).toBeUndefined();
    expect(contactRows.every((row) => row.ownCustomerNumber === null)).toBe(true);
  });

  it("hands the customer number back when the issuing transaction fails", async () => {
    let fail = true;
    const renderer = fakeRenderer({
      render: vi.fn(async (input) => {
        if (fail) throw new InvoiceValidationError([{ rule: "BR-CO-10", path: "lines[0]", message: "" }]);
        return { pdf: new Uint8Array([1]), xml: `<xml>${input.number}</xml>`, pageCount: 1, totals: { netCents: 1, vatCents: 0, grossCents: 1 } };
      }),
    });
    const { useCases, contactRows, invoices } = setup({ renderer });
    const draftId = await draftWith(useCases, { ...COMPLETE, contactId: CONTACT_ID });

    await expect(useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId, ...USER })).rejects.toBeInstanceOf(InvoiceInvalidError);
    expect(contactRows.find((row) => row.id === CONTACT_ID)?.ownCustomerNumber).toBeNull();

    fail = false;
    await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId, ...USER });
    expect(invoices[0]?.buyerCustomerNumber).toBe("K-00001");
  });

  it("offers each contact's customer number in the editor's picker", async () => {
    const { useCases } = setup();
    await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases, { ...COMPLETE, contactId: CONTACT_ID }), ...USER });
    const context = await useCases.getEditorContext(WORKSPACE_ID);
    expect(context.contacts).toEqual([expect.objectContaining({ id: CONTACT_ID, ownCustomerNumber: "K-00001" })]);
  });

  it("creates a contact from a freehand buyer and links the draft to it", async () => {
    const { useCases, contactRows } = setup();
    const draftId = await draftWith(useCases, { ...COMPLETE, buyer: { ...COMPLETE.buyer, name: "Neukunde GmbH", vatId: "DE811111111", email: "rechnung@neukunde.de" } });

    const { contactId, content } = await useCases.createContactFromBuyer({ workspaceId: WORKSPACE_ID, draftId, userId: USER.userId });

    expect(content.contactId).toBe(contactId);
    expect((await useCases.getDraft(WORKSPACE_ID, draftId))?.content.contactId).toBe(contactId);
    expect(contactRows.find((row) => row.id === contactId)).toMatchObject({
      workspaceId: WORKSPACE_ID,
      name: "Neukunde GmbH",
      vatId: "DE811111111",
      email: "rechnung@neukunde.de",
      relationType: "customer",
      source: "manual",
      ownCustomerNumber: null,
    });
  });

  it("refuses to create a contact from a buyer without a name, or for another workspace's draft", async () => {
    const { useCases } = setup();
    const draftId = await draftWith(useCases, { ...COMPLETE, buyer: { ...COMPLETE.buyer, name: "" } });
    await expect(useCases.createContactFromBuyer({ workspaceId: WORKSPACE_ID, draftId, userId: USER.userId })).rejects.toMatchObject({ code: INVOICE_ERROR.buyerNameMissing });
    await expect(useCases.createContactFromBuyer({ workspaceId: OTHER_WORKSPACE_ID, draftId, userId: USER.userId })).rejects.toMatchObject({ code: INVOICE_ERROR.notFound });
  });

  it("stores the logo content-addressed and renders previews with it", async () => {
    const { useCases, objects, renderer } = setup();
    const { sha256, mime } = await useCases.setLogo({ workspaceId: WORKSPACE_ID, bytes: PNG });

    expect(mime).toBe("image/png");
    expect([...objects.keys()]).toContain(`workspaces/${WORKSPACE_ID}/invoice-logos/${sha256}.png`);
    expect(await useCases.getLogo(WORKSPACE_ID)).toMatchObject({ mime: "image/png", sha256, bytes: PNG });
    expect(await useCases.getLogo(OTHER_WORKSPACE_ID)).toBeNull();

    const draftId = await draftWith(useCases);
    await useCases.renderDraftPreview(WORKSPACE_ID, draftId);
    expect(vi.mocked(renderer.render).mock.calls[0]![1]).toMatchObject({ watermark: "ENTWURF", logo: { mime: "image/png", data: PNG } });
  });

  it("freezes the logo in effect on each issued invoice; replacing it later changes nothing issued", async () => {
    const { useCases, invoices, renderer } = setup();
    const first = await useCases.setLogo({ workspaceId: WORKSPACE_ID, bytes: PNG });
    const { invoiceId } = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });

    const second = await useCases.setLogo({ workspaceId: WORKSPACE_ID, bytes: OTHER_PNG });
    await useCases.cancelInvoice({ workspaceId: WORKSPACE_ID, invoiceId, ...USER });
    await useCases.removeLogo(WORKSPACE_ID);
    await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });

    expect(invoices.map((row) => [row.number, row.logoSha256, row.logoMime])).toEqual([
      ["2026-0001", first.sha256, "image/png"],
      ["2026-0002", second.sha256, "image/png"],
      ["2026-0003", null, null],
    ]);
    expect(invoices[0]!.logoStorageKey).toBe(`workspaces/${WORKSPACE_ID}/invoice-logos/${first.sha256}.png`);
    const renders = vi.mocked(renderer.render).mock.calls;
    expect(renders[0]![1]?.logo?.data).toEqual(PNG);
    expect(renders[1]![1]?.logo?.data).toEqual(OTHER_PNG);
    expect(renders[2]![1]).toEqual({ template: { id: "classic" } });
  });

  it("refuses a logo that is not a PNG/JPEG, too large, or rejected by the library", async () => {
    const { useCases, objects } = setup();
    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>");
    await expect(useCases.setLogo({ workspaceId: WORKSPACE_ID, bytes: svg })).rejects.toMatchObject({ code: INVOICE_ERROR.logoUnsupportedType });
    await expect(useCases.setLogo({ workspaceId: WORKSPACE_ID, bytes: new Uint8Array(0) })).rejects.toMatchObject({ code: INVOICE_ERROR.logoEmpty });
    const huge = new Uint8Array(2 * 1024 * 1024 + 1);
    huge.set(PNG);
    await expect(useCases.setLogo({ workspaceId: WORKSPACE_ID, bytes: huge })).rejects.toMatchObject({ code: INVOICE_ERROR.logoTooLarge });

    const rejecting = setup({ renderer: fakeRenderer({ checkLogo: vi.fn(async () => [{ rule: "IF-TEMPLATE-002", path: "template.logo.data", message: "CMYK" }]) }) });
    await expect(rejecting.useCases.setLogo({ workspaceId: WORKSPACE_ID, bytes: PNG })).rejects.toMatchObject({ code: INVOICE_ERROR.logoRejected });
    expect(objects.size).toBe(0);
    expect(rejecting.objects.size).toBe(0);
  });

  it("refuses to issue with a logo whose stored bytes no longer match the recorded hash", async () => {
    const { useCases, invoices, storage } = setup();
    const { sha256 } = await useCases.setLogo({ workspaceId: WORKSPACE_ID, bytes: PNG });
    await storage.putObject({ key: `workspaces/${WORKSPACE_ID}/invoice-logos/${sha256}.png`, body: OTHER_PNG, contentType: "image/png" });
    await expect(useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER })).rejects.toThrow(/hash/);
    expect(invoices).toHaveLength(0);
  });
});

describe("the invoice layout (decisions/0079's \"Own invoice template\")", () => {
  const HELL_SELLER = { managingDirectors: "Erika Muster", website: "muster.de", registerCourt: "Amtsgericht Berlin", registerNumber: "HRB 12345" };

  it("issues with the library's classic layout by default, and records it", async () => {
    const { useCases, invoices, renderer } = setup();
    expect(await useCases.getTemplateSettings(WORKSPACE_ID)).toEqual({ template: "classic", accentColor: null });
    await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });

    expect(vi.mocked(renderer.render).mock.calls[0]![1]).toEqual({ template: { id: "classic" } });
    expect(invoices[0]).toMatchObject({ templateId: "classic", templateVersion: null, templateAccentColor: null, templateSeller: null });
  });

  it("freezes the hell layout, its version, color and seller data on each invoice; later changes touch nothing issued", async () => {
    const { useCases, invoices, renderer } = setup();
    await useCases.setTemplateSettings({ workspaceId: WORKSPACE_ID, settings: { template: "hell", accentColor: null } });
    const { invoiceId } = await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });

    await useCases.setTemplateSettings({ workspaceId: WORKSPACE_ID, settings: { template: "hell", accentColor: "#12A36B" } });
    await useCases.cancelInvoice({ workspaceId: WORKSPACE_ID, invoiceId, ...USER });
    await useCases.setTemplateSettings({ workspaceId: WORKSPACE_ID, settings: { template: "classic", accentColor: "#12a36b" } });
    await useCases.finalizeDraft({ workspaceId: WORKSPACE_ID, draftId: await draftWith(useCases), ...USER });

    expect(invoices.map((row) => [row.number, row.templateId, row.templateVersion, row.templateAccentColor, row.templateSeller])).toEqual([
      ["2026-0001", "hell", HELL_TEMPLATE_VERSION, "#0b6b48", HELL_SELLER],
      ["2026-0002", "hell", HELL_TEMPLATE_VERSION, "#12a36b", HELL_SELLER],
      ["2026-0003", "classic", null, null, null],
    ]);
    const renders = vi.mocked(renderer.render).mock.calls.map((call) => call[1]?.template);
    expect(renders).toEqual([
      { id: "hell", version: HELL_TEMPLATE_VERSION, accentColor: "#0b6b48", seller: HELL_SELLER },
      { id: "hell", version: HELL_TEMPLATE_VERSION, accentColor: "#12a36b", seller: HELL_SELLER },
      { id: "classic" },
    ]);
  });

  it("renders the draft preview with the current layout", async () => {
    const { useCases, renderer } = setup();
    await useCases.setTemplateSettings({ workspaceId: WORKSPACE_ID, settings: { template: "hell", accentColor: "#123456" } });
    await useCases.renderDraftPreview(WORKSPACE_ID, await draftWith(useCases));
    expect(vi.mocked(renderer.render).mock.calls[0]![1]).toMatchObject({ watermark: "ENTWURF", template: { id: "hell", accentColor: "#123456", seller: HELL_SELLER } });
  });

  it("stores the color as lower-case #rrggbb, refuses anything else, and keeps workspaces apart", async () => {
    const { useCases } = setup();
    expect(await useCases.setTemplateSettings({ workspaceId: WORKSPACE_ID, settings: { template: "hell", accentColor: " #ABCDEF " } })).toEqual({ template: "hell", accentColor: "#abcdef" });
    for (const accentColor of ["green", "#abc", "#abcdefg", ""]) {
      await expect(useCases.setTemplateSettings({ workspaceId: WORKSPACE_ID, settings: { template: "hell", accentColor } })).rejects.toMatchObject({
        code: INVOICE_ERROR.accentColorInvalid,
      });
    }
    expect(await useCases.getTemplateSettings(WORKSPACE_ID)).toEqual({ template: "hell", accentColor: "#abcdef" });
    expect(await useCases.getTemplateSettings(OTHER_WORKSPACE_ID)).toEqual({ template: "classic", accentColor: null });
    await expect(
      useCases.setTemplateSettings({ workspaceId: "99999999-9999-4999-8999-999999999999", settings: { template: "hell", accentColor: null } }),
    ).rejects.toMatchObject({ code: INVOICE_ERROR.notFound });
  });
});
