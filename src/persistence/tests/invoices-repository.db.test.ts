// Real Postgres (decisions/0079-outgoing-invoices.md): the gapless number range, and the GoBD
// guarantee that an issued invoice and its audit trail can never be changed or removed, by the
// application's own role (`app_runtime`, no UPDATE/DELETE grant) nor by the table owner (the
// trigger), with the one exception of the cascade a workspace deletion performs.
import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InvoiceInput } from "@itegro/einvoice";

import { getDb } from "@/persistence/foundation/client";
import { isDbError } from "@/persistence/foundation/db-errors";
import type { CreateInvoiceRow } from "@/persistence/repositories/contracts";
import { createDrizzleInvoiceRepository } from "@/persistence/repositories/drizzle/invoices-repository";
import { createDrizzleWorkspaceRepository } from "@/persistence/repositories/drizzle/workspaces-repository";
import { invoices } from "@/persistence/schema/invoices";

const db = getDb();
const repo = createDrizzleInvoiceRepository(db);
const workspaces = createDrizzleWorkspaceRepository(db);

async function workspace() {
  return workspaces.create({ name: `Rechnung GmbH ${randomUUID()}` });
}

function invoiceRow(workspaceId: string, sequence: number, overrides: Partial<CreateInvoiceRow> = {}): CreateInvoiceRow {
  return {
    id: randomUUID(),
    workspaceId,
    number: `2026-${String(sequence).padStart(4, "0")}`,
    year: 2026,
    sequence,
    type: "invoice",
    cancelsInvoiceId: null,
    issueDate: "2026-11-05",
    dueDate: "2026-11-19",
    currency: "EUR",
    netCents: 19000,
    vatCents: 3610,
    grossCents: 22610,
    buyerName: "Kunde KG",
    contactId: null,
    buyerCustomerNumber: null,
    einvoiceInput: { number: `2026-${sequence}` } as unknown as InvoiceInput,
    pdfStorageKey: `workspaces/${workspaceId}/invoices/x/invoice.pdf`,
    xmlStorageKey: `workspaces/${workspaceId}/invoices/x/factur-x.xml`,
    pdfSha256: "a".repeat(64),
    xmlSha256: "b".repeat(64),
    logo: null,
    template: { id: "classic" },
    documentId: null,
    createdByUserId: null,
    createdByEmail: "anna@muster.de",
    ...overrides,
  };
}

describe("createDrizzleInvoiceRepository: the number range", () => {
  it("counts per workspace and per year, starting at 1", async () => {
    const a = await workspace();
    const b = await workspace();
    expect(await repo.allocateSequence(a.id, 2026)).toBe(1);
    expect(await repo.allocateSequence(a.id, 2026)).toBe(2);
    expect(await repo.allocateSequence(a.id, 2027)).toBe(1);
    expect(await repo.allocateSequence(b.id, 2026)).toBe(1);
  });

  it("hands a number back when its transaction rolls back, so the range stays gapless", async () => {
    const ws = await workspace();
    await db
      .transaction(async (tx) => {
        expect(await createDrizzleInvoiceRepository(tx).allocateSequence(ws.id, 2026)).toBe(1);
        throw new Error("render failed");
      })
      .catch(() => undefined);
    expect(await repo.allocateSequence(ws.id, 2026)).toBe(1);
  });

  it("never hands out the same number twice to concurrent transactions", async () => {
    const ws = await workspace();
    const allocate = () =>
      db.transaction(async (tx) => {
        const value = await createDrizzleInvoiceRepository(tx).allocateSequence(ws.id, 2026);
        // Hold the row lock a moment, like a finalization rendering its PDF.
        await tx.execute(sql`select pg_sleep(0.1)`);
        return value;
      });
    const values = await Promise.all([allocate(), allocate(), allocate()]);
    expect([...values].sort()).toEqual([1, 2, 3]);
  });
});

describe("createDrizzleInvoiceRepository: issued rows", () => {
  it("keeps numbers unique per workspace", async () => {
    const ws = await workspace();
    await repo.insertInvoice(invoiceRow(ws.id, 1));
    const err = await repo.insertInvoice(invoiceRow(ws.id, 1)).catch((e: unknown) => e);
    expect(isDbError(err, "unique")).toBe(true);
  });

  it("allows at most one cancellation per invoice, and only with a reference", async () => {
    const ws = await workspace();
    const original = await repo.insertInvoice(invoiceRow(ws.id, 1));
    await repo.insertInvoice(invoiceRow(ws.id, 2, { type: "cancellation", cancelsInvoiceId: original.id }));
    const second = await repo.insertInvoice(invoiceRow(ws.id, 3, { type: "cancellation", cancelsInvoiceId: original.id })).catch((e: unknown) => e);
    expect(isDbError(second, "unique")).toBe(true);
    const unreferenced = await repo.insertInvoice(invoiceRow(ws.id, 4, { type: "cancellation" })).catch((e: unknown) => e);
    expect(isDbError(unreferenced, "check")).toBe(true);
  });

  it("joins each row with its counterpart, within the workspace only", async () => {
    const ws = await workspace();
    const other = await workspace();
    const original = await repo.insertInvoice(invoiceRow(ws.id, 1));
    const cancellation = await repo.insertInvoice(invoiceRow(ws.id, 2, { type: "cancellation", cancelsInvoiceId: original.id }));

    expect(await repo.findInvoice(ws.id, original.id)).toMatchObject({ cancelledById: cancellation.id, cancelledByNumber: "2026-0002", cancelsNumber: null });
    expect(await repo.findInvoice(ws.id, cancellation.id)).toMatchObject({ cancelledById: null, cancelsNumber: "2026-0001" });
    expect(await repo.findInvoice(other.id, original.id)).toBeNull();
    expect((await repo.listInvoices(ws.id, 10)).map((row) => row.number)).toEqual(["2026-0002", "2026-0001"]);
    expect((await repo.listForArchive(ws.id)).map((row) => row.number)).toEqual(["2026-0001", "2026-0002"]);
    expect(await repo.countInvoices(other.id)).toBe(0);
  });
});

describe("createDrizzleInvoiceRepository: logo and customer number (decisions/0079)", () => {
  const LOGO = (workspaceId: string, sha: string) => ({ storageKey: `workspaces/${workspaceId}/invoice-logos/${sha}.png`, sha256: sha, mime: "image/png" as const });

  it("freezes the logo and the customer number on the row at insert", async () => {
    const ws = await workspace();
    const row = await repo.insertInvoice(invoiceRow(ws.id, 1, { buyerCustomerNumber: "K-00001", logo: LOGO(ws.id, "c".repeat(64)) }));
    expect(row).toMatchObject({ buyerCustomerNumber: "K-00001", logoStorageKey: `workspaces/${ws.id}/invoice-logos/${"c".repeat(64)}.png`, logoSha256: "c".repeat(64), logoMime: "image/png" });
    const plain = await repo.insertInvoice(invoiceRow(ws.id, 2));
    expect(plain).toMatchObject({ buyerCustomerNumber: null, logoStorageKey: null, logoSha256: null, logoMime: null });
  });

  it("refuses a half-recorded logo or an unsupported type", async () => {
    const ws = await workspace();
    const { logo: _first, template: _firstTemplate, ...first } = invoiceRow(ws.id, 1);
    const { logo: _second, template: _secondTemplate, ...second } = invoiceRow(ws.id, 2);
    void [_first, _second, _firstTemplate, _secondTemplate];
    const partial = await db
      .insert(invoices)
      .values({ ...first, logoStorageKey: "k.png", logoSha256: null, logoMime: "image/png" })
      .catch((e: unknown) => e);
    expect(isDbError(partial, "check")).toBe(true);
    const svg = await db
      .insert(invoices)
      .values({ ...second, logoStorageKey: "k.svg", logoSha256: "d".repeat(64), logoMime: "image/svg+xml" as never })
      .catch((e: unknown) => e);
    expect(isDbError(svg, "check")).toBe(true);
  });

  it("sets, replaces and removes the workspace's logo without touching an issued invoice", async () => {
    const ws = await workspace();
    const other = await workspace();
    expect(await repo.findLogo(ws.id)).toBeNull();
    await repo.setLogo(ws.id, LOGO(ws.id, "c".repeat(64)));
    const issued = await repo.insertInvoice(invoiceRow(ws.id, 1, { logo: LOGO(ws.id, "c".repeat(64)) }));

    await repo.setLogo(ws.id, LOGO(ws.id, "d".repeat(64)));
    expect(await repo.findLogo(ws.id)).toEqual(LOGO(ws.id, "d".repeat(64)));
    expect(await repo.findLogo(other.id)).toBeNull();
    await repo.setLogo(ws.id, null);
    expect(await repo.findLogo(ws.id)).toBeNull();

    expect(await repo.findInvoice(ws.id, issued.id)).toMatchObject({ logoSha256: "c".repeat(64) });
  });
});

describe("createDrizzleInvoiceRepository: the invoice layout (decisions/0079's \"Own invoice template\")", () => {
  const SELLER = { managingDirectors: "Erika Muster", website: "muster.de", registerCourt: "Amtsgericht Berlin", registerNumber: "HRB 12345" };
  const HELL = { id: "hell" as const, version: 1, accentColor: "#0b6b48", seller: SELLER };

  it("freezes the layout on the row at insert: classic as just its id, hell with version, color and seller data", async () => {
    const ws = await workspace();
    const classic = await repo.insertInvoice(invoiceRow(ws.id, 1));
    expect(classic).toMatchObject({ templateId: "classic", templateVersion: null, templateAccentColor: null, templateSeller: null });
    const hell = await repo.insertInvoice(invoiceRow(ws.id, 2, { template: HELL }));
    expect(await repo.findInvoice(ws.id, hell.id)).toMatchObject({ templateId: "hell", templateVersion: 1, templateAccentColor: "#0b6b48", templateSeller: SELLER });
  });

  it("refuses an incomplete hell record, a bad color, an unknown layout, or classic with hell's data", async () => {
    const ws = await workspace();
    const base = (sequence: number) => {
      const { logo: _logo, template: _template, ...row } = invoiceRow(ws.id, sequence);
      void [_logo, _template];
      return row;
    };
    for (const [sequence, values] of [
      [1, { templateId: "hell", templateVersion: 1, templateAccentColor: "#0b6b48", templateSeller: null }],
      [2, { templateId: "hell", templateVersion: null, templateAccentColor: "#0b6b48", templateSeller: SELLER }],
      [3, { templateId: "hell", templateVersion: 1, templateAccentColor: "green", templateSeller: SELLER }],
      [4, { templateId: "hell", templateVersion: 1, templateAccentColor: "#0B6B48", templateSeller: SELLER }],
      [5, { templateId: "fancy" as never, templateVersion: null, templateAccentColor: null, templateSeller: null }],
      [6, { templateId: "classic", templateVersion: 1, templateAccentColor: null, templateSeller: null }],
    ] as const) {
      const err = await db
        .insert(invoices)
        .values({ ...base(sequence), ...values })
        .catch((e: unknown) => e);
      expect(isDbError(err, "check"), `case ${sequence}`).toBe(true);
    }
  });

  it("keeps the workspace's layout in invoice_settings, next to the logo, and changes nothing issued", async () => {
    const ws = await workspace();
    const other = await workspace();
    expect(await repo.findTemplateSettings(ws.id)).toEqual({ template: "classic", accentColor: null });
    const issued = await repo.insertInvoice(invoiceRow(ws.id, 1, { template: HELL }));

    await repo.setLogo(ws.id, { storageKey: `workspaces/${ws.id}/invoice-logos/${"c".repeat(64)}.png`, sha256: "c".repeat(64), mime: "image/png" });
    await repo.setTemplateSettings(ws.id, { template: "hell", accentColor: "#12a36b" });
    expect(await repo.findTemplateSettings(ws.id)).toEqual({ template: "hell", accentColor: "#12a36b" });
    // Setting the layout keeps the logo, and setting the logo keeps the layout.
    expect(await repo.findLogo(ws.id)).toMatchObject({ sha256: "c".repeat(64) });
    await repo.setLogo(ws.id, null);
    expect(await repo.findTemplateSettings(ws.id)).toEqual({ template: "hell", accentColor: "#12a36b" });
    await repo.setTemplateSettings(ws.id, { template: "classic", accentColor: null });
    expect(await repo.findTemplateSettings(ws.id)).toEqual({ template: "classic", accentColor: null });
    expect(await repo.findTemplateSettings(other.id)).toEqual({ template: "classic", accentColor: null });

    const badColor = await repo.setTemplateSettings(ws.id, { template: "hell", accentColor: "red" }).catch((e: unknown) => e);
    expect(isDbError(badColor, "check")).toBe(true);
    expect(await repo.findInvoice(ws.id, issued.id)).toMatchObject({ templateId: "hell", templateAccentColor: "#0b6b48" });
  });
});

describe("append-only (GoBD)", () => {
  let owner: Client;

  beforeAll(async () => {
    const url = process.env.DATABASE_URL_MIGRATE;
    if (!url) throw new Error("DATABASE_URL_MIGRATE is not set (the db test project's env should provide it)");
    owner = new Client({ connectionString: url });
    await owner.connect();
  });

  afterAll(async () => {
    await owner.end();
  });

  async function issued() {
    const ws = await workspace();
    const invoice = await repo.insertInvoice(invoiceRow(ws.id, 1));
    await repo.insertEvent({ workspaceId: ws.id, invoiceId: invoice.id, kind: "issued", relatedInvoiceId: null, actorUserId: null, actorEmail: "anna@muster.de" });
    return { ws, invoice };
  }

  it("the application's own role may neither update nor delete an invoice or an event", async () => {
    const { invoice } = await issued();
    for (const statement of [
      sql`update invoices set gross_cents = 1 where id = ${invoice.id}`,
      sql`delete from invoices where id = ${invoice.id}`,
      sql`update invoice_events set actor_email = 'x' where invoice_id = ${invoice.id}`,
      sql`delete from invoice_events where invoice_id = ${invoice.id}`,
    ]) {
      const err = await db.execute(statement).catch((e: unknown) => e);
      expect(isDbError(err, "forbidden")).toBe(true);
    }
  });

  it("not even the table owner may update, delete or truncate them", async () => {
    const { invoice } = await issued();
    await expect(owner.query("update invoices set gross_cents = 1 where id = $1", [invoice.id])).rejects.toThrow(/append-only/);
    // The frozen logo and customer number are no exception (decisions/0079).
    await expect(owner.query("update invoices set logo_storage_key = null, logo_sha256 = null, logo_mime = null where id = $1", [invoice.id])).rejects.toThrow(/append-only/);
    await expect(owner.query("update invoices set buyer_customer_number = 'K-99999' where id = $1", [invoice.id])).rejects.toThrow(/append-only/);
    // Nor is the frozen layout (decisions/0079's "Own invoice template").
    await expect(owner.query("update invoices set template_id = 'hell', template_version = 1, template_accent_color = '#000000', template_seller = '{}' where id = $1", [invoice.id])).rejects.toThrow(/append-only/);
    await expect(owner.query("delete from invoices where id = $1", [invoice.id])).rejects.toThrow(/append-only/);
    await expect(owner.query("update invoice_events set actor_email = 'x' where invoice_id = $1", [invoice.id])).rejects.toThrow(/append-only/);
    await expect(owner.query("delete from invoice_events where invoice_id = $1", [invoice.id])).rejects.toThrow(/append-only/);
    await expect(owner.query("truncate invoice_events")).rejects.toThrow(/append-only/);
    await expect(owner.query("truncate invoices cascade")).rejects.toThrow(/append-only/);
    expect(await repo.findInvoice(invoice.workspaceId, invoice.id)).toMatchObject({ grossCents: 22610 });
  });

  it("goes with its workspace: the deletion's cascade is the one DELETE allowed", async () => {
    const { ws, invoice } = await issued();
    await repo.insertInvoice(invoiceRow(ws.id, 2, { type: "cancellation", cancelsInvoiceId: invoice.id }));
    await repo.allocateSequence(ws.id, 2026);
    await repo.createDraft({ workspaceId: ws.id, createdByUserId: null, contactId: null, content: {} });

    // Through the application's own role, exactly like `WorkspaceUseCases.deleteWorkspace`.
    expect(await workspaces.delete(ws.id)).not.toBeNull();

    const counts = await owner.query(
      `select (select count(*) from invoices where workspace_id = $1) as invoices,
              (select count(*) from invoice_events where workspace_id = $1) as events,
              (select count(*) from invoice_number_sequences where workspace_id = $1) as sequences,
              (select count(*) from invoice_drafts where workspace_id = $1) as drafts`,
      [ws.id],
    );
    expect(counts.rows[0]).toEqual({ invoices: "0", events: "0", sequences: "0", drafts: "0" });
  });
});
