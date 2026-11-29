// The company logo printed on invoices (decisions/0079-outgoing-invoices.md's "Logo and customer
// numbers"). Pure: decides from the bytes alone, never from a file name or a declared MIME type.
// `@itegro/einvoice` accepts PNG and baseline JPEG up to 2 MB (`LOGO_MAX_BYTES`,
// `LOGO_MIME_TYPES`) and rejects anything else with `IF-TEMPLATE-002`; the limits are repeated
// here (the library is only ever loaded on the server, through the renderer port) and the
// renderer's own `checkLogo` runs on every upload as well, which also catches what magic bytes
// cannot (a CMYK JPEG, which PDF/A-3 refuses).

export const INVOICE_LOGO_MIME_TYPES = ["image/png", "image/jpeg"] as const;
export type InvoiceLogoMime = (typeof INVOICE_LOGO_MIME_TYPES)[number];

/** The library's own limit (`LOGO_MAX_BYTES`, 2 MiB). */
export const INVOICE_LOGO_MAX_BYTES = 2 * 1024 * 1024;

export const INVOICE_LOGO_ERRORS = {
  empty: "logo_empty",
  tooLarge: "logo_too_large",
  unsupportedType: "logo_unsupported_type",
  /** The library refused it (`IF-TEMPLATE-002`), e.g. a CMYK JPEG. */
  rejected: "logo_rejected",
} as const;
export type InvoiceLogoError = (typeof INVOICE_LOGO_ERRORS)[keyof typeof INVOICE_LOGO_ERRORS];

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** The image type by magic bytes: the PNG signature, or a JPEG's SOI marker followed by a
 * marker byte. `null` for anything else (SVG, GIF, WebP, a renamed PDF, ...). */
export function detectLogoMime(bytes: Uint8Array): InvoiceLogoMime | null {
  if (bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return null;
}

export type InvoiceLogoCheck = { ok: true; mime: InvoiceLogoMime } | { ok: false; error: InvoiceLogoError };

export function validateInvoiceLogo(bytes: Uint8Array): InvoiceLogoCheck {
  if (bytes.length === 0) return { ok: false, error: INVOICE_LOGO_ERRORS.empty };
  if (bytes.length > INVOICE_LOGO_MAX_BYTES) return { ok: false, error: INVOICE_LOGO_ERRORS.tooLarge };
  const mime = detectLogoMime(bytes);
  if (!mime) return { ok: false, error: INVOICE_LOGO_ERRORS.unsupportedType };
  return { ok: true, mime };
}

export function logoExtension(mime: InvoiceLogoMime): "png" | "jpg" {
  return mime === "image/png" ? "png" : "jpg";
}

/** A logo as the renderer takes it. */
export type InvoiceLogo = { data: Uint8Array; mime: InvoiceLogoMime };
