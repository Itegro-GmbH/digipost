// Neutral entrypoint of src/modules/invoicing (decisions/0079-outgoing-invoices.md): the pure
// domain (types, numbering, the draft-to-e-invoice mapping, the renderer port) used by
// `src/persistence/use-cases/invoices-use-cases.ts` and `src/persistence/schema/invoices.ts`.
// No `@itegro/einvoice` runtime import is reachable from here, only its types.
export * from "./core/types";
export { addDays, formatInvoiceNumber, issueDateFor, yearOfIsoDate } from "./core/numbering";
export {
  draftIdInputSchema,
  invoiceTemplateSettingsInputSchema,
  emptyDraftContent,
  invoiceDraftContentSchema,
  invoiceIdInputSchema,
  MAX_INVOICE_LINES,
  MAX_PAYMENT_TERM_DAYS,
  parseStoredDraftContent,
  updateDraftInputSchema,
} from "./core/schemas";
export {
  buildCancellationInput,
  buildInvoiceInput,
  checkDraft,
  INVOICE_CURRENCY,
  INVOICE_PROFILE,
  missingSellerFields,
  paymentReference,
  paymentTermsText,
  type SellerProfile,
} from "./core/einvoice-input";
export { InvoiceValidationError, type InvoiceCheckResult, type InvoiceRenderer, type RenderedInvoice, type RenderOptions } from "./core/ports";
export {
  detectLogoMime,
  INVOICE_LOGO_ERRORS,
  INVOICE_LOGO_MAX_BYTES,
  INVOICE_LOGO_MIME_TYPES,
  logoExtension,
  validateInvoiceLogo,
  type InvoiceLogo,
  type InvoiceLogoCheck,
  type InvoiceLogoError,
  type InvoiceLogoMime,
} from "./core/logo";
export {
  DEFAULT_INVOICE_ACCENT_COLOR,
  DEFAULT_INVOICE_TEMPLATE,
  DEFAULT_INVOICE_TEMPLATE_SETTINGS,
  HELL_TEMPLATE_VERSION,
  INVOICE_TEMPLATES,
  normalizeAccentColor,
  templateSpecFor,
  type InvoiceTemplateId,
  type InvoiceTemplateSeller,
  type InvoiceTemplateSettings,
  type InvoiceTemplateSpec,
} from "./core/templates";
export { invoiceFileName } from "./core/file-names";
export { locateViolation, VIOLATION_FIELDS, type LocatedViolation, type ViolationField } from "./core/violation-fields";
export { INVOICE_ACTION_ERROR_CODES, type InvoiceActionErrorCode } from "./core/error-codes";
