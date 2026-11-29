# Writing invoices: ZUGFeRD via @itegro/einvoice, gapless numbers, append-only (GoBD)

Document type: decision
Lifecycle: active
Owner: src/modules/invoicing
Scope: `/dashboard/invoices/**`, `GET /api/invoices/[id]/file`, `GET /api/invoices/drafts/[id]/preview`,
`GET /api/invoices/export`, `/api/invoices/logo`, the tables `invoice_drafts`,
`invoice_number_sequences`, `invoices`, `invoice_events`, `invoice_settings` (migrations 0026, 0027,
0036 and 0037), the invoice layouts (`classic`, `hell`), `DocumentUseCases.createForIssuedInvoice`, the invoice confirmation of
`WorkspaceUseCases.deleteWorkspace`, and our own customer numbers on contacts
(`contacts.own_customer_number`, `contact_customer_number_sequences`, owner `src/modules/contacts`)
Canonical responsibility: Active source for how Digipost issues and cancels its users' own
invoices, how they are numbered, and why an issued invoice can never be changed
Maintenance triggers:
- A user decision listed under "Decision" changes
- `@itegro/einvoice` is upgraded (rendering, rule sets, the input model)
- The number format, the issue-date rule, or the cancellation type code changes
- A new write path touches `invoices` or `invoice_events`
- German VAT or GoBD requirements for invoices change
Last verified: 2026-11-29, added "Own invoice template and payment reference" (migration
`0037_next_martin_li.sql`, `src/modules/invoicing/core/templates.ts`,
`src/modules/invoicing/server/templates/hell.ts`, the tests named there). Previously 2026-11-29,
added "Logo and customer numbers" (migration `0036_empty_hairball.sql`,
`src/modules/invoicing/core/logo.ts`, `src/modules/contacts/core/own-customer-number.ts`, the
tests named there). Previously 2026-11-05, initial version, against `src/modules/invoicing/**`,
`src/persistence/use-cases/invoices-use-cases.ts`, `src/persistence/schema/invoices.ts`,
`src/persistence/sql/invoices_append_only/invoices_append_only.sql`, migrations
`0026_lucky_zarek.sql` and `0027_invoices_append_only.sql`, and the tests named under
"Verification"

## Status

Accepted. Builds on decisions/0015-documents-and-quotas.md (quota semantics),
decisions/0027-hardening-and-deletion.md (workspace deletion is one cascading `DELETE`),
decisions/0069-a-credit-note-is-money-coming-back.md (a negative outgoing total is money going
back out) and decisions/0004-three-database-roles.md (the runtime role's grants).

## Context

Digipost reads the mail a business receives, including its own outgoing invoices once they come
back as scans or PDFs. Users asked to WRITE their invoices in Digipost as well, as e-invoices
(in Germany every business must be able to receive B2B e-invoices since 2025, and issuing them
becomes mandatory in 2027 and 2028), with numbers that start
with the year, and in a way that satisfies the GoBD: an issued invoice is a booking document that
must not be changed or removed afterwards (immutability, traceability), only corrected by a new
document. Itegro maintains its own e-invoice library, `@itegro/einvoice` (npm, Apache-2.0), which
turns structured data into a ZUGFeRD/Factur-X PDF/A-3B with the CII XML embedded, computes every
amount itself to the cent, and validates the XML against the official Schematron rules in-process.

## Decision

User decisions, 2026-11-05:

1. **Every member may write invoices**, not only the admin. A new permission bundle
   `invoices.manage` (`src/platform/access`) is part of both roles.
2. **Numbers are `<year>-<sequence>`**, the sequence zero-padded to four digits (`2026-0001`) so
   they sort as text, restarting at 1 every calendar year. A fifth digit simply follows
   (`2026-10000`).
3. **Deleting a workspace stays possible** even with issued invoices, once the admin confirmed
   they downloaded every one (the danger zone offers the ZIP of all of them right there).
4. **Only full cancellation** ("Vollstorno") for now; a correction is a cancellation plus a new
   invoice.
5. **Every issued invoice also lands in the inbox** as an outgoing document, and counts against
   the document quota like an upload.
6. **ZUGFeRD is enough**: profile EN 16931, no XRechnung.

Design decisions that follow from them:

- **Drafts are not records.** A draft (`invoice_drafts`) has no number, was never sent, and may be
  edited or deleted freely. Its content is one jsonb document validated by Zod on every write. A
  draft may be saved incomplete; whether it is a valid invoice is decided by our own checks
  (`checkDraft`, `DP-INV-*`) plus the library's (`BR-*`), shown at "Prüfen", and again,
  authoritatively, at "Festschreiben".
- **The issue date is the day of finalizing** (Europe/Berlin), never chosen. It also decides the
  number's year, so numbers and dates always ascend together. The delivery date or service period
  (section 14 (4) no. 6 UStG) is chosen in the draft; the due date is the issue date plus the
  draft's payment term in days.
- **One write path for issuing**, used by finalizing and cancelling alike, in ONE transaction:
  lock the workspace row, take the next number (`insert ... on conflict do update ... returning`
  on `invoice_number_sequences`, whose row then stays locked until commit), render the PDF/XML
  with that number, store both under `workspaces/<id>/invoices/<invoiceId>/`, create the inbox
  document (`DocumentUseCases.createForIssuedInvoice`, inside the same transaction: authoritative
  quota check, its own copy of the PDF, usage counted, payment matching scheduled), insert the
  invoice and its `issued` event, and delete the draft. Any failure rolls everything back, the
  number returns to the range (no gap, no duplicate), and the objects already written are
  deleted again. The PDF is rendered while the workspace row is locked, because the number on it
  is only final at commit; that holds back a concurrent upload in the same workspace for the
  render time, accepted over either alternative (numbering after rendering leaves gaps or prints
  numbers that never commit).
- **Append-only, enforced by the database.** `invoices` and `invoice_events` have no update or
  delete method in the repository contract, and migration 0027 adds a trigger that refuses every
  UPDATE and TRUNCATE and every DELETE, for every role including the owner, plus a `revoke update,
  delete, truncate` from `app_runtime` on both tables. The only DELETE that passes is the one a
  workspace deletion cascades, recognized by its effect (the row's workspace no longer exists in
  that transaction), not by a session flag anyone could set. Postgres runs a foreign key's cascade
  with the referencing table owner's privileges, so the revoke does not block it.
- **No foreign keys that could turn into an UPDATE.** `invoices` keeps `createdByUserId`,
  `contactId` and `documentId` as plain values with a snapshot of what the invoice needs (the
  actor's e-mail, the buyer's data inside the stored input). An `on delete set null` would be an
  UPDATE the trigger refuses, which would block deleting that user, contact or inbox document.
  `cancels_invoice_id` references `invoices` with `no action` (checked at the end of the
  statement, so the workspace cascade can remove both rows).
- **The stored input is the record.** `einvoice_input` holds the complete input the files were
  rendered from; the library renders it byte-identically again (verified by a test). Together
  with the SHA-256 of the PDF and the XML (checked, and logged on a mismatch, on every download)
  this proves the archived files are unaltered.
- **Cancellation = a correction invoice (type code 384, "Rechnungskorrektur")** with every
  quantity negated and the original as its preceding invoice (BT-25/BT-26), built from the
  original's own stored input, so the totals are exactly the negated original to the cent. It
  takes its own number from the same range. Type 381 ("Gutschrift") is deliberately not used:
  in German VAT law a "Gutschrift" is a self-billed invoice (section 14 (2) UStG), and the
  library titles a 381 PDF that way. At most one cancellation per invoice (a partial unique
  index, behind the use case's own check); a cancellation cannot be cancelled.
- **The inbox document**: `kind: "outgoing_invoice"`, `direction: "outgoing"`, `status: "done"`,
  every field taken from the invoice, no OCR and no model call. Its buyer is linked as the
  customer contact after commit (best effort). A cancellation's total is negative
  (decisions/0069). When the cancelled invoice's document is still `open`/`overdue`, both
  documents are set to `settled` (nothing is owed either way); when it was paid, the cancellation
  stays `open`, and matching pairs it with the refund. Deleting the inbox document never touches
  the archived invoice.
- **Seller data comes from the company profile** ("Firmendaten"): address and either a VAT id or
  a tax number are required (section 14 (4) no. 2 UStG); the editor and the list say what is
  missing. The payment IBAN is one of the profile's own IBANs.
- **VAT**: 19 %, 7 % or 0 % per line. A 0 % line needs one invoice-level reason: small business
  (section 19 UStG, category E), reverse charge (category AE, needs the buyer's VAT id) or another
  exemption with its legal reason (category E). One reason per invoice because EN 16931 allows one
  exemption reason per VAT category.
- **The Factur-X Schematron rule sets are not installed.** Their licence forbids redistribution;
  `npx einvoice-setup-facturx` would download them at install time, which needs network access in
  CI and the build. Without them the XML is still validated against EN 16931, which is complete for
  this profile; the library's `IF-WARN-100` is expected and ignored.
- **Deployment**: `next.config.ts` keeps the package external (`serverExternalPackages`) and
  includes its fonts and rule sets in the trace of every route that renders or validates
  (`outputFileTracingIncludes` for `/dashboard/invoices/**` and `/api/invoices/**`): the
  library computes those paths at runtime. The first render in a fresh function loads the rule
  sets (a few seconds, about 200 MB); Vercel's default function memory suffices.

## Logo and customer numbers

Added 2026-11-29, before the first real outgoing invoice. User decisions: a per-workspace company
logo on invoices, and customer numbers we assign ourselves, printed on every invoice to a saved
contact. `@itegro/einvoice` is used exactly as published (0.1.0); nothing in the package is
patched or forked.

**The logo.**

- An admin uploads it on "Firmendaten" (`/dashboard/settings/company`), where the seller data
  every invoice prints is edited too (`company_profile.manage`). PNG or JPEG, at most 2 MB, the
  library's own limits (`LOGO_MAX_BYTES`, `LOGO_MIME_TYPES`): the type is decided by the file's
  magic bytes (`core/logo.ts`, `validateInvoiceLogo`), never by its name or declared type, and
  then by the library's own `checkLogo` through the renderer port, which also refuses what magic
  bytes cannot tell (a CMYK JPEG, which PDF/A-3 refuses, `IF-TEMPLATE-002`). SVG is not
  supported by the library and not offered. Upload, replacement and removal go through a route
  handler (`/api/invoices/logo`, `GET`/`POST`/`DELETE`) rather than a Server Action, whose body
  is capped at 1 MB by default; the body is read with a hard byte cap like `POST /api/documents`.
- The `classic` template draws it top right; that position is accepted as it is.
- Storage: `workspaces/<id>/invoice-logos/<sha256>.<png|jpg>` (`invoiceLogoKey`), content
  addressed. The same bytes always land on the same key and different bytes on a different one,
  so an object there is never overwritten. The current logo is a row in `invoice_settings`
  (owner `src/modules/invoicing`, one per workspace, mutable, cascading from `workspaces.id`):
  key, SHA-256, MIME type. Replacing or removing the logo only changes that row; the objects are
  kept for as long as the workspace exists, because issued invoices may point at them (they are
  small, and the workspace deletion's storage sweep removes them with everything else).
- GoBD, reproducibility: the stored input alone no longer re-renders the archived PDF once a
  logo is printed, so the issuing transaction reads the logo in effect (checking the object's
  bytes against the recorded hash, and refusing to issue on a mismatch), renders with it, and
  freezes key, SHA-256 and MIME type on the invoice row at INSERT (`invoices.logo_storage_key`,
  `logo_sha256`, `logo_mime`, nullable, all three or none, a check constraint). Together with
  `einvoice_input` that is the complete record: the library renders the same input with the
  same logo bytes byte-identically (verified by a test). There is no update path for these
  columns; the append-only trigger of migration 0027 covers them like every other column, since
  it refuses UPDATE on the whole row. A draft preview renders with the current logo; a
  cancellation prints the logo in effect on its own issue day, not the original's.

**Customer numbers.**

- `contacts.customer_number` keeps its meaning: OUR customer number AT a supplier, read from
  incoming mail and used in matching. The number WE assign is a separate column,
  `contacts.own_customer_number` (owner `src/modules/contacts`), unique per workspace (partial
  unique index where not null), never part of matching, extraction or the manual form.
- Format `K-00001`: the prefix and the workspace's own counter, five digits zero-padded, one
  counter per workspace, not per year (a sixth digit simply follows). The counter is
  `contact_customer_number_sequences` (one row per workspace, cascading from `workspaces.id`),
  incremented with `insert ... on conflict do update ... returning` inside the transaction that
  sets the number, the same pattern as `allocateSequence`. A rolled-back transaction hands its
  value back; a gap would be harmless anyway (a customer number is not a GoBD record), but a
  number must never repeat, and it does not: once assigned it never changes, a deleted
  contact's number is retired with it, and a merge moves a source's number onto a target
  without one and otherwise retires it.
- It is assigned automatically at "Festschreiben" for a draft whose buyer was picked from (or
  saved as) a contact without one yet, inside the issuing transaction, through
  `ContactUseCases.assignOwnCustomerNumberWithin`; invoicing never writes contacts itself. It
  can also be assigned by hand on the contact's page ("Kundennummer vergeben", `documents.write`
  like every other contact edit). Both paths lock the contact row first, so two concurrent
  assignments end with one number.
- A freehand buyer gets none; finalizing stays allowed. The editor says so and offers "Als
  Kontakt anlegen", which creates a contact from the saved buyer data through
  `ContactUseCases.createManual` (relation type customer) and links the draft to it. If a contact
  with the same VAT id already exists, it refuses (`buyer_contact_exists`) and asks the user to
  pick that one. It needs `documents.write` on top of `invoices.manage` (both roles hold both).
- On the invoice: the number goes into the buyer identifier, `buyer.id` of the library's input,
  EN 16931 BT-46 (`BuyerTradeParty/ID` in the CII XML), and it is snapshotted on the row
  (`invoices.buyer_customer_number`). The library's `classic` template prints BT-46 in the info
  block as "Kundennummer", so no workaround was needed; the buyer reference (BT-10) and the notes
  stay free for the user. A cancellation keeps the original's number, since it is built from the
  original's stored input. The editor's contact picker and the contact page show the number.

Consequences: an issued invoice now references a logo object by key; deleting that object by
hand would make its PDF impossible to re-render from the record (the archived PDF itself and its
hash are unaffected). Nothing in the application deletes it while the workspace exists. The
logo, like the invoice files, is not sent anywhere by Digipost.

Verification: `src/modules/invoicing/tests/logo.test.ts` (magic bytes, the 2 MiB limit),
`einvoice-input.test.ts` (BT-46, kept on the cancellation), `einvoice-renderer.test.ts` (the real
library: BT-46 in the XML, the "Kundennummer" row, a PNG logo accepted and re-rendered
byte-identically, a wrong MIME type refused), `src/persistence/tests/invoices-use-cases.test.ts`
(the number assigned at finalizing and handed back on rollback, a freehand buyer without one,
"Als Kontakt anlegen", the logo frozen per invoice and unaffected by a later replacement, the
hash check, the upload's refusals), `src/modules/contacts/tests/own-customer-number.test.ts`,
`src/persistence/tests/contacts-use-cases.test.ts`, the DB tests
`invoices-repository.db.test.ts` (the snapshot columns, their check constraint, the settings row,
the trigger refusing an UPDATE of them) and `contacts-repository.db.test.ts` (counter, unique
index, concurrency), the workspace cascade test, and `tests/e2e/invoices.spec.ts` (upload, "Als
Kontakt anlegen", `K-00001` on the issued invoice and the contact).

## Own invoice template and payment reference

Added 2026-11-29, for the first real outgoing invoice. User decisions: Digipost gets its own
invoice layout "hell" (a white page, the logo top left, a configurable accent color), chosen per
workspace; the payment reference names the customer number too; the company data gains the
managing directors. `@itegro/einvoice` is still used exactly as published (0.1.0), through its
public API only.

**Two layouts, chosen per workspace.**

- `classic` is the library's own `classic` template, exactly as before. It stays the default:
  every existing workspace keeps it until an admin switches (`invoice_settings.template`, not
  null, default `'classic'`).
- `hell` is Digipost's own react-pdf layout (`src/modules/invoicing/server/templates/hell.ts`).
  The renderer adapter builds it only from public library functions: `generateXml(input)` (the
  validated CII XML, Schematron included), `toViewModel(calculate(normalize(input)))` (every
  text on the page, German and formatted, so the layout holds no business logic and no amount),
  our own react-pdf `Document`, then `toPdfA3(basePdf, { xml, profile, meta, documentId })`.
  The XML is the same e-invoice in both layouts; only the visual PDF differs.
- An admin chooses the layout and the accent color ("Rechnungsvorlage" on "Firmendaten", next to
  the logo, `setInvoiceTemplateAction`, `company_profile.manage` like the rest of that page: it
  changes what every member's invoices look like). The color is `#rrggbb`, stored lower case
  (`invoice_settings.accent_color`, a check constraint), `null` meaning the default `#0b6b48`.
  Drafts' previews use the current choice.
- Layout of `hell`: logo top left (30 pt high; the company name in its place without a logo), the
  seller's address and website small and grey top right, the sender line, the recipient with a
  small uppercase label in the accent color, the info rows (label grey, value bold), the title
  with a round dot and the number in the accent color, the line table with a lightly tinted
  header row (repeated on every page) and hairlines, the totals with "Zahlbetrag" as a filled
  accent block, the payment block, the notes, and a footer on every page: an accent line and up
  to four columns (company, address and "Sitz: <city>" for a registered company; "Geschäftsführer:"
  with the names; register court and number, VAT id, tax number; "Bankverbindung" with IBAN and
  BIC), the embedded-XML note and "Seite n von m". A line row never splits across pages; the
  totals and the payment block move to the next page as a whole.
- Fonts: Plus Jakarta Sans (400, 700) for text and Hanken Grotesk (600, 700) for the title and
  headings, both SIL Open Font License 1.1, as static latin-subset WOFF files in the repository
  (`src/modules/invoicing/assets/fonts/`, each with its licence file), registered with react-pdf
  by absolute path and traced into the Next build (`outputFileTracingIncludes`, the same routes as
  the library's own data files). The latin subset covers German and Western European text
  (including the euro sign); a character outside it (for example a Polish or Czech letter in a
  buyer's name) would not render in `hell`, while `classic` (DejaVu Sans) still covers it. If
  that becomes a need, the latin-ext files are the follow-up.
- No payment QR code (GiroCode): deliberately left out for now.

**The managing directors.** Section 35a GmbHG requires a GmbH's business letters, invoices
included, to name all managing directors. "Firmendaten" (owner `src/modules/workspaces`) gains
"Geschäftsführer / Vertretungsberechtigte" next to the register court and number
(`workspaces.company_managing_directors`, one free text line, at most 300 characters, optional,
full-replace like every other profile field, also in the MCP tool `update_company_profile`).
`hell` prints it in its footer; `classic` cannot (the library's template has no such field), so
a GmbH that needs it uses `hell`.

**GoBD, reproducibility.** The same principle as the logo: an issued invoice must re-render
byte-identically from its record. The issuing transaction reads the layout in effect (with the
workspace row locked), renders with it and freezes it on the invoice row at INSERT, in nullable
columns that are never updated (the append-only trigger of migration 0027 covers them like every
other column):

- `template_id` (`classic` or `hell`; `null` for an invoice issued before the setting existed,
  which is `classic`),
- for `hell` only: `template_version` (`HELL_TEMPLATE_VERSION`, bumped with every visible change
  to the layout), `template_accent_color`, and `template_seller`, the seller data the layout prints
  that the stored `einvoice_input` does not hold (managing directors, website, register court and
  number as separate parts; name, address, VAT id, tax number and bank are in the input).

A check constraint keeps the four consistent (`classic` with none of the other three, `hell` with
all of them and a valid color). Rendering is deterministic like the library's own `generate()`:
the PDF's creation and modification date are the issue date at 00:00 UTC, and its document id is a
hash over the XML, the template fingerprint (id, version, color, seller data, the logo's SHA-256)
and the version, plus the watermark of a draft preview. A cancellation is laid out with the layout
in effect on its own issue day, like its logo. The renderer only knows the current version of
`hell`; re-rendering an invoice of an older version needs that version's code from git history.
The archived PDF and its hash stay the record either way.

**PDF/A-3B.** `toPdfA3` is the library's own, veraPDF-checked post-processing (XMP, output intent,
the embedded `factur-x.xml`); react-pdf embeds the WOFF fonts as subsets. The output of `hell` has
not been run through veraPDF in this change (no Java runtime in the development environment); the
check is listed as an open item before relying on it beyond the first invoices.

**The payment reference ("Verwendungszweck", BT-83).** It was the invoice number. It is now
`Rn.: <invoice number> Kn.: <customer number>` when the buyer has a customer number, else
`Rn.: <invoice number>` (`paymentReference`, `core/einvoice-input.ts`). It is part of the input,
so it appears in the XML and in the PDF's payment block of either layout. A cancellation uses its
own number and the original buyer's customer number.

Consequences: an issued invoice now also depends on the layout code of its version; a visible
change to `hell` without a version bump would make an issued invoice re-render differently, which
is why the version constant sits next to the layout and is part of the document id. `@react-pdf/
renderer` is a direct dependency (same version the library resolves, 4.9.0), because the layout
code imports it.

Verification: `src/modules/invoicing/tests/hell-template.test.ts` (the real renderer: the embedded
XML extracted with `extractXml` is exactly the returned XML, the inbox reads it back, two renders
of the same input are byte-identical, color, seller data, watermark and layout each change the
PDF but never the XML, a 40-line invoice spans several pages, a cancellation, an invalid input and
an unknown version are refused, the fonts and licences are present), `einvoice-input.test.ts`
(`paymentReference`, on the invoice and the cancellation), `invoices-use-cases.test.ts` (classic by
default, `hell` frozen per invoice with version, color and seller data, later changes touch
nothing issued, the preview uses the current layout, color validation),
`invoices-repository.db.test.ts` (the columns, their check constraints, the settings row next to
the logo, the trigger refusing an UPDATE of them), `workspaces-use-cases.test.ts` and
`workspaces-repository.db.test.ts` (the managing directors).

## Consequences

- An issued invoice can only ever be cancelled, never edited, by anyone, including through a
  hand-written query on the runtime connection. A mistake found after "Festschreiben" costs a
  cancellation and a new invoice, which is exactly what the GoBD expects; the editor's
  confirmation says so.
- Workspace deletion now has a second confirmation when invoices exist
  (`WORKSPACE_ERROR.invoicesNotArchived`). The retention duty (8 years, section 147 AO) stays with
  the business after that; Digipost does not keep a copy of a deleted workspace.
- `AGENTS.md`'s "Nothing is auto-deleted except one thing" is unchanged: invoices are deleted
  only by a human deleting the whole workspace.
- An issued invoice counts as a document (decisions/0015): the monthly limit counts it, deleting
  its inbox document frees the total limit, and a workspace over its limit cannot issue until it
  has room (`quota_*_exceeded`, checked before rendering and again in the transaction).
- The invoices themselves are not sent anywhere by Digipost (no e-mail sending yet), so no new
  sub-processor is involved. The PDF/XML live in the same object storage as every document.
- Not built yet, deliberately: sending invoices by e-mail, recurring invoices, partial
  cancellations and credit notes for single lines, XRechnung, an object lock on the storage
  bucket (the database guarantees immutability of the record and the hash proves the files, but
  the bucket itself does not refuse a delete).

## Verification

- `src/modules/invoicing/tests/*.test.ts`: numbering and Berlin issue dates, the draft-to-input
  mapping and the cancellation input, our own checks, violation locations, i18n coverage, and the
  real library (totals to the cent, determinism, the cancellation's negated totals, the inbox's own
  ZUGFeRD reader reading an issued invoice back).
- `src/persistence/tests/invoices-use-cases.test.ts`: numbering, rollback and cleanup on a failed
  render or a quota error, the double finalize, cancellation rules, workspace scoping, the archive.
- `src/persistence/tests/invoices-repository.db.test.ts` (real Postgres): the gapless range under
  rollback and concurrency, the unique and check constraints, `app_runtime` refused UPDATE/DELETE,
  the owner refused UPDATE/DELETE/TRUNCATE by the trigger, and the workspace cascade allowed.
- `src/persistence/tests/workspaces-repository.db.test.ts`: the four tables joined the cascade
  test (decisions/0027's "Cascade verification").
- `src/persistence/tests/workspaces-use-cases.test.ts`: deletion refused without, and allowed with,
  the invoice confirmation.
