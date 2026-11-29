"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Label } from "@/shared/ui-primitives";

import { INVOICE_ACTION_ERROR_CODES, type InvoiceActionErrorCode } from "../core/error-codes";

const LOGO_ENDPOINT = "/api/invoices/logo";

function toErrorCode(value: unknown): InvoiceActionErrorCode {
  return typeof value === "string" && (INVOICE_ACTION_ERROR_CODES as readonly string[]).includes(value) ? (value as InvoiceActionErrorCode) : "unknown";
}

async function errorCodeOf(response: Response): Promise<InvoiceActionErrorCode> {
  try {
    const body: unknown = await response.json();
    return toErrorCode(body && typeof body === "object" && "errorCode" in body ? body.errorCode : undefined);
  } catch {
    return "unknown";
  }
}

/**
 * "Logo auf Rechnungen" on "Firmendaten" (`/dashboard/settings/company`, admin-only,
 * decisions/0079-outgoing-invoices.md's "Logo and customer numbers"): upload, replace and remove
 * the company logo drawn top right on drafts and on every invoice issued from now on. Talks to
 * `/api/invoices/logo` (a route handler: a Server Action's body is capped at 1 MB). The server
 * decides the type by the file's bytes; `accept` only narrows the file picker.
 */
export function InvoiceLogoSettings({ logoVersion }: { /** The current logo's SHA-256, or `null` without one. */ logoVersion: string | null }) {
  const t = useTranslations("Invoicing.logo");
  const tErrors = useTranslations("Invoicing.errors");
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [errorCode, setErrorCode] = useState<InvoiceActionErrorCode>();
  const [notice, setNotice] = useState<"saved" | "removed">();
  const [pending, startTransition] = useTransition();

  function upload() {
    const file = fileInput.current?.files?.[0];
    if (!file) return;
    setErrorCode(undefined);
    setNotice(undefined);
    startTransition(async () => {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(LOGO_ENDPOINT, { method: "POST", body }).catch(() => null);
      if (!response?.ok) {
        setErrorCode(response ? await errorCodeOf(response) : "unknown");
        return;
      }
      if (fileInput.current) fileInput.current.value = "";
      setNotice("saved");
      router.refresh();
    });
  }

  function remove() {
    if (!window.confirm(t("removeConfirm"))) return;
    setErrorCode(undefined);
    setNotice(undefined);
    startTransition(async () => {
      const response = await fetch(LOGO_ENDPOINT, { method: "DELETE" }).catch(() => null);
      if (!response?.ok) {
        setErrorCode(response ? await errorCodeOf(response) : "unknown");
        return;
      }
      setNotice("removed");
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("heading")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {logoVersion ? (
          <div className="flex h-24 w-56 items-center justify-center rounded-lg border border-border bg-white p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- a private, per-workspace image behind an authenticated route; nothing for Next's image optimizer */}
            <img src={`${LOGO_ENDPOINT}?v=${logoVersion}`} alt={t("previewAlt")} className="max-h-full max-w-full object-contain" />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("none")}</p>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor="invoice-logo-file">{t("fileLabel")}</Label>
          <input
            id="invoice-logo-file"
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg"
            className="text-sm text-foreground file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1 file:text-sm"
            onChange={upload}
            disabled={pending}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {logoVersion ? (
            <Button type="button" variant="outline" onClick={remove} disabled={pending} aria-busy={pending}>
              {pending ? t("removePending") : t("remove")}
            </Button>
          ) : null}
          {pending ? <span className="text-sm text-muted-foreground">{t("uploadPending")}</span> : null}
        </div>
        {notice ? <p className="text-sm text-foreground">{t(notice)}</p> : null}
        {errorCode ? (
          <p role="alert" className="text-sm text-destructive">
            {tErrors(errorCode)}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
