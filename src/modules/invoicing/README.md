# src/modules/invoicing

Document type: reference
Lifecycle: active
Owner: src/modules/invoicing
Scope: Writing invoices: drafts, "Festschreiben" into a numbered ZUGFeRD invoice, the full
cancellation ("Stornorechnung"), the archive download, and the `/dashboard/invoices/**` pages
Canonical responsibility: Issuing a workspace's own invoices, numbering them without gaps, and
keeping every issued one unchanged (GoBD)
Maintenance triggers:
- The number format, the issue-date rule, or the cancellation type code changes
- `@itegro/einvoice` is upgraded, or its input model changes
- A new VAT treatment, unit, or draft field is added (`de.json`'s `Invoicing`)
- A new write path touches `invoices` or `invoice_events`
- The logo limits, its storage, or what an issued invoice freezes of it change
- Any visible change to `server/templates/hell.ts` (bump `HELL_TEMPLATE_VERSION`), or what an
  issued invoice freezes of its layout
Last verified: 2026-11-29, decisions/0079-outgoing-invoices.md's "Own invoice template and payment
reference" (the `hell` layout, its fonts, the frozen `template_*` columns, `Rn.: ... Kn.: ...`).
Previously 2026-11-29, decisions/0079-outgoing-invoices.md's "Logo and customer numbers"
(the invoice logo, the buyer's customer number as BT-46, "Als Kontakt anlegen"). Previously
2026-11-05, decisions/0079-outgoing-invoices.md (initial implementation)

## Purpose

Every member writes invoices here (`invoices.manage`, both roles). A draft is edited freely; "Prüfen"
shows what is still missing, "Vorschau" the PDF with an "ENTWURF" watermark, and "Festschreiben"
issues it: today's date, the next number of the year (`2026-0001`), a ZUGFeRD PDF/A-3B with the
CII XML embedded, archived together with the XML and an inbox document. From then on the invoice
can only be cancelled, by a new numbered correction invoice. See
decisions/0079-outgoing-invoices.md for every decision behind this.

Since 2026-11-29 (decisions/0079's "Logo and customer numbers"): an admin sets a company logo on
"Firmendaten" (drawn top right by the `classic` template, frozen on every issued invoice), and an
invoice to a saved contact carries that contact's customer number (`K-00001`, assigned by
`src/modules/contacts` at "Festschreiben") as the buyer identifier BT-46, which the template
prints as "Kundennummer". A freehand buyer can be saved with "Als Kontakt anlegen"; without a
contact, the invoice simply has no customer number.

Since 2026-11-29 as well (decisions/0079's "Own invoice template and payment reference"): an admin
chooses the layout on "Firmendaten" ("Rechnungsvorlage"): `classic` (the library's own, the
default) or `hell` (Digipost's own react-pdf layout, logo top left, an accent color, the managing
directors and the bank in the footer). Each issued invoice freezes its layout, and for `hell` the
layout's version, color and the seller data it printed. The payment reference ("Verwendungszweck",
BT-83) is `Rn.: <number> Kn.: <customer number>`, or `Rn.: <number>` without a customer number.

## Layout

- `core/types.ts`: the closed value sets (invoice types, event kinds, VAT rates, tax exemptions,
  units, missing seller fields) and the view shapes.
- `core/numbering.ts`: `formatInvoiceNumber`, `issueDateFor` (Europe/Berlin), `addDays`.
- `core/schemas.ts`: the draft content's Zod schema (shape only: a draft may be incomplete), the
  action inputs, `emptyDraftContent`.
- `core/einvoice-input.ts`: `buildInvoiceInput` (draft plus company profile to the library's
  `InvoiceInput`), `buildCancellationInput` (the stored input of an issued invoice to its full
  cancellation, type 384, quantities negated), `checkDraft` (our own `DP-INV-*` checks),
  `missingSellerFields`, `paymentReference` (BT-83). Type-only imports from `@itegro/einvoice`.
- `core/ports.ts`: the `InvoiceRenderer` port (`check`, `render` with an optional watermark,
  logo and layout, `checkLogo`) and `InvoiceValidationError`.
- `core/templates.ts`: the layouts (`INVOICE_TEMPLATES`: `classic`, `hell`), `HELL_TEMPLATE_VERSION`
  (bump it with every visible change to the `hell` layout), the default accent color,
  `normalizeAccentColor`, `templateSpecFor` (settings plus seller data to what the renderer and
  the invoice row get), `InvoiceTemplateSeller`.
- `core/logo.ts`: the logo's limits (PNG/JPEG, 2 MiB), `detectLogoMime` (magic bytes),
  `validateInvoiceLogo`, `INVOICE_LOGO_ERRORS`.
- `core/violation-fields.ts`: maps a violation's input path to the editor field it concerns, so
  the UI explains it in German instead of showing the library's English message.
- `core/file-names.ts`, `core/error-codes.ts`.
- `server/einvoice-renderer.ts`: the one adapter of the port, on `@itegro/einvoice` (`check`
  without rendering, `render` with Schematron validation): `classic` through the library's
  `generate()`, `hell` through `generateXml`, `toViewModel`, `./templates/hell.ts` and `toPdfA3`
  with a fixed creation date and a document id over the XML and the layout's fingerprint. The
  only runtime import of the library.
- `server/templates/hell.ts`: the `hell` layout (react-pdf, layout only, every text from the
  library's view model or the frozen seller data); registers its fonts from `assets/fonts/`.
- `assets/fonts/`: Plus Jakarta Sans (400, 700) and Hanken Grotesk (600, 700), latin-subset WOFF,
  SIL OFL 1.1 (the licence files next to them). Read by path at runtime, so `next.config.ts`
  traces them (`outputFileTracingIncludes`).
- `server/read-models.ts`: the page projections. `server/archive.ts`: the ZIP of every issued
  invoice, streamed through `src/modules/closing`'s archive writer.
- `ui/`: the list (`invoices-page-client.tsx`), the editor (`invoice-draft-editor.tsx`, with the
  customer number and "Als Kontakt anlegen"), the read-only detail with "Stornieren"
  (`invoice-detail-client.tsx`), and the logo and layout settings on "Firmendaten"
  (`invoice-logo-settings.tsx`, `invoice-template-settings.tsx`).
- `actions.ts`: create/save/delete a draft, finalize, cancel, create a contact from the draft's
  buyer; each behind `requirePermission(PERMISSIONS.invoicesManage)` (the last one also
  `documents.write`, the contacts module's permission) and scoped to the caller's own workspace;
  `setInvoiceTemplateAction` (the layout and accent color) behind `company_profile.manage`, like
  the rest of "Firmendaten".

## Public interfaces

- `index.ts` (neutral): the pure domain above, used by `src/persistence/use-cases/invoices-use-cases.ts`
  and `src/persistence/schema/invoices.ts`.
- `server.ts`: the read models (plus `getInvoiceLogoInfoProjection` and
  `getInvoiceTemplateSettingsProjection` for "Firmendaten"), `createInvoiceArchive`/`invoiceArchiveFileName` (for
  `GET /api/invoices/export`), `getInvoiceRenderer` (bound by the composition root),
  `countIssuedInvoicesProjection` (the workspace deletion's danger zone).
- `client.ts`: `InvoicesPageClient`, `InvoiceDraftEditor`, `InvoiceDetailClient`,
  `InvoiceLogoSettings`, `InvoiceTemplateSettings`.
- `actions.ts`: `createInvoiceDraftAction`, `saveInvoiceDraftAction`, `deleteInvoiceDraftAction`,
  `finalizeInvoiceDraftAction`, `cancelInvoiceAction`, `createContactFromDraftBuyerAction`,
  `setInvoiceTemplateAction`.
- Routes: `GET /api/invoices/[id]/file?format=pdf|xml` (archived files),
  `GET /api/invoices/drafts/[id]/preview` (watermarked preview, nothing stored),
  `GET /api/invoices/export` (ZIP of all), `GET`/`POST`/`DELETE /api/invoices/logo` (the
  workspace's invoice logo, `company_profile.manage`).

## Data

Tables `invoice_drafts`, `invoice_number_sequences`, `invoices`, `invoice_events`
(`src/persistence/schema/invoices.ts`, migration `0026_lucky_zarek.sql`), written only by
`src/persistence/repositories/drizzle/invoices-repository.ts`. All four cascade from
`workspaces.id`. `invoices` and `invoice_events` are append-only: the repository contract has no
update or delete for them, and migration `0027_invoices_append_only.sql`
(source `src/persistence/sql/invoices_append_only/`) adds a trigger refusing every UPDATE,
TRUNCATE and DELETE except a workspace deletion's cascade, and revokes UPDATE/DELETE/TRUNCATE
from `app_runtime`. Files: `workspaces/<id>/invoices/<invoiceId>/invoice.pdf` and `factur-x.xml`
(`invoiceFileKey`, `src/platform/object-storage`), separate from the inbox document's own copy.

Migration `0036_empty_hairball.sql` added `invoice_settings` (the workspace's current logo: key,
SHA-256, MIME type; mutable, one row per workspace, cascading from `workspaces.id`) and, on
`invoices`, `buyer_customer_number` and the frozen logo (`logo_storage_key`, `logo_sha256`,
`logo_mime`, all or none), set at INSERT only and covered by the append-only trigger. Logo
objects: `workspaces/<id>/invoice-logos/<sha256>.<png|jpg>` (`invoiceLogoKey`), content
addressed, never overwritten or deleted while the workspace exists. The customer number itself
lives on `contacts.own_customer_number`, written only by `src/modules/contacts`
(`ContactUseCases.assignOwnCustomerNumberWithin`, called inside the issuing transaction).

Migration `0037_next_martin_li.sql` added, on `invoice_settings`, `template` (`classic`/`hell`,
not null, default `classic`, so existing workspaces are unchanged) and `accent_color`
(`#rrggbb` or `null` for the default), and, on `invoices`, the frozen layout: `template_id`,
`template_version`, `template_accent_color`, `template_seller` (jsonb: managing directors,
website, register court and number), nullable, set at INSERT only, one check constraint keeping
them consistent, covered by the append-only trigger. `null` `template_id` is an invoice issued
before the setting existed (`classic`). The managing directors themselves live on
`workspaces.company_managing_directors`, written only by `src/modules/workspaces`.

The inbox document is created by `src/modules/documents` (`DocumentUseCases.createForIssuedInvoice`,
inside the issuing transaction), never written here.

## Tests

`tests/` (unit: numbering, the input mapping and cancellation (including BT-46 and the payment
reference), the checks, violation locations, schemas, i18n coverage, the logo's validation, and
the real renderer, including the logo's byte-identical re-render and the "Kundennummer" row;
`hell-template.test.ts`: the `hell` layout's byte-identical re-render, its embedded XML read back
with `extractXml`, several pages), `src/persistence/tests/invoices-use-cases.test.ts`
(the use cases with fakes, the customer number, the frozen logo and layout),
`src/persistence/tests/invoices-repository.db.test.ts` (number range, constraints, the snapshot
columns, the settings row, append-only against real Postgres), `tests/e2e/invoices.spec.ts`.
