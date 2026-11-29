// Digipost's own invoice layout "hell" (decisions/0079-outgoing-invoices.md's "Own invoice
// template"), rendered for real through the renderer port: react-pdf, the bundled fonts, and the
// library's `toPdfA3`. What GoBD needs from it: the same input, logo and template render the same
// bytes (an issued invoice re-renders byte-identically from its frozen record), and the PDF is a
// ZUGFeRD file whose embedded XML is exactly the XML returned next to it.
import { existsSync } from "node:fs";
import path from "node:path";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { extractZugferdInvoiceFields } from "@/modules/documents";
import { decodeTextBytes, extractEmbeddedXml } from "@/modules/intake";
import {
  buildCancellationInput,
  buildInvoiceInput,
  DEFAULT_INVOICE_ACCENT_COLOR,
  emptyDraftContent,
  HELL_TEMPLATE_VERSION,
  InvoiceValidationError,
  templateSpecFor,
  type InvoiceTemplateSpec,
  type SellerProfile,
} from "@/modules/invoicing";
import { createEinvoiceRenderer } from "@/modules/invoicing/server";
import { HELL_FONT_DIR } from "@/modules/invoicing/server/templates/hell";

const SELLER: SellerProfile = {
  name: "Muster GmbH",
  addressLine1: "Hauptstraße 1",
  addressLine2: null,
  postalCode: "10115",
  city: "Berlin",
  country: "DE",
  vatId: "DE123456789",
  taxNumber: null,
  registerCourt: "Amtsgericht Berlin",
  registerNumber: "HRB 12345",
  ibans: ["DE89370400440532013000"],
};

const LINE = { name: "Beratung", description: "Workshop vor Ort", quantity: "2", unit: "HUR" as const, unitPrice: "95.00", vatRate: "19" as const };

const CONTENT = {
  ...emptyDraftContent(),
  buyer: { name: "Kunde KG", addressLine1: "Weg 2", addressLine2: "", postalCode: "50667", city: "Köln", country: "DE", vatId: "", email: "", orderReference: "", buyerReference: "" },
  deliveryDate: "2026-11-01",
  paymentIban: "DE89370400440532013000",
  lines: [LINE],
};

const HELL: InvoiceTemplateSpec = templateSpecFor(
  { template: "hell", accentColor: null },
  { managingDirectors: "Erika Muster, Max Muster", website: "muster.de", registerCourt: "Amtsgericht Berlin", registerNumber: "HRB 12345" },
);

const renderer = createEinvoiceRenderer();
const input = buildInvoiceInput({ number: "2026-0001", issueDate: "2026-11-05", seller: SELLER, content: CONTENT, buyerCustomerNumber: "K-00001" });

// Same `fetch` guard exception as einvoice-renderer.test.ts: react-pdf's layout engine loads its
// WebAssembly from a `data:` URL; every other URL still throws.
beforeAll(() => {
  vi.unstubAllGlobals();
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (request: RequestInfo | URL, init?: RequestInit) => {
    const url = request instanceof Request ? request.url : String(request);
    if (url.startsWith("data:")) return realFetch(request, init);
    throw new Error("Network access in a unit test. Inject `fetch` as a dependency instead.");
  });
});

describe("templateSpecFor", () => {
  it("is the library's classic template unless the workspace chose hell", () => {
    expect(templateSpecFor({ template: "classic", accentColor: "#ff0000" }, { managingDirectors: null, website: null, registerCourt: null, registerNumber: null })).toEqual({ id: "classic" });
  });

  it("freezes the current version, the accent color (or its default) and the seller data", () => {
    expect(HELL).toEqual({
      id: "hell",
      version: HELL_TEMPLATE_VERSION,
      accentColor: DEFAULT_INVOICE_ACCENT_COLOR,
      seller: { managingDirectors: "Erika Muster, Max Muster", website: "muster.de", registerCourt: "Amtsgericht Berlin", registerNumber: "HRB 12345" },
    });
  });
});

describe("the hell template's fonts", () => {
  it("ships its fonts and their OFL licences in the repository", () => {
    for (const file of [
      "plus-jakarta-sans-latin-400-normal.woff",
      "plus-jakarta-sans-latin-700-normal.woff",
      "hanken-grotesk-latin-600-normal.woff",
      "hanken-grotesk-latin-700-normal.woff",
      "OFL-PlusJakartaSans.txt",
      "OFL-HankenGrotesk.txt",
    ]) {
      expect(existsSync(path.join(HELL_FONT_DIR, file)), file).toBe(true);
    }
  });
});

describe("createEinvoiceRenderer with the hell template", () => {
  it("renders a ZUGFeRD PDF whose embedded XML is exactly the XML it returns, and the inbox reads it back", async () => {
    const rendered = await renderer.render(input, { template: HELL });
    expect(rendered.pageCount).toBe(1);
    expect(rendered.totals).toEqual({ netCents: 19000, vatCents: 3610, grossCents: 22610 });
    expect(Buffer.from(rendered.pdf.subarray(0, 5)).toString("latin1")).toBe("%PDF-");

    const lib = await import("@itegro/einvoice");
    const extracted = await lib.extractXml(rendered.pdf);
    expect(extracted).toEqual({ xml: rendered.xml, filename: "factur-x.xml" });
    expect(rendered.xml).toContain("Rn.: 2026-0001 Kn.: K-00001");

    const embedded = await extractEmbeddedXml(rendered.pdf);
    const fields = extractZugferdInvoiceFields(decodeTextBytes(embedded!));
    expect(fields).toMatchObject({ invoiceNumber: "2026-0001", sellerName: "Muster GmbH", totalAmountCents: 22610, currency: "EUR" });
  }, 60_000);

  it("is deterministic: the same input and template render the same bytes", async () => {
    const a = await renderer.render(input, { template: HELL });
    const b = await renderer.render(structuredClone(input), { template: structuredClone(HELL) });
    expect(Buffer.from(a.pdf).equals(Buffer.from(b.pdf))).toBe(true);
    expect(a.xml).toBe(b.xml);
  }, 60_000);

  it("renders differently from classic, and with another accent color or other seller data", async () => {
    const [hell, classic, green, directors] = await Promise.all([
      renderer.render(input, { template: HELL }),
      renderer.render(input, { template: { id: "classic" } }),
      renderer.render(input, { template: { ...HELL, accentColor: "#12a36b" } as InvoiceTemplateSpec }),
      renderer.render(input, { template: { ...HELL, seller: { ...(HELL as Extract<InvoiceTemplateSpec, { id: "hell" }>).seller, managingDirectors: "Erika Muster" } } as InvoiceTemplateSpec }),
    ]);
    // The XML is the same e-invoice in every layout.
    expect(new Set([hell.xml, classic.xml, green.xml, directors.xml]).size).toBe(1);
    const pdfs = [hell, classic, green, directors].map((rendered) => Buffer.from(rendered.pdf).toString("base64"));
    expect(new Set(pdfs).size).toBe(4);
  }, 60_000);

  it("lays a long invoice out over several pages", async () => {
    const long = buildInvoiceInput({
      number: "2026-0002",
      issueDate: "2026-11-05",
      seller: SELLER,
      content: { ...CONTENT, lines: Array.from({ length: 40 }, (_, index) => ({ ...LINE, name: `Leistung ${index + 1}` })) },
    });
    const rendered = await renderer.render(long, { template: HELL });
    expect(rendered.pageCount).toBeGreaterThan(1);
    const lib = await import("@itegro/einvoice");
    expect((await lib.extractXml(rendered.pdf))?.xml).toBe(rendered.xml);
  }, 60_000);

  it("renders the cancellation and a watermarked draft preview", async () => {
    const cancellation = await renderer.render(buildCancellationInput({ original: input, number: "2026-0003", issueDate: "2026-11-20" }), { template: HELL });
    expect(cancellation.totals.grossCents).toBe(-22610);
    const [draft, plain] = await Promise.all([renderer.render(input, { template: HELL, watermark: "ENTWURF" }), renderer.render(input, { template: HELL })]);
    expect(Buffer.from(draft.pdf).equals(Buffer.from(plain.pdf))).toBe(false);
  }, 60_000);

  it("refuses an invalid input like classic does", async () => {
    const broken = buildInvoiceInput({ number: "2026-0009", issueDate: "2026-11-05", seller: SELLER, content: { ...CONTENT, buyer: { ...CONTENT.buyer, name: "" } } });
    await expect(renderer.render(broken, { template: HELL })).rejects.toBeInstanceOf(InvoiceValidationError);
  }, 60_000);

  it("refuses a template version that is not in this code", async () => {
    await expect(renderer.render(input, { template: { ...HELL, version: HELL_TEMPLATE_VERSION + 1 } as InvoiceTemplateSpec })).rejects.toThrow(/version/);
  }, 60_000);
});
