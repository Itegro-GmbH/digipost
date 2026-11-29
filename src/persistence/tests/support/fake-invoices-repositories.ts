// Typed in-memory fake for `InvoiceRepository` (WEBAPP_TEMPLATE_SPEC.md §10.2), owner
// src/modules/invoicing (decisions/0079-outgoing-invoices.md). Like the real tables it offers no
// way to change or remove an issued row. `snapshot`/`restore` let a test's Unit of Work roll the
// fake back when a transaction throws, the way Postgres would.
import { DEFAULT_INVOICE_TEMPLATE_SETTINGS, type InvoiceTemplateSettings } from "@/modules/invoicing";
import type { InvoiceDraftRow, InvoiceEventRow, InvoiceRepository, InvoiceRow, StoredInvoiceLogo } from "@/persistence/repositories/contracts";

type State = {
  drafts: InvoiceDraftRow[];
  invoices: InvoiceRow[];
  events: InvoiceEventRow[];
  sequences: Map<string, number>;
  logos: Map<string, StoredInvoiceLogo>;
  templates: Map<string, InvoiceTemplateSettings>;
};

export function createFakeInvoiceRepository(): {
  repo: InvoiceRepository;
  state: State;
  snapshot(): State;
  restore(snapshot: State): void;
} {
  const state: State = { drafts: [], invoices: [], events: [], sequences: new Map(), logos: new Map(), templates: new Map() };

  function withCounterpart(row: InvoiceRow) {
    const cancellation = state.invoices.find((other) => other.workspaceId === row.workspaceId && other.cancelsInvoiceId === row.id) ?? null;
    const original = row.cancelsInvoiceId ? (state.invoices.find((other) => other.workspaceId === row.workspaceId && other.id === row.cancelsInvoiceId) ?? null) : null;
    return { ...row, cancelledById: cancellation?.id ?? null, cancelledByNumber: cancellation?.number ?? null, cancelsNumber: original?.number ?? null };
  }

  const repo: InvoiceRepository = {
    async createDraft(input) {
      const at = new Date();
      const row: InvoiceDraftRow = { id: crypto.randomUUID(), createdAt: at, updatedAt: at, ...input };
      state.drafts.push(row);
      return row;
    },
    async findDraft(workspaceId, id) {
      return state.drafts.find((row) => row.workspaceId === workspaceId && row.id === id) ?? null;
    },
    async listDrafts(workspaceId) {
      return state.drafts.filter((row) => row.workspaceId === workspaceId);
    },
    async updateDraft(workspaceId, id, patch) {
      const row = state.drafts.find((draft) => draft.workspaceId === workspaceId && draft.id === id);
      if (!row) return null;
      Object.assign(row, patch, { updatedAt: new Date() });
      return row;
    },
    async deleteDraft(workspaceId, id) {
      const index = state.drafts.findIndex((row) => row.workspaceId === workspaceId && row.id === id);
      if (index < 0) return false;
      state.drafts.splice(index, 1);
      return true;
    },
    async allocateSequence(workspaceId, year) {
      const key = `${workspaceId}:${year}`;
      const next = (state.sequences.get(key) ?? 0) + 1;
      state.sequences.set(key, next);
      return next;
    },
    async insertInvoice({ logo, template, ...input }) {
      if (state.invoices.some((row) => row.workspaceId === input.workspaceId && row.number === input.number)) throw new Error("duplicate invoice number");
      const row: InvoiceRow = {
        ...input,
        logoStorageKey: logo?.storageKey ?? null,
        logoSha256: logo?.sha256 ?? null,
        logoMime: logo?.mime ?? null,
        templateId: template.id,
        templateVersion: template.id === "hell" ? template.version : null,
        templateAccentColor: template.id === "hell" ? template.accentColor : null,
        templateSeller: template.id === "hell" ? template.seller : null,
        createdAt: new Date(),
      };
      state.invoices.push(row);
      return row;
    },
    async findInvoice(workspaceId, id) {
      const row = state.invoices.find((invoice) => invoice.workspaceId === workspaceId && invoice.id === id);
      return row ? withCounterpart(row) : null;
    },
    async findCancellationOf(workspaceId, invoiceId) {
      return state.invoices.find((row) => row.workspaceId === workspaceId && row.cancelsInvoiceId === invoiceId) ?? null;
    },
    async listInvoices(workspaceId, limit) {
      return state.invoices
        .filter((row) => row.workspaceId === workspaceId)
        .sort((a, b) => b.year - a.year || b.sequence - a.sequence)
        .slice(0, limit)
        .map(withCounterpart);
    },
    async countInvoices(workspaceId) {
      return state.invoices.filter((row) => row.workspaceId === workspaceId).length;
    },
    async listForArchive(workspaceId) {
      return state.invoices
        .filter((row) => row.workspaceId === workspaceId)
        .sort((a, b) => a.year - b.year || a.sequence - b.sequence)
        .map(({ id, number, type, pdfStorageKey, xmlStorageKey }) => ({ id, number, type, pdfStorageKey, xmlStorageKey }));
    },
    async insertEvent(input) {
      state.events.push({ id: crypto.randomUUID(), createdAt: new Date(), ...input });
    },
    async listEvents(workspaceId, invoiceId) {
      return state.events.filter((row) => row.workspaceId === workspaceId && row.invoiceId === invoiceId);
    },
    async findLogo(workspaceId) {
      return state.logos.get(workspaceId) ?? null;
    },
    async setLogo(workspaceId, logo) {
      if (logo) state.logos.set(workspaceId, logo);
      else state.logos.delete(workspaceId);
    },
    async findTemplateSettings(workspaceId) {
      return { ...(state.templates.get(workspaceId) ?? DEFAULT_INVOICE_TEMPLATE_SETTINGS) };
    },
    async setTemplateSettings(workspaceId, settings) {
      state.templates.set(workspaceId, { ...settings });
    },
  };

  return {
    repo,
    state,
    snapshot: () => ({
      drafts: state.drafts.map((row) => ({ ...row })),
      invoices: [...state.invoices],
      events: [...state.events],
      sequences: new Map(state.sequences),
      logos: new Map(state.logos),
      templates: new Map(state.templates),
    }),
    restore(snapshot) {
      state.drafts.splice(0, state.drafts.length, ...snapshot.drafts);
      state.invoices.splice(0, state.invoices.length, ...snapshot.invoices);
      state.events.splice(0, state.events.length, ...snapshot.events);
      state.sequences.clear();
      for (const [key, value] of snapshot.sequences) state.sequences.set(key, value);
      state.logos.clear();
      for (const [key, value] of snapshot.logos) state.logos.set(key, value);
      state.templates.clear();
      for (const [key, value] of snapshot.templates) state.templates.set(key, value);
    },
  };
}
