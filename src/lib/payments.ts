// Pure helpers shared by server actions, route handlers and client components.
// Do not import Prisma or other server-only modules here.

export const PAYMENT_MODES = ["CASH", "UPI_QR", "UPI_AUTOPAY", "CARD", "NETBANKING"] as const;
export type PaymentModeValue = (typeof PAYMENT_MODES)[number];

export const PAYMENT_MODE_LABELS: Record<PaymentModeValue, string> = {
  CASH: "Cash",
  UPI_QR: "UPI (QR)",
  UPI_AUTOPAY: "UPI AutoPay",
  CARD: "Card",
  NETBANKING: "Net Banking",
};

/** SAC for "Physical well-being services" (gyms, fitness centres). */
export const GYM_SAC_CODE = "999723";
/** Standard GST rate on gym services: 9% CGST + 9% SGST. */
export const GYM_GST_RATE = 18;

export function isPaymentMode(value: unknown): value is PaymentModeValue {
  return typeof value === "string" && (PAYMENT_MODES as readonly string[]).includes(value);
}

export function isUpiMode(mode: PaymentModeValue): boolean {
  return mode === "UPI_QR" || mode === "UPI_AUTOPAY";
}

/** Value written to the legacy `Payment.method` string column. */
export function legacyMethodFor(mode: PaymentModeValue, isSplit: boolean): string {
  if (isSplit) return "SPLIT";
  if ((mode as string) === "UPI") return "UPI"; // legacy rows
  switch (mode) {
    case "CASH":
      return "CASH";
    case "UPI_QR":
    case "UPI_AUTOPAY":
      return "UPI";
    case "CARD":
      return "CARD";
    case "NETBANKING":
      return "BANK_TRANSFER";
    default:
      return "CASH";
  }
}

/** Maps legacy method strings ("UPI", "BANK", "cash"...) to a PaymentMode. */
export function modeFromLegacyMethod(method: string | null | undefined): PaymentModeValue {
  const m = (method ?? "").trim().toUpperCase();
  if (isPaymentMode(m)) return m;
  if (m === "UPI") return "UPI_QR";
  if (m === "CARD") return "CARD";
  if (m === "BANK" || m === "BANK_TRANSFER" || m === "NETBANKING") return "NETBANKING";
  return "CASH";
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(n: number): string {
  return inrFormatter.format(n);
}

export interface GstBreakdown {
  taxPercent: number;
  baseAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  total: number;
}

/**
 * Splits a GST-inclusive total into taxable value + CGST + SGST.
 * The parts always add back to `total` exactly (rounding goes to the base).
 */
export function computeInclusiveGst(total: number, taxPercent: number): GstBreakdown {
  const t = round2(total);
  if (taxPercent <= 0) {
    return { taxPercent: 0, baseAmount: t, cgstAmount: 0, sgstAmount: 0, total: t };
  }
  const base = round2(t / (1 + taxPercent / 100));
  const halfTax = round2((t - base) / 2);
  return {
    taxPercent,
    baseAmount: round2(t - halfTax * 2),
    cgstAmount: halfTax,
    sgstAmount: halfTax,
    total: t,
  };
}

/** Very small GSTIN shape check: 2-digit state code + PAN + entity + Z + checksum. */
export function isValidGstin(gstin: string): boolean {
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin.trim().toUpperCase());
}

/** UPI VPA shape: handle@psp */
export function isValidUpiId(vpa: string): boolean {
  return /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(vpa.trim());
}

/**
 * Validates a transaction reference for the given mode.
 * Returns an error message, or null when valid. Empty values are allowed
 * (reference is optional) unless `required` is set.
 */
export function validateReference(
  ref: string,
  mode: PaymentModeValue,
  { required = false }: { required?: boolean } = {},
): string | null {
  const value = ref.trim();
  if (!value) return required ? "Reference number is required." : null;

  if (isUpiMode(mode)) {
    return /^\d{12}$/.test(value) ? null : "UPI UTR must be exactly 12 digits.";
  }
  if (mode === "CARD") {
    return /^[A-Za-z0-9]{6,12}$/.test(value) ? null : "Card approval code / RRN must be 6–12 letters or digits.";
  }
  if (mode === "NETBANKING") {
    return /^[A-Za-z0-9]{6,22}$/.test(value) ? null : "Bank UTR must be 6–22 letters or digits (IMPS/NEFT/RTGS).";
  }
  return value.length <= 40 ? null : "Reference must be 40 characters or fewer.";
}

export interface UpiUriInput {
  upiId: string;
  payeeName: string;
  amount: number;
  note: string;
}

/**
 * Builds a standard NPCI UPI deep link understood by GPay, PhonePe, Paytm, BHIM.
 * upi://pay?pa={vpa}&pn={name}&am={amount}&cu=INR&tn={note}
 */
export function buildUpiUri({ upiId, payeeName, amount, note }: UpiUriInput): string {
  const params = [
    // Keep "@" literal in the VPA — some UPI apps reject a percent-encoded %40.
    `pa=${encodeURIComponent(upiId.trim()).replace(/%40/g, "@")}`,
    `pn=${encodeURIComponent(payeeName.trim())}`,
    `am=${round2(amount).toFixed(2)}`,
    "cu=INR",
    `tn=${encodeURIComponent(note)}`,
  ];
  return `upi://pay?${params.join("&")}`;
}

/** Outstanding balance for a membership given its allocations. */
export function membershipBalance(m: {
  fee: number;
  admissionFee: number | null;
  discount: number | null;
  allocations: { amount: number }[];
}): { totalDue: number; totalPaid: number; balance: number } {
  const totalDue = round2(m.fee + (m.admissionFee ?? 0) - (m.discount ?? 0));
  const totalPaid = round2(m.allocations.reduce((sum, a) => sum + a.amount, 0));
  return { totalDue, totalPaid, balance: round2(totalDue - totalPaid) };
}
