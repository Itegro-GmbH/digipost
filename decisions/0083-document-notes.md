# A note per document ("Notiz")

Document type: decision
Lifecycle: active
Owner: src/modules/documents
Scope: The member's own free-text note on a document, who may write it, what it records about its
author, where it is shown, and the MCP tool that sets it
Canonical responsibility: Active source for why a document carries one editable note, why the
note keeps no history, and why it is not part of the full-text search yet
Maintenance triggers:
- The note gains a history, several notes per document, or a place in the full-text search
- `DOCUMENT_NOTE_MAX_LENGTH` (`src/modules/documents/core/schemas.ts`) changes
- A second writer of `documents.note` appears (processing must never write it)
Last verified: 2026-12-16, against the unit and database tests named under "Verification"

## Status

Accepted

## Context

Bookkeeping keeps producing facts that belong next to one receipt but are not on it: why three
invoices of a payment provider show no VAT although it was owed (a wrong setting, corrected, the
VAT declared anyway), that two invoices share a number by mistake, what was agreed with the tax
advisor. Such an "Aktenvermerk" has to stay with the receipt for the whole retention period, so a
tax audit years later finds the explanation where it looks.

Digipost had nowhere to put it. `documents.paid_note` is the payment remark the AI reads off the
document itself, not a field a member writes. Notes exist on contacts (`contacts.notes`) and on
journal entries in the ledger, but neither is visible on the receipt's own page. The workaround,
uploading the note as a separate PDF, scatters the explanation away from what it explains and
costs a document against the quota.

## Decision

- **One note per document**, `documents.note` (text, at most 4000 characters, `null` when there
  is none). Saving replaces the whole note; surrounding whitespace is trimmed and an empty note is
  stored as `null`.
- **Who changed it last, and when**: `documents.note_updated_at` and
  `documents.note_updated_by_user_id` (foreign key to the user, `on delete set null`). The page
  shows "Zuletzt geändert am ... von ...".
- **No history.** A note is a member's explanation, not a receipt: the receipt itself (the stored
  original) stays unchanged and is what GoBD protects. Keeping every version would need a
  revision table like the ledger's; nothing has asked for it yet. If a note ever has to be
  audit-proof, that is a new decision.
- **Every member with `documents.write`** may write it (both roles today), like every other
  one-document action (deleting, "Dokumentart ändern", confirming an intake proposal). The
  Server Action `updateDocumentNoteAction` takes the workspace and the author from
  `requirePermission`, never from the input.
- **Any document**, whatever its status, kind or payment state: a note never touches processing,
  payments, contacts or the ledger. Processing never writes it, so reprocessing keeps it.
- **On the detail page** as its own card ("Notiz") between the contacts and the OCR text, with
  an inline editor. `get_document` returns it, and the MCP tool `set_document_note`
  (`documents.write`, effect `write`) sets it through the same Server Action.
- **Not searchable yet.** `search_vector` is a generated column (decisions/0015); adding the note
  to its expression means dropping and re-adding that column and its GIN index on every
  existing row. The note sits on the document it explains, which is found by its own fields
  already, so this waits until someone needs to search notes.

## Consequences

- Migration 0038 adds three nullable columns to `documents`, no backfill, no index. Workspace
  deletion is unaffected (the columns live on `documents`, which already cascades).
- A deleted user leaves the note in place with an unknown author.
- An overwritten note is gone; the page says so implicitly by showing only the last change.

## Verification

- `src/modules/documents/tests/actions.test.ts` (`updateDocumentNoteAction`): invalid input, the
  permission, `not_found`, workspace and author taken from the session.
- `src/persistence/tests/documents-use-cases.test.ts` (`updateDocumentNote`): trimming, clearing,
  other fields untouched, another workspace's document refused.
- `src/persistence/tests/documents-repository.db.test.ts`: `updateNote` against Postgres, the
  author's email in `findById`, workspace scoping.
- `src/modules/documents/tests/document-detail-client.test.tsx`: the card's empty state, the
  author line, saving and an error.
- `src/modules/mcp/tests/tool-permissions.test.ts`: `set_document_note` needs `documents.write`.
