import "server-only";

// Digipost's own invoice layout "hell" (decisions/0079-outgoing-invoices.md's "Own invoice
// template"): a white page, the logo top left, a green accent. Layout only: every text comes from
// `@itegro/einvoice`'s view model (`toViewModel`, German, fully formatted) or from the seller data
// frozen with the invoice (`InvoiceTemplateSeller`); there is no business logic and no amount
// here. Rendered with react-pdf; `../einvoice-renderer.ts` turns the result into a PDF/A-3B with
// the library's `toPdfA3`.
//
// Any VISIBLE change to this file must bump `HELL_TEMPLATE_VERSION` (`core/templates.ts`).
//
// Fonts: Plus Jakarta Sans (400/700) for text, Hanken Grotesk (600/700) for the title and the
// headings, both SIL OFL 1.1, latin subset (`../../assets/fonts/`, with their licence files).
// PDF/A requires every font embedded, so every `Page` sets a registered `fontFamily`.
import path from "node:path";

import { Document, Font, Image, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { InvoiceViewModel } from "@itegro/einvoice";
import { createElement as h, type ComponentProps, type ReactElement, type ReactNode } from "react";

import type { InvoiceLogo } from "../../core/logo";
import type { InvoiceTemplateSeller } from "../../core/templates";

const TEXT_FONT = "DigipostJakarta";
const HEADING_FONT = "DigipostHanken";

/** The fonts live in the repository, next to this module; traced into the Next build by
 * `next.config.ts`'s `outputFileTracingIncludes`. Resolved from the working directory, which is
 * the project root in `next dev`, in tests and in the built server alike. */
export const HELL_FONT_DIR = path.join(process.cwd(), "src", "modules", "invoicing", "assets", "fonts");

let fontsRegistered = false;

function ensureFonts(): void {
  if (fontsRegistered) return;
  const font = (file: string) => path.join(HELL_FONT_DIR, file);
  Font.register({
    family: TEXT_FONT,
    fonts: [
      { src: font("plus-jakarta-sans-latin-400-normal.woff"), fontWeight: "normal" },
      { src: font("plus-jakarta-sans-latin-700-normal.woff"), fontWeight: "bold" },
    ],
  });
  Font.register({
    family: HEADING_FONT,
    fonts: [
      { src: font("hanken-grotesk-latin-600-normal.woff"), fontWeight: 600 },
      { src: font("hanken-grotesk-latin-700-normal.woff"), fontWeight: "bold" },
    ],
  });
  // No hyphenation: deterministic line breaks, and no hyphen inside an IBAN or a number.
  Font.registerHyphenationCallback((word) => [word]);
  fontsRegistered = true;
}

export type HellTemplateProps = {
  vm: InvoiceViewModel;
  accentColor: string;
  seller: InvoiceTemplateSeller;
  /** The seller's IBAN and BIC as printed in the footer (from the input's payment means). */
  bank: { iban: string | null; bic: string | null };
  /** The seller's VAT id and tax number (from the input). */
  taxIds: { vatId: string | null; taxNumber: string | null };
  logo?: InvoiceLogo;
  watermark?: string;
};

const INK = "#111111";
const MUTED = "#6b6b6b";
const RULE = "#e4e4e4";
const DOT = "#12a36b";
const PAGE_PADDING_LEFT = 64;
const PAGE_PADDING_RIGHT = 56;

/** `#rrggbb` mixed with white (`ratio` = share of white), for the table header's soft fill. */
function tint(hex: string, ratio: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const mix = (channel: number) => Math.round(channel + (255 - channel) * ratio);
  return `#${[mix((n >> 16) & 0xff), mix((n >> 8) & 0xff), mix(n & 0xff)].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => String(values[key] ?? ""));
}

function formatIban(iban: string): string {
  return iban.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ");
}

const blank = (value: string | null | undefined): value is null | undefined => !value || value.trim().length === 0;

function createStyles(accent: string) {
  return StyleSheet.create({
    page: {
      fontFamily: TEXT_FONT,
      fontSize: 8.6,
      color: INK,
      paddingTop: 40,
      paddingLeft: PAGE_PADDING_LEFT,
      paddingRight: PAGE_PADDING_RIGHT,
      paddingBottom: 100,
      backgroundColor: "#ffffff",
    },
    head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", height: 72 },
    logo: { height: 30, maxWidth: 200, objectFit: "contain", objectPosition: "left top" },
    sellerName: { fontFamily: HEADING_FONT, fontWeight: "bold", fontSize: 14 },
    headRight: { alignItems: "flex-end", textAlign: "right", fontSize: 7.5, color: MUTED, lineHeight: 1.45 },
    sender: { fontSize: 6.5, color: MUTED, marginBottom: 6 },
    cols: { flexDirection: "row", marginBottom: 30 },
    addr: { width: 250, lineHeight: 1.45, fontSize: 9.5, paddingRight: 16 },
    small: { fontSize: 6.5, color: accent, letterSpacing: 0.8, marginBottom: 4, fontWeight: "bold" },
    info: { flexGrow: 1, flexBasis: 0 },
    infoRow: { flexDirection: "row", paddingVertical: 1.2 },
    infoLabel: { width: 92, color: MUTED },
    infoValue: { flexGrow: 1, flexBasis: 0, fontWeight: "bold" },
    titleRow: { flexDirection: "row", alignItems: "center", marginBottom: 14 },
    dot: { width: 9, height: 9, borderRadius: 4.5, backgroundColor: DOT, marginRight: 8 },
    title: { fontFamily: HEADING_FONT, fontWeight: "bold", fontSize: 20, color: INK },
    number: { fontFamily: HEADING_FONT, fontWeight: 600, fontSize: 20, color: accent, marginLeft: 6 },
    preceding: { marginTop: -8, marginBottom: 14, color: MUTED },
    tableHead: {
      flexDirection: "row",
      backgroundColor: tint(accent, 0.94),
      color: accent,
      paddingVertical: 5,
      paddingHorizontal: 6,
      fontWeight: "bold",
      fontSize: 7.5,
      borderRadius: 3,
    },
    tableRow: { flexDirection: "row", paddingVertical: 7, paddingHorizontal: 6, borderBottomWidth: 0.5, borderColor: RULE },
    lineName: { fontWeight: "bold" },
    lineDescription: { color: MUTED, fontSize: 7.5, marginTop: 2 },
    totals: { marginTop: 10, marginLeft: "auto", width: 230 },
    totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2.5, paddingHorizontal: 6 },
    totalLabel: { flexGrow: 1, flexBasis: 0, paddingRight: 12 },
    payable: {
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: 6,
      paddingVertical: 7,
      paddingHorizontal: 8,
      backgroundColor: accent,
      color: "#ffffff",
      borderRadius: 3,
      fontFamily: HEADING_FONT,
      fontWeight: "bold",
      fontSize: 11,
    },
    vatNote: { marginTop: 6, marginLeft: "auto", width: 230, paddingHorizontal: 6, fontSize: 7.5, color: MUTED },
    block: { marginTop: 26, lineHeight: 1.5 },
    blockTitle: { fontFamily: HEADING_FONT, fontWeight: "bold", fontSize: 9.5, marginBottom: 3, color: INK },
    footer: {
      position: "absolute",
      left: PAGE_PADDING_LEFT,
      right: PAGE_PADDING_RIGHT,
      bottom: 30,
      borderTopWidth: 0.75,
      borderColor: accent,
      paddingTop: 7,
      flexDirection: "row",
      fontSize: 6.5,
      color: MUTED,
      lineHeight: 1.45,
    },
    footerColumn: { flexBasis: 0, paddingRight: 6 },
    footerNote: {
      position: "absolute",
      left: PAGE_PADDING_LEFT,
      right: PAGE_PADDING_RIGHT,
      bottom: 16,
      fontSize: 5.5,
      color: MUTED,
      flexDirection: "row",
      justifyContent: "space-between",
    },
    footerNoteText: { flexGrow: 1, flexBasis: 0, paddingRight: 12 },
    watermark: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, justifyContent: "center", alignItems: "center" },
    watermarkText: { fontFamily: HEADING_FONT, fontWeight: "bold", fontSize: 72, color: accent, opacity: 0.15, transform: "rotate(-40deg)" },
  });
}

/** Column widths of the line table (pos, name, quantity, unit, unit price, VAT, net); `null`
 * is the flexible description column. */
const COLUMN_WIDTHS = [24, null, 40, 40, 62, 34, 66] as const;

function cell(index: number, text: string, bold = false): ReactNode {
  const width = COLUMN_WIDTHS[index];
  return h(
    Text,
    {
      style: {
        ...(width === null ? { flexGrow: 1, flexBasis: 0 } : { width }),
        textAlign: index >= 2 ? "right" : "left",
        ...(bold ? { fontWeight: "bold" } : {}),
      },
    },
    text,
  );
}

/** The four footer columns, each only when it has content: company and seat, management,
 * register and tax ids, bank. `weight` is the column's share of the width: the register line
 * ("Amtsgericht München, HRB 313463") and a grouped IBAN need a little more than a name. */
function footerColumns(props: HellTemplateProps): { lines: string[]; weight: number }[] {
  const { vm, seller, bank, taxIds } = props;
  const city = vm.seller.addressLines.length > 0 ? sellerCity(vm) : null;
  const company = [...vm.seller.addressLines];
  const registered = !blank(seller.registerCourt) || !blank(seller.registerNumber);
  if (registered && city) company.push(`Sitz: ${city}`);

  const management = blank(seller.managingDirectors) ? [] : ["Geschäftsführer:", seller.managingDirectors.trim()];

  const ids: string[] = [];
  const register = [seller.registerCourt, seller.registerNumber].filter((part): part is string => !blank(part)).map((part) => part.trim());
  if (register.length > 0) ids.push(register.join(", "));
  if (!blank(taxIds.vatId)) ids.push(fill(vm.texts.vatId, { vatId: taxIds.vatId.trim() }));
  if (!blank(taxIds.taxNumber)) ids.push(fill(vm.texts.taxNumber, { taxNumber: taxIds.taxNumber.trim() }));

  const bankLines: string[] = [];
  if (!blank(bank.iban)) bankLines.push("Bankverbindung", fill(vm.texts.payAccount, { iban: formatIban(bank.iban) }));
  if (!blank(bank.bic)) bankLines.push(fill(vm.texts.payBic, { bic: bank.bic.trim() }));

  return [
    { lines: company, weight: 1 },
    { lines: management, weight: 1 },
    { lines: ids, weight: 1.2 },
    { lines: bankLines, weight: 1.15 },
  ].filter((column) => column.lines.length > 0);
}

/** The city of the seller's address, from the view model's "postal code city" line. */
function sellerCity(vm: InvoiceViewModel): string | null {
  // addressLines: name, street, [street 2], "postal code city", [country]. The postal-code line
  // is the last one that starts with a digit.
  const postal = [...vm.seller.addressLines].reverse().find((line) => /^\d/.test(line));
  if (!postal) return null;
  const city = postal.replace(/^\S+\s+/, "").trim();
  return city.length > 0 ? city : null;
}

/** The small seller block top right: name and street, the rest of the address, the website. */
function headLines(props: HellTemplateProps): string[] {
  const [name, street, ...rest] = props.vm.seller.addressLines;
  const first = [name, street].filter((part): part is string => !blank(part)).join(props.vm.texts.separator);
  const lines = [first, ...rest];
  if (!blank(props.seller.website)) lines.push(props.seller.website.trim());
  return lines.filter((line) => line.length > 0);
}

const PAGE_OBJECT = /\/Type\s*\/Page(?![s\w])/g;

/** The layout as a plain PDF (not yet PDF/A) and its page count. */
export async function renderHellBasePdf(props: HellTemplateProps): Promise<{ pdf: Uint8Array; pages: number }> {
  ensureFonts();
  // `HellInvoice` returns a `Document`, which is what `renderToBuffer` takes; its declared
  // element type only knows `Document` itself, hence the cast.
  const buffer = await renderToBuffer(h(HellInvoice, props) as unknown as ReactElement<ComponentProps<typeof Document>>);
  return { pdf: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength), pages: buffer.toString("latin1").match(PAGE_OBJECT)?.length ?? 0 };
}

export function HellInvoice(props: HellTemplateProps): ReactNode {
  const { vm, accentColor, logo, watermark } = props;
  const s = createStyles(accentColor);
  const t = vm.texts;
  const payable = vm.totals.at(-1);
  const otherTotals = vm.totals.slice(0, -1);

  return h(
    Document,
    { title: `${vm.title} ${vm.number}`, language: t.locale },
    h(
      Page,
      { size: "A4", style: s.page },
      blank(watermark) ? null : h(View, { fixed: true, style: s.watermark }, h(Text, { style: s.watermarkText }, watermark)),
      h(
        View,
        { style: s.head },
        logo
          ? h(Image, { style: s.logo, src: { data: Buffer.from(logo.data), format: logo.mime === "image/png" ? "png" : "jpg" } })
          : h(Text, { style: s.sellerName }, vm.seller.name),
        h(View, { style: s.headRight }, h(Text, {}, headLines(props).join("\n"))),
      ),
      h(Text, { style: s.sender }, vm.senderLine),
      h(
        View,
        { style: s.cols },
        h(
          View,
          { style: s.addr },
          h(Text, { style: s.small }, t.recipient.toUpperCase()),
          h(Text, {}, vm.buyer.addressLines.join("\n")),
          vm.delivery
            ? h(View, { style: { marginTop: 10 } }, h(Text, { style: s.small }, t.deliveryAddress.toUpperCase()), h(Text, {}, vm.delivery.addressLines.join("\n")))
            : null,
        ),
        h(
          View,
          { style: s.info },
          ...vm.infoRows.map((row, index) => h(View, { key: index, style: s.infoRow }, h(Text, { style: s.infoLabel }, row.label), h(Text, { style: s.infoValue }, row.value))),
        ),
      ),
      h(View, { style: s.titleRow }, h(View, { style: s.dot }), h(Text, { style: s.title }, vm.title), h(Text, { style: s.number }, vm.number)),
      vm.precedingLine ? h(Text, { style: s.preceding }, vm.precedingLine) : null,
      // The header row repeats on every page (`fixed`); a line row never splits (`wrap: false`).
      h(
        View,
        { style: s.tableHead, fixed: true },
        cell(0, t.colPos),
        cell(1, t.colName),
        cell(2, t.colQuantity),
        cell(3, t.colUnit),
        cell(4, t.colUnitPrice),
        cell(5, t.colVat),
        cell(6, t.colNet),
      ),
      ...vm.lines.map((line, index) =>
        h(
          View,
          { key: index, style: s.tableRow, wrap: false },
          cell(0, line.pos),
          h(
            View,
            { style: { flexGrow: 1, flexBasis: 0, paddingRight: 8 } },
            h(Text, { style: s.lineName }, line.name),
            line.description ? h(Text, { style: s.lineDescription }, line.description) : null,
            line.notes.length > 0 ? h(Text, { style: s.lineDescription }, line.notes.join("\n")) : null,
          ),
          cell(2, line.quantity),
          cell(3, line.unit),
          cell(4, line.unitPrice),
          cell(5, line.vat),
          cell(6, line.netAmount, true),
        ),
      ),
      h(
        View,
        { wrap: false },
        h(
          View,
          { style: s.totals },
          ...otherTotals.map((row, index) =>
            h(
              View,
              { key: index, style: s.totalRow },
              h(Text, { style: [s.totalLabel, row.emphasis ? { fontWeight: "bold" } : { color: MUTED }] }, row.label),
              h(Text, { style: row.emphasis ? { fontWeight: "bold" } : {} }, row.value),
            ),
          ),
          payable ? h(View, { style: s.payable }, h(Text, {}, payable.label), h(Text, {}, payable.value)) : null,
        ),
        vm.vatNotes.length > 0 ? h(Text, { style: s.vatNote }, vm.vatNotes.join("\n")) : null,
      ),
      // One Text joined with line breaks: separate Texts each get their own line box and leave
      // large gaps at this line height.
      vm.payment ? h(View, { style: s.block, wrap: false }, h(Text, { style: s.blockTitle }, vm.payment.title), h(Text, {}, vm.payment.lines.join("\n"))) : null,
      vm.notes.length > 0 ? h(View, { style: s.block }, h(Text, { style: s.blockTitle }, t.notesTitle), h(Text, {}, vm.notes.join("\n"))) : null,
      h(
        View,
        { style: s.footer, fixed: true },
        ...footerColumns(props).map((column, index) => h(View, { key: index, style: [s.footerColumn, { flexGrow: column.weight }] }, h(Text, {}, column.lines.join("\n")))),
      ),
      h(
        View,
        { style: s.footerNote, fixed: true },
        h(Text, { style: s.footerNoteText }, vm.embeddedNote),
        h(Text, { render: ({ pageNumber, totalPages }) => fill(t.page, { n: pageNumber, m: totalPages }) }),
      ),
    ),
  );
}
