// The e-invoice port (decisions/0079-outgoing-invoices.md). Implemented by
// `server/einvoice-renderer.ts` on top of `@itegro/einvoice`; use cases only ever see this
// interface, so they stay free of the library's runtime (SaxonJS, react-pdf, pdf-lib).
import type { InvoiceInput } from "@itegro/einvoice";

import type { InvoiceLogo } from "./logo";
import type { InvoiceTemplateSpec } from "./templates";
import type { InvoiceTotalsCents, InvoiceViolation } from "./types";

export type InvoiceCheckResult = {
  /** Empty when the input is a valid EN 16931 invoice. */
  violations: InvoiceViolation[];
  /** `null` when the input is too broken to calculate at all. */
  totals: InvoiceTotalsCents | null;
};

export type RenderedInvoice = {
  /** PDF/A-3B with the CII XML embedded as `factur-x.xml` (ZUGFeRD). */
  pdf: Uint8Array;
  xml: string;
  pageCount: number;
  totals: InvoiceTotalsCents;
};

/** Thrown by `render` when the library rejects the input. */
export class InvoiceValidationError extends Error {
  override readonly name = "InvoiceValidationError";

  constructor(readonly violations: InvoiceViolation[]) {
    super(`invoice input rejected: ${violations.map((violation) => violation.rule).join(", ")}`);
  }
}

export type RenderOptions = {
  /** For the draft preview only. */
  watermark?: string;
  /** The company logo (top right in `classic`, top left in `hell`). Part of what makes a render
   * reproducible: an issued invoice re-renders byte-identically only with the same logo bytes. */
  logo?: InvoiceLogo;
  /** The layout (`./templates.ts`); `classic` when omitted. Also part of the reproducible
   * record: an issued invoice freezes it. */
  template?: InvoiceTemplateSpec;
};

export interface InvoiceRenderer {
  /** Validates and calculates without rendering anything (the editor's "Prüfen"). */
  check(input: InvoiceInput): Promise<InvoiceCheckResult>;
  /** Validates, renders, and checks the XML against the official Schematron rules. Throws
   * `InvoiceValidationError` for an invalid input (or logo, `IF-TEMPLATE-002`). Deterministic:
   * the same input, logo and template render the same bytes. */
  render(input: InvoiceInput, options?: RenderOptions): Promise<RenderedInvoice>;
  /** The library's own check of a logo (`IF-TEMPLATE-002`: not a valid PNG/JPEG for its MIME
   * type, or a CMYK JPEG PDF/A-3 refuses). Empty when it can be drawn. */
  checkLogo(logo: InvoiceLogo): Promise<InvoiceViolation[]>;
}
