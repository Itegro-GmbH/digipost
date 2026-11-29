"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from "@/shared/ui-primitives";

import { setInvoiceTemplateAction } from "../actions";
import type { InvoiceActionErrorCode } from "../core/error-codes";
import { DEFAULT_INVOICE_ACCENT_COLOR, INVOICE_TEMPLATES, type InvoiceTemplateId, type InvoiceTemplateSettings as Settings } from "../core/templates";

/**
 * "Rechnungsvorlage" on "Firmendaten" (`/dashboard/settings/company`, admin-only,
 * decisions/0079-outgoing-invoices.md's "Own invoice template"): the layout (`classic`, the
 * library's own, or `hell`, Digipost's) and the accent color of `hell`. Applies to drafts and to
 * every invoice issued from now on; an issued invoice keeps the layout it was issued with.
 */
export function InvoiceTemplateSettings({ settings }: { settings: Settings }) {
  const t = useTranslations("Invoicing.template");
  const tErrors = useTranslations("Invoicing.errors");
  const [template, setTemplate] = useState<InvoiceTemplateId>(settings.template);
  const [accentColor, setAccentColor] = useState<string | null>(settings.accentColor);
  const [errorCode, setErrorCode] = useState<InvoiceActionErrorCode>();
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const shownColor = accentColor ?? DEFAULT_INVOICE_ACCENT_COLOR;

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorCode(undefined);
    setSaved(false);
    startTransition(async () => {
      const result = await setInvoiceTemplateAction({ template, accentColor });
      if (result.status === "error") {
        setErrorCode(result.errorCode);
        return;
      }
      setTemplate(result.data.template);
      setAccentColor(result.data.accentColor);
      setSaved(true);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("heading")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="flex max-w-md flex-col gap-4">
          <fieldset className="flex flex-col gap-3">
            {INVOICE_TEMPLATES.map((value) => (
              <label key={value} className="flex items-start gap-2 text-sm">
                <input type="radio" name="invoice-template" value={value} checked={template === value} onChange={() => setTemplate(value)} className="mt-0.5" />
                <span>
                  <span className="font-medium text-foreground">{t(`options.${value}`)}</span>
                  <span className="block text-muted-foreground">{t(`optionDescriptions.${value}`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="flex flex-col gap-2">
            <Label htmlFor="invoice-accent-color">{t("accentColorLabel")}</Label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label={t("accentColorLabel")}
                value={/^#[0-9a-f]{6}$/i.test(shownColor) ? shownColor.toLowerCase() : DEFAULT_INVOICE_ACCENT_COLOR}
                onChange={(event) => setAccentColor(event.target.value)}
                className="h-9 w-12 cursor-pointer rounded-md border border-input bg-transparent p-1"
              />
              <Input
                id="invoice-accent-color"
                className="w-32 font-mono"
                maxLength={7}
                value={shownColor}
                onChange={(event) => setAccentColor(event.target.value)}
              />
              {accentColor !== null ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => setAccentColor(null)}>
                  {t("accentColorDefault")}
                </Button>
              ) : null}
            </div>
          </div>
          <div>
            <Button type="submit" disabled={pending} aria-busy={pending}>
              {pending ? t("savePending") : t("save")}
            </Button>
          </div>
          {saved ? <p className="text-sm text-foreground">{t("saved")}</p> : null}
          {errorCode ? (
            <p role="alert" className="text-sm text-destructive">
              {tErrors(errorCode)}
            </p>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
