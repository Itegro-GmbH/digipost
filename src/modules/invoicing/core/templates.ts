// The invoice layouts a workspace can choose (decisions/0079-outgoing-invoices.md's "Own invoice
// template"). Pure: the ids, the version constant of Digipost's own template, the accent color
// rule, and the shape of what an issued invoice freezes so it re-renders byte-identically.
//
// - `classic`: `@itegro/einvoice`'s own `classic` template, exactly as before (the default, and
//   what every invoice issued before this setting existed used).
// - `hell`: Digipost's own react-pdf layout (`server/templates/hell.ts`), rendered from the
//   library's public view model and turned into a PDF/A-3B by the library's `toPdfA3`.

export const INVOICE_TEMPLATES = ["classic", "hell"] as const;
export type InvoiceTemplateId = (typeof INVOICE_TEMPLATES)[number];

export const DEFAULT_INVOICE_TEMPLATE: InvoiceTemplateId = "classic";

/**
 * The version of the `hell` layout. Bump it with EVERY visible change to
 * `server/templates/hell.ts` (spacing, colors, fonts, texts): it is frozen on each issued invoice
 * and is part of the PDF's document id, so an invoice issued with version 1 states that it was
 * laid out by version 1. Re-rendering an old version byte-identically needs that version's code
 * (git history); the archived PDF and its SHA-256 stay the record either way.
 */
export const HELL_TEMPLATE_VERSION = 1;

/** The accent color of the `hell` layout when none is set (a dark green). */
export const DEFAULT_INVOICE_ACCENT_COLOR = "#0b6b48";

const ACCENT_COLOR_PATTERN = /^#[0-9a-f]{6}$/;

/** `#rrggbb`, lower case. Anything else is refused (the database checks the same pattern). */
export function normalizeAccentColor(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  return ACCENT_COLOR_PATTERN.test(normalized) ? normalized : null;
}

/**
 * The seller data the `hell` footer and header print that the stored e-invoice input does not
 * hold: the managing directors (section 35a GmbHG), the website, and the register court and
 * number as separate parts (the input only has them joined as BT-30). Frozen on the invoice row.
 */
export type InvoiceTemplateSeller = {
  managingDirectors: string | null;
  website: string | null;
  registerCourt: string | null;
  registerNumber: string | null;
};

/** What the renderer needs to lay out an invoice, beyond the input and the logo. */
export type InvoiceTemplateSpec =
  | { id: "classic" }
  | { id: "hell"; version: number; accentColor: string; seller: InvoiceTemplateSeller };

/** The workspace's current choice (`invoice_settings`). */
export type InvoiceTemplateSettings = { template: InvoiceTemplateId; accentColor: string | null };

export const DEFAULT_INVOICE_TEMPLATE_SETTINGS: InvoiceTemplateSettings = { template: DEFAULT_INVOICE_TEMPLATE, accentColor: null };

/** The spec an invoice issued (or previewed) right now gets from the workspace's settings. */
export function templateSpecFor(settings: InvoiceTemplateSettings, seller: InvoiceTemplateSeller): InvoiceTemplateSpec {
  if (settings.template === "classic") return { id: "classic" };
  return { id: "hell", version: HELL_TEMPLATE_VERSION, accentColor: settings.accentColor ?? DEFAULT_INVOICE_ACCENT_COLOR, seller };
}
