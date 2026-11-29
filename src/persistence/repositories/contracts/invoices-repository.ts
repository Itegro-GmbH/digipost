// Owner: src/modules/invoicing (decisions/0079-outgoing-invoices.md). Contracts only: no Drizzle
// import besides type-only schema references.
//
// There is deliberately no update or delete method for `invoices`/`invoice_events`: both are
// append-only (GoBD), and the database refuses either anyway
// (`src/persistence/sql/invoices_append_only/invoices_append_only.sql`).
import type { InferSelectModel } from "drizzle-orm";
import type { InvoiceInput } from "@itegro/einvoice";

import type { InvoiceEventKind, InvoiceLogoMime, InvoiceTemplateSettings, InvoiceTemplateSpec, InvoiceType } from "@/modules/invoicing";
import type { invoiceDrafts, invoiceEvents, invoices, invoiceSettings } from "@/persistence/schema/invoices";

export type InvoiceDraftRow = InferSelectModel<typeof invoiceDrafts>;
export type InvoiceRow = InferSelectModel<typeof invoices>;
export type InvoiceEventRow = InferSelectModel<typeof invoiceEvents>;
export type InvoiceSettingsRow = InferSelectModel<typeof invoiceSettings>;

/** Where a logo's bytes live, as recorded on `invoice_settings` and frozen on `invoices`. */
export type StoredInvoiceLogo = { storageKey: string; sha256: string; mime: InvoiceLogoMime };

export type CreateInvoiceRow = {
  id: string;
  workspaceId: string;
  number: string;
  year: number;
  sequence: number;
  type: InvoiceType;
  cancelsInvoiceId: string | null;
  issueDate: string;
  dueDate: string | null;
  currency: string;
  netCents: number;
  vatCents: number;
  grossCents: number;
  buyerName: string;
  contactId: string | null;
  buyerCustomerNumber: string | null;
  einvoiceInput: InvoiceInput;
  pdfStorageKey: string;
  xmlStorageKey: string;
  pdfSha256: string;
  xmlSha256: string;
  /** The logo in effect at issue time, frozen with the invoice; `null` when none was set. */
  logo: StoredInvoiceLogo | null;
  /** The layout in effect at issue time, frozen with the invoice (`template_*` columns). */
  template: InvoiceTemplateSpec;
  documentId: string | null;
  createdByUserId: string | null;
  createdByEmail: string | null;
};

export type CreateInvoiceEventRow = {
  workspaceId: string;
  invoiceId: string;
  kind: InvoiceEventKind;
  relatedInvoiceId: string | null;
  actorUserId: string | null;
  actorEmail: string | null;
};

/** An issued row plus the number of its counterpart: the cancellation that cancels it, or
 * the invoice it cancels. */
export type InvoiceWithCounterpart = InvoiceRow & {
  cancelledById: string | null;
  cancelledByNumber: string | null;
  cancelsNumber: string | null;
};

export interface InvoiceRepository {
  createDraft(input: { workspaceId: string; createdByUserId: string | null; contactId: string | null; content: unknown }): Promise<InvoiceDraftRow>;
  findDraft(workspaceId: string, id: string): Promise<InvoiceDraftRow | null>;
  /** Newest edit first. */
  listDrafts(workspaceId: string): Promise<InvoiceDraftRow[]>;
  /** `null` when no such draft exists in this workspace. */
  updateDraft(workspaceId: string, id: string, patch: { contactId: string | null; content: unknown }): Promise<InvoiceDraftRow | null>;
  /** `false` when no such draft exists in this workspace. */
  deleteDraft(workspaceId: string, id: string): Promise<boolean>;

  /** The next number of `year` in this workspace's range, starting at 1. Must run inside the
   * transaction that inserts the invoice: the sequence row stays locked until it commits, and
   * a rollback returns the number (the range stays gapless). */
  allocateSequence(workspaceId: string, year: number): Promise<number>;

  insertInvoice(row: CreateInvoiceRow): Promise<InvoiceRow>;
  findInvoice(workspaceId: string, id: string): Promise<InvoiceWithCounterpart | null>;
  /** The cancellation of `invoiceId`, or `null`. */
  findCancellationOf(workspaceId: string, invoiceId: string): Promise<InvoiceRow | null>;
  /** Newest number first. */
  listInvoices(workspaceId: string, limit: number): Promise<InvoiceWithCounterpart[]>;
  countInvoices(workspaceId: string): Promise<number>;
  /** Every issued row, oldest number first (the archive download). */
  listForArchive(workspaceId: string): Promise<Pick<InvoiceRow, "id" | "number" | "type" | "pdfStorageKey" | "xmlStorageKey">[]>;

  insertEvent(row: CreateInvoiceEventRow): Promise<void>;
  /** Oldest first. */
  listEvents(workspaceId: string, invoiceId: string): Promise<InvoiceEventRow[]>;

  /** The workspace's current invoice logo, or `null` when none is set. */
  findLogo(workspaceId: string): Promise<StoredInvoiceLogo | null>;
  /** Sets (`logo`) or removes (`null`) the workspace's current invoice logo. Touches only
   * `invoice_settings`: an issued invoice keeps the logo it recorded. */
  setLogo(workspaceId: string, logo: StoredInvoiceLogo | null): Promise<void>;
  /** The workspace's current layout and accent color; the defaults (`classic`, no color) when
   * it has no settings row. */
  findTemplateSettings(workspaceId: string): Promise<InvoiceTemplateSettings>;
  /** Sets the layout and accent color for future invoices. Touches only `invoice_settings`. */
  setTemplateSettings(workspaceId: string, settings: InvoiceTemplateSettings): Promise<void>;
}
