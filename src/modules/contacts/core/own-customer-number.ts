// The customer number WE assign to a customer ("Kundennummer", decisions/0079-outgoing-invoices.md's
// "Logo and customer numbers" section). Not to be confused with `contacts.customer_number`,
// which is OUR customer number AT a supplier, read from incoming mail and used for matching
// (`./matching.ts`): that one is never touched by anything here.
//
// Format `K-00001`: the prefix, then the workspace's own counter zero-padded to five digits,
// one counter per workspace (not per year). A sixth digit simply follows (`K-100000`). Once a
// number is assigned it never changes and is never handed out again, not even after the
// contact is deleted: the counter only ever goes up.

export const OWN_CUSTOMER_NUMBER_PREFIX = "K-";
const OWN_CUSTOMER_NUMBER_DIGITS = 5;

export function formatOwnCustomerNumber(sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1) throw new RangeError(`customer number sequence must be a positive integer, got ${sequence}`);
  return `${OWN_CUSTOMER_NUMBER_PREFIX}${String(sequence).padStart(OWN_CUSTOMER_NUMBER_DIGITS, "0")}`;
}

const OWN_CUSTOMER_NUMBER_RE = /^K-(\d{5,})$/;

/** Whether `value` has the shape `formatOwnCustomerNumber` produces. */
export function isOwnCustomerNumber(value: string): boolean {
  const match = OWN_CUSTOMER_NUMBER_RE.exec(value);
  return match !== null && Number(match[1]) >= 1;
}
