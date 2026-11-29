import "server-only";

// The `InvoiceRenderer` port's one real adapter (decisions/0079-outgoing-invoices.md), on top
// of `@itegro/einvoice`: cent-exact calculation, the EN 16931 rule checks, the CII XML (checked
// against the official Schematron rules in-process) and the PDF/A-3B with that XML embedded
// (ZUGFeRD). No network access, no credentials. The library is deterministic: the same input
// renders a byte-identical PDF, which is what makes the stored input a complete record.
//
// Loaded lazily (`import()` on first use), never at module load: the composition root imports
// this file for every request, and the library pulls in SaxonJS, react-pdf and pdf-lib, which
// would otherwise slow down every route's cold start, not only the invoicing ones.
//
// Two layouts (decisions/0079's "Own invoice template", `core/templates.ts`): `classic` is the
// library's own `generate()`; `hell` is Digipost's react-pdf layout (`./templates/hell.ts`), built
// only from the library's public API: `generateXml` (validated CII XML), `toViewModel` (every
// text), and `toPdfA3` with a fixed creation date and a document id over the XML and the
// template's fingerprint, the same determinism `generate()` has.
import { createHash } from "node:crypto";

import type { InvoiceInput, Violation } from "@itegro/einvoice";

import type { InvoiceLogo } from "../core/logo";
import { InvoiceValidationError, type InvoiceRenderer, type RenderedInvoice } from "../core/ports";
import { HELL_TEMPLATE_VERSION, type InvoiceTemplateSpec } from "../core/templates";
import type { InvoiceTotalsCents, InvoiceViolation } from "../core/types";

/** The library's money type is decimal.js; amounts here are always 2-decimal results. */
type DecimalLike = { times(value: number): { toNumber(): number } };

function toCents(value: DecimalLike): number {
  return Math.round(value.times(100).toNumber());
}

function toViolations(violations: readonly Violation[]): InvoiceViolation[] {
  return violations.map((violation) => ({ rule: violation.rule, path: violation.path, message: violation.message }));
}

type Einvoice = typeof import("@itegro/einvoice");
let library: Promise<Einvoice> | undefined;

function loadLibrary(): Promise<Einvoice> {
  library ??= import("@itegro/einvoice");
  return library;
}

function totalsOf(lib: Einvoice, input: InvoiceInput): InvoiceTotalsCents {
  const { totals } = lib.calculate(lib.normalize(input));
  return { netCents: toCents(totals.taxExclusiveAmount), vatCents: toCents(totals.taxTotal), grossCents: toCents(totals.taxInclusiveAmount) };
}

type HellSpec = Extract<InvoiceTemplateSpec, { id: "hell" }>;

/** Everything about the `hell` layout that changes the PDF besides the XML, as a stable string
 * (fixed key order, logo bytes as SHA-256): part of the document id. */
export function hellTemplateFingerprint(spec: HellSpec, logo: InvoiceLogo | undefined): string {
  return JSON.stringify({
    template: spec.id,
    version: spec.version,
    accentColor: spec.accentColor,
    seller: {
      managingDirectors: spec.seller.managingDirectors,
      website: spec.seller.website,
      registerCourt: spec.seller.registerCourt,
      registerNumber: spec.seller.registerNumber,
    },
    logo: logo ? { mime: logo.mime, sha256: createHash("sha256").update(logo.data).digest("hex") } : null,
  });
}

async function renderHell(lib: Einvoice, input: InvoiceInput, spec: HellSpec, logo: InvoiceLogo | undefined, watermark: string | undefined): Promise<RenderedInvoice> {
  // Only the current layout exists in code; an older version is re-rendered from its git
  // revision (the archived PDF and its hash stay the record either way).
  if (spec.version !== HELL_TEMPLATE_VERSION) throw new Error(`invoice template "hell" version ${spec.version} is not available (current: ${HELL_TEMPLATE_VERSION})`);
  if (logo) {
    const violations = lib.checkLogo({ data: logo.data, mime: logo.mime });
    if (violations.length > 0) throw new lib.InvoiceError(violations);
  }
  // Validates (throws `InvoiceError`) and checks the XML against the Schematron rules, exactly
  // like `generate()` does before it renders anything.
  const { xml, profile } = await lib.generateXml(input);
  const calculated = lib.calculate(lib.normalize(input));
  const vm = lib.toViewModel(calculated, { locale: "de" });
  const { renderHellBasePdf } = await import("./templates/hell");
  const base = await renderHellBasePdf({
    vm,
    accentColor: spec.accentColor,
    seller: spec.seller,
    bank: { iban: calculated.payment?.iban ?? null, bic: calculated.payment?.bic ?? null },
    taxIds: { vatId: calculated.seller.vatId ?? null, taxNumber: calculated.seller.taxNumber ?? null },
    ...(logo ? { logo } : {}),
    ...(watermark ? { watermark } : {}),
  });
  const pdf = await lib.toPdfA3(base.pdf, {
    xml,
    profile,
    meta: {
      title: `${vm.title} ${calculated.number}`,
      author: calculated.seller.name,
      subject: vm.texts.pdfSubject.replace("{title}", vm.title).replace("{number}", calculated.number).replace("{date}", vm.issueDate),
      creationDate: new Date(`${calculated.issueDate}T00:00:00Z`),
      invoiceNumber: calculated.number,
    },
    documentId: lib.documentId([xml, hellTemplateFingerprint(spec, logo), String(spec.version), watermark ?? ""]),
  });
  const { totals } = calculated;
  return {
    pdf,
    xml,
    pageCount: base.pages,
    totals: { netCents: toCents(totals.taxExclusiveAmount), vatCents: toCents(totals.taxTotal), grossCents: toCents(totals.taxInclusiveAmount) },
  };
}

export function createEinvoiceRenderer(): InvoiceRenderer {
  return {
    async check(input) {
      const lib = await loadLibrary();
      try {
        const calculated = lib.calculate(lib.normalize(input));
        const { violations } = lib.validate(calculated);
        const { totals } = calculated;
        return {
          violations: toViolations(violations),
          totals: { netCents: toCents(totals.taxExclusiveAmount), vatCents: toCents(totals.taxTotal), grossCents: toCents(totals.taxInclusiveAmount) },
        };
      } catch (err) {
        if (err instanceof lib.InvoiceError) return { violations: toViolations(err.violations), totals: null };
        throw err;
      }
    },

    async render(input, options) {
      const lib = await loadLibrary();
      try {
        const template = options?.template ?? { id: "classic" };
        if (template.id === "hell") return await renderHell(lib, input, template, options?.logo, options?.watermark);
        // The Factur-X Schematron rule sets are not installed (their licence forbids
        // redistribution, decisions/0079): the XML is still checked against EN 16931, which is
        // complete for this profile, and the library's `IF-WARN-100` saying so is expected.
        const result = await lib.generate(input, {
          template: { template: "classic", ...(options?.logo ? { logo: { data: options.logo.data, mime: options.logo.mime } } : {}) },
          ...(options?.watermark ? { watermark: options.watermark } : {}),
        });
        return { pdf: result.pdf, xml: result.xml, pageCount: result.meta.pages, totals: totalsOf(lib, input) };
      } catch (err) {
        if (err instanceof lib.InvoiceError) throw new InvoiceValidationError(toViolations(err.violations));
        throw err;
      }
    },

    async checkLogo(logo) {
      const lib = await loadLibrary();
      return toViolations(lib.checkLogo({ data: logo.data, mime: logo.mime }));
    },
  };
}

let renderer: InvoiceRenderer | undefined;

/** Lazy singleton, the same shape as `getObjectStorage()`: the composition root binds it. */
export function getInvoiceRenderer(): InvoiceRenderer {
  renderer ??= createEinvoiceRenderer();
  return renderer;
}
