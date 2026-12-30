import { notFound } from "next/navigation";

import { PERMISSIONS } from "@/platform/access";
import { requireWorkspaceMember } from "@/platform/access/server";
import { getDocumentDetailProjection } from "@/modules/documents/server";
import { DocumentDetailClient } from "@/modules/documents/client";
import { kickProcessingAction } from "@/modules/documents/actions";
import { getEmailSourceForDocumentProjection } from "@/modules/mail-intake/server";
import { isFakeAiProviderActive } from "@/platform/mistral/server";
import { getDocumentPaymentSectionProjection, getSettlementReportProjection, listUnmatchedTransactionsProjection } from "@/modules/payments/server";
import { isUnimportedPayoutReport } from "@/modules/payments";
import { PaymentSection, SettlementReportSection, type ManualLinkCandidate } from "@/modules/payments/client";
import { getLedgerDocumentStatusProjection } from "@/modules/ledger/server";
import { DocumentLedgerCard } from "@/modules/ledger/client";
import { ReimportButton } from "@/modules/accounts/client";

// F3b (decisions/0025-payment-matching-wiring.md): caps how many unmatched transactions the
// "Transaktion manuell verknüpfen" dropdown offers - a plain recency-bounded slice, not scored
// against this specific document (`@/modules/payments/core/candidates.ts`'s scoring is only
// wired into `runMatching`'s own automatic suggestions in this phase); a documented
// simplification for this phase's UI, not a functional gap (every transaction is still
// reachable via "Zuordnung"'s own confirm/reject flow).
const MANUAL_LINK_CANDIDATE_LIMIT = 100;

/** Document detail: the PDF embedded same-origin from `GET /api/documents/[id]/file`,
 * plus the metadata panel (`DocumentDetailClient`) and, for an invoice-shaped document, the
 * payment section (`PaymentSection`, F3b). 404s for a document id that does not exist in the
 * caller's own workspace - `getDocumentDetailProjection` is already scoped to
 * `access.workspace.id`, never client input. */
export default async function DocumentDetailPage({ params }: PageProps<"/dashboard/documents/[id]">) {
  const { id } = await params;
  const access = await requireWorkspaceMember();
  const canReadFinance = access.permissions.includes(PERMISSIONS.financeRead);
  const canManageFinance = access.permissions.includes(PERMISSIONS.financeManage);

  const document = await getDocumentDetailProjection(access.workspace.id, id);

  if (!document) notFound();

  // `paymentStatus: "not_applicable"` means this is not an invoice-shaped document at all
  // (a plain letter, or one whose direction never resolved) - no payment section to show.
  const isInvoiceShaped = document.paymentStatus !== "not_applicable";
  // decisions/0069: a payout report nobody imported as data (a PDF, e.g. AdMob's) carries no
  // payment status either, but an admin links it by hand to the credit it explains.
  const isLinkablePayoutReport = isUnimportedPayoutReport(document);
  const hasPaymentSection = isInvoiceShaped || isLinkablePayoutReport;
  // F4 (decisions/0026-platform-settlements.md): a confirmed settlement report shows its own
  // decomposition instead of (never alongside) the ordinary payment section - a report is not
  // itself invoice-shaped (no `direction`/`totalAmountCents`), so `isInvoiceShaped` is always
  // `false` for one.
  const isSettlementReport = (document.kind === "payout_report" || document.kind === "platform_settlement") && document.intakeStatus === "confirmed";
  const [paymentSection, manualLinkCandidates, settlementReport, emailSource, ledgerStatus] = await Promise.all([
    hasPaymentSection ? getDocumentPaymentSectionProjection(access.workspace.id, id, canReadFinance) : Promise.resolve(null),
    hasPaymentSection && canManageFinance ? listUnmatchedTransactionsProjection(access.workspace.id) : Promise.resolve(null),
    isSettlementReport && canReadFinance ? getSettlementReportProjection(access.workspace.id, id) : Promise.resolve(null),
    // decisions/0075-email-intake.md: a document without an uploader may have come in by mail.
    document.uploadedByEmail ? Promise.resolve(null) : getEmailSourceForDocumentProjection(access.workspace.id, id),
    // decisions/0080: the ledger's status of this document, admin-only (an entry's accounts and
    // amounts are finance information) and only while the workspace's ledger is on (else null).
    canReadFinance ? getLedgerDocumentStatusProjection(access.workspace.id, id) : Promise.resolve(null),
  ]);
  const candidates: ManualLinkCandidate[] | undefined = manualLinkCandidates
    ?.filter((row) => !isLinkablePayoutReport || row.amountCents > 0)
    .slice(0, MANUAL_LINK_CANDIDATE_LIMIT)
    .map((row) => ({
      transactionId: row.transactionId,
      bookingDate: row.bookingDate,
      amountCents: row.amountCents,
      currency: row.currency,
      counterpartyName: row.counterpartyName,
      remittanceText: row.remittanceText,
    }));

  return (
    <div className="flex flex-col gap-4">
      <DocumentDetailClient
        document={document}
        isFakeAiProvider={isFakeAiProviderActive()}
        kickAction={kickProcessingAction}
        emailSender={emailSource?.fromAddress ?? null}
      />
      {paymentSection ? (
        <PaymentSection documentId={id} section={paymentSection} canManage={canManageFinance} manualLinkCandidates={candidates} />
      ) : null}
      {settlementReport ? <SettlementReportSection report={settlementReport} /> : null}
      {/* Re-reads the stored report with the current reader (src/modules/accounts/README.md,
          "Re-import"): how a reader fix reaches a report imported before it. */}
      {settlementReport && canManageFinance ? (
        <div className="flex justify-end">
          <ReimportButton documentId={id} />
        </div>
      ) : null}
      {ledgerStatus ? <DocumentLedgerCard status={ledgerStatus} documentId={id} canManage={canManageFinance} /> : null}
    </div>
  );
}
