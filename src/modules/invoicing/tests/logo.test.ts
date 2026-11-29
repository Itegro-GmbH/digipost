import { describe, expect, it } from "vitest";

import { detectLogoMime, INVOICE_LOGO_MAX_BYTES, logoExtension, validateInvoiceLogo } from "@/modules/invoicing";

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d];
const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10];

describe("detectLogoMime", () => {
  it("recognizes PNG and JPEG by their magic bytes", () => {
    expect(detectLogoMime(new Uint8Array(PNG_HEAD))).toBe("image/png");
    expect(detectLogoMime(new Uint8Array(JPEG_HEAD))).toBe("image/jpeg");
  });

  it("refuses SVG, GIF, WebP, PDF and truncated headers, whatever the file is called", () => {
    const encode = (text: string) => new TextEncoder().encode(text);
    expect(detectLogoMime(encode("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"))).toBeNull();
    expect(detectLogoMime(encode("GIF89a"))).toBeNull();
    expect(detectLogoMime(encode("RIFF\u0000\u0000\u0000\u0000WEBP"))).toBeNull();
    expect(detectLogoMime(encode("%PDF-1.7"))).toBeNull();
    expect(detectLogoMime(new Uint8Array(PNG_HEAD.slice(0, 7)))).toBeNull();
    expect(detectLogoMime(new Uint8Array([0xff, 0xd8]))).toBeNull();
  });
});

describe("validateInvoiceLogo", () => {
  it("accepts a PNG or JPEG up to exactly 2 MiB", () => {
    const atLimit = new Uint8Array(INVOICE_LOGO_MAX_BYTES);
    atLimit.set(PNG_HEAD);
    expect(validateInvoiceLogo(atLimit)).toEqual({ ok: true, mime: "image/png" });
    expect(validateInvoiceLogo(new Uint8Array(JPEG_HEAD))).toEqual({ ok: true, mime: "image/jpeg" });
  });

  it("refuses an empty file, one byte over the limit, and an unsupported type", () => {
    expect(validateInvoiceLogo(new Uint8Array(0))).toEqual({ ok: false, error: "logo_empty" });
    const tooLarge = new Uint8Array(INVOICE_LOGO_MAX_BYTES + 1);
    tooLarge.set(PNG_HEAD);
    expect(validateInvoiceLogo(tooLarge)).toEqual({ ok: false, error: "logo_too_large" });
    expect(validateInvoiceLogo(new TextEncoder().encode("<svg/>"))).toEqual({ ok: false, error: "logo_unsupported_type" });
  });

  it("names the stored object's extension after the detected type", () => {
    expect(logoExtension("image/png")).toBe("png");
    expect(logoExtension("image/jpeg")).toBe("jpg");
  });
});
