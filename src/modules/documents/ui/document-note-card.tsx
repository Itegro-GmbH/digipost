"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { Button, Label } from "@/shared/ui-primitives";

import { updateDocumentNoteAction } from "../actions";
import type { DocumentActionErrorCode } from "../core/error-codes";
import { DOCUMENT_NOTE_MAX_LENGTH } from "../core/schemas";

const TEXTAREA_CLASSES =
  "min-h-28 w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

/**
 * "Notiz" (decisions/0083-document-notes.md): the member's own note on a document, for example
 * an "Aktenvermerk" explaining why an invoice looks the way it does. Shows the note with who
 * changed it last and when, and an inline editor. Saving an empty note removes it.
 */
export function DocumentNoteCard({
  documentId,
  note,
  noteUpdatedAt,
  noteUpdatedByEmail,
}: {
  documentId: string;
  note: string | null;
  noteUpdatedAt: string | null;
  noteUpdatedByEmail: string | null;
}) {
  const t = useTranslations("DocumentDetail");
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note ?? "");
  const [errorCode, setErrorCode] = useState<DocumentActionErrorCode>();
  const [pending, startTransition] = useTransition();

  // A fixed time zone, like the upload date: server and browser must render the same text.
  const formattedUpdatedAt = noteUpdatedAt
    ? new Intl.DateTimeFormat("de", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" }).format(new Date(noteUpdatedAt))
    : null;

  function handleSave() {
    setErrorCode(undefined);
    startTransition(async () => {
      const result = await updateDocumentNoteAction({ documentId, note: draft });
      if (result.status === "error") {
        setErrorCode(result.errorCode);
        return;
      }
      setEditing(false);
      router.refresh();
    });
  }

  function handleCancel() {
    setEditing(false);
    setErrorCode(undefined);
    setDraft(note ?? "");
  }

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border p-3" aria-labelledby="document-note-heading">
      <div className="flex items-center justify-between gap-2">
        <h2 id="document-note-heading" className="text-sm font-semibold text-foreground">
          {t("noteHeading")}
        </h2>
        {!editing ? (
          <Button type="button" variant="link" size="xs" className="px-0" onClick={() => setEditing(true)}>
            {note ? t("noteEdit") : t("noteAdd")}
          </Button>
        ) : null}
      </div>

      {editing ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="document-note" className="sr-only">
            {t("noteHeading")}
          </Label>
          <textarea
            id="document-note"
            className={TEXTAREA_CLASSES}
            value={draft}
            maxLength={DOCUMENT_NOTE_MAX_LENGTH}
            disabled={pending}
            placeholder={t("notePlaceholder")}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={pending} aria-busy={pending} onClick={handleSave}>
              {t("noteSave")}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={handleCancel}>
              {t("cancel")}
            </Button>
          </div>
        </div>
      ) : null}

      {!editing && note ? <p className="whitespace-pre-wrap text-sm text-foreground">{note}</p> : null}
      {!editing && !note ? <p className="text-sm text-muted-foreground">{t("noteEmpty")}</p> : null}

      {!editing && note && formattedUpdatedAt ? (
        <p className="text-xs text-muted-foreground">
          {noteUpdatedByEmail
            ? t("noteUpdatedBy", { date: formattedUpdatedAt, email: noteUpdatedByEmail })
            : t("noteUpdated", { date: formattedUpdatedAt })}
        </p>
      ) : null}

      {errorCode ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${errorCode}`)}
        </p>
      ) : null}
    </section>
  );
}
