import { formatIst } from "@/shared/ist-date";
import type { Gym, Member, Membership, MembershipPlan, Payment, PersonalTrainingSession, User } from "@prisma/client";
import { ptPackageLabel } from "@/shared/crm";
import { GYM_SAC_CODE, PAYMENT_MODE_LABELS, formatINR, round2 } from "@/shared/payments";

export interface ReceiptData {
  gym: Gym;
  payment: Payment & {
    member: Member;
    recordedBy: Pick<User, "name"> | null;
    allocations: { amount: number; membership: Membership & { plan: MembershipPlan | null } }[];
    /** Present when the payment settles a personal-training package. */
    ptPackage: (PersonalTrainingSession & { trainer: { name: string } }) | null;
  };
  footer: string;
  embed: boolean;
  /** "public" = opened by the member via a signed link: no staff navigation, masked phone. */
  variant?: "staff" | "public";
  /** Staff receipts honor the per-gym phone masking setting when enabled. */
  maskMemberPhone?: boolean;
}

export function receiptNumber(paymentId: string): string {
  return `RCPT-${paymentId.split("-")[0]!.toUpperCase()}`;
}

function esc(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n]!;
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? twoDigits(rest) : ""].filter(Boolean).join(" ");
}

/** Indian numbering system: crore / lakh / thousand. */
function integerToWords(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 1_00_00_000);
  const lakh = Math.floor((n % 1_00_00_000) / 1_00_000);
  const thousand = Math.floor((n % 1_00_000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${integerToWords(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return parts.join(" ");
}

export function amountInWords(amount: number): string {
  const total = round2(Math.abs(amount));
  const rupees = Math.floor(total);
  const paise = Math.round((total - rupees) * 100);
  return `Indian Rupees ${integerToWords(rupees)}${paise ? ` and ${twoDigits(paise)} Paise` : ""} Only`;
}

function modeDescription(p: Payment): string {
  if (p.isSplitPayment) {
    return `Split — Cash ${formatINR(p.splitCashAmount ?? 0)} + UPI ${formatINR(p.splitUpiAmount ?? 0)}`;
  }
  return PAYMENT_MODE_LABELS[p.mode];
}

export function renderReceiptHtml({ gym, payment, footer, embed, variant = "staff", maskMemberPhone = false }: ReceiptData): string {
  const isPublic = variant === "public";
  const memberPhone = isPublic || maskMemberPhone
    ? payment.member.phoneNumber.replace(/\d(?=\d{4})/g, "•")
    : payment.member.phoneNumber;
  const isTaxInvoice = Boolean(gym.gstin) && payment.taxPercent > 0;
  const halfRate = round2(payment.taxPercent / 2);
  const taxable = round2(payment.amount - payment.cgstAmount - payment.sgstAmount);
  const allocation = payment.allocations[0];
  const membership = allocation?.membership;
  const pt = payment.ptPackage;
  const planName = pt ? ptPackageLabel(pt.totalSessions, pt.trainer.name) : (membership?.plan?.name ?? "Membership");
  const validity = pt
    ? `${formatIst(pt.startDate, "dd MMM yyyy")} – ${formatIst(pt.endDate, "dd MMM yyyy")}`
    : membership
      ? `${formatIst(membership.startDate, "dd MMM yyyy")} – ${formatIst(membership.endDate, "dd MMM yyyy")}`
      : "—";
  const cityLine = [gym.city, gym.state].filter(Boolean).join(", ") + (gym.pincode ? ` – ${gym.pincode}` : "");
  const sac = payment.sacCode || GYM_SAC_CODE;
  const number = receiptNumber(payment.id);
  const title = isTaxInvoice ? "Tax Invoice" : "Payment Receipt";

  const contactBits = [
    gym.phone ? `Ph: ${esc(gym.phone)}` : "",
    gym.email ? esc(gym.email) : "",
  ].filter(Boolean).join(" &nbsp;·&nbsp; ");

  const taxRows = isTaxInvoice
    ? `
      <tr><td>CGST @ ${halfRate}%</td><td class="c">${esc(sac)}</td><td class="r">${esc(formatINR(payment.cgstAmount))}</td></tr>
      <tr><td>SGST @ ${halfRate}%</td><td class="c">${esc(sac)}</td><td class="r">${esc(formatINR(payment.sgstAmount))}</td></tr>`
    : `
      <tr class="muted"><td colspan="3">GST not charged${gym.gstin ? " on this receipt" : " — supplier not registered under GST"}.</td></tr>`;

  return `<!DOCTYPE html>
<html lang="en-IN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>${esc(title)} ${esc(number)} — ${esc(gym.name)}</title>
<style>
  :root { --ink:#0f172a; --muted:#64748b; --line:#e2e8f0; --brand:#0891b2; --paid:#059669; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif;
    color: var(--ink); background: ${embed ? "#ffffff" : "#0a0f1d"}; font-size: 13px; line-height: 1.5;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .toolbar {
    position: sticky; top: 0; z-index: 10; display: flex; gap: 8px; justify-content: flex-end; align-items: center;
    padding: 12px 16px; background: rgba(10,15,29,.85); backdrop-filter: blur(8px); border-bottom: 1px solid #1e293b;
  }
  .toolbar .hint { margin-right: auto; color: #94a3b8; font-size: 12px; }
  .btn {
    appearance: none; border: 1px solid #334155; background: #0f172a; color: #e2e8f0; border-radius: 8px;
    padding: 8px 14px; font: inherit; font-weight: 600; cursor: pointer; text-decoration: none;
  }
  .btn.primary { background: #06b6d4; border-color: #06b6d4; color: #0a0f1d; }
  .sheet {
    position: relative; max-width: 800px; margin: ${embed ? "0 auto" : "24px auto"}; background: #fff;
    padding: 36px 40px; border-radius: ${embed ? "0" : "14px"}; overflow: hidden;
    box-shadow: ${embed ? "none" : "0 30px 60px -20px rgba(0,0,0,.6)"};
  }
  .accent { position: absolute; inset: 0 0 auto 0; height: 6px; background: linear-gradient(90deg, #06b6d4, #10b981); }
  header.top { display: flex; justify-content: space-between; gap: 24px; padding-bottom: 18px; border-bottom: 2px solid var(--ink); }
  .gym h1 { margin: 0 0 4px; font-size: 22px; letter-spacing: -.02em; }
  .gym p { margin: 0; color: var(--muted); }
  .gym .gstin { margin-top: 6px; color: var(--ink); font-weight: 600; }
  .doc { text-align: right; white-space: nowrap; }
  .doc .kind { font-size: 18px; font-weight: 800; text-transform: uppercase; letter-spacing: .08em; color: var(--brand); }
  .doc dl { margin: 8px 0 0; display: grid; grid-template-columns: auto auto; gap: 2px 12px; }
  .doc dt { color: var(--muted); } .doc dd { margin: 0; font-weight: 600; }
  .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin: 20px 0; }
  .box h3 { margin: 0 0 6px; font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
  .box p { margin: 0; }
  .box .name { font-size: 15px; font-weight: 700; }
  table.items { width: 100%; border-collapse: collapse; margin-top: 8px; }
  table.items th { text-align: left; font-size: 10.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted);
    border-bottom: 1px solid var(--ink); padding: 8px 6px; }
  table.items td { padding: 10px 6px; border-bottom: 1px solid var(--line); vertical-align: top; font-variant-numeric: tabular-nums; }
  table.items .c { text-align: center; } table.items .r { text-align: right; white-space: nowrap; }
  table.items tr.muted td { color: var(--muted); font-style: italic; }
  table.items tr.total td { border-bottom: 0; border-top: 2px solid var(--ink); font-size: 15px; font-weight: 800; }
  .words { margin: 10px 0 0; padding: 10px 12px; background: #f8fafc; border: 1px solid var(--line); border-radius: 8px; }
  .pay { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 18px; }
  .pay div { padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; }
  .pay span { display: block; font-size: 10.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
  .pay strong { font-variant-numeric: tabular-nums; word-break: break-all; }
  .paid-stamp { display: inline-block; margin-top: 10px; padding: 4px 10px; border: 2px solid var(--paid); color: var(--paid);
    font-weight: 800; letter-spacing: .15em; border-radius: 6px; transform: rotate(-3deg); }
  .void { position: absolute; top: 40%; left: 50%; transform: translate(-50%,-50%) rotate(-24deg); font-size: 96px; font-weight: 900;
    color: rgba(239,68,68,.15); letter-spacing: .1em; pointer-events: none; }
  footer.foot { margin-top: 28px; padding-top: 14px; border-top: 1px dashed var(--line); display: flex; justify-content: space-between; gap: 24px; color: var(--muted); font-size: 11.5px; }
  footer.foot .sign { text-align: right; } footer.foot .sign b { display: block; color: var(--ink); margin-top: 28px; }
  @media (max-width: 640px) {
    .sheet { padding: 24px 18px; margin: 0; border-radius: 0; }
    header.top, .parties { grid-template-columns: 1fr; display: grid; }
    .doc { text-align: left; }
    .pay { grid-template-columns: 1fr; }
  }
  @page { size: A4; margin: 12mm; }
  @media print {
    body { background: #fff !important; }
    .toolbar, .no-print { display: none !important; }
    .sheet { margin: 0; max-width: none; box-shadow: none; border-radius: 0; padding: 0; }
    .accent { display: none; }
  }
</style>
</head>
<body>
${embed ? "" : `<div class="toolbar no-print">
  <span class="hint">${esc(number)} · ${esc(payment.member.fullName)}</span>
  <button class="btn primary" type="button" onclick="window.print()">Print / Save as PDF</button>
  ${isPublic ? "" : '<a class="btn" href="/receipts" target="_top">All receipts</a>'}
</div>`}
<main class="sheet">
  <div class="accent"></div>
  ${payment.isReversed ? '<div class="void">CANCELLED</div>' : ""}
  <header class="top">
    <div class="gym">
      <h1>${esc(gym.name)}</h1>
      ${gym.address ? `<p>${esc(gym.address)}</p>` : ""}
      ${cityLine.trim() ? `<p>${esc(cityLine)}</p>` : ""}
      ${contactBits ? `<p>${contactBits}</p>` : ""}
      ${gym.gstin ? `<p class="gstin">GSTIN: ${esc(gym.gstin)}</p>` : ""}
    </div>
    <div class="doc">
      <div class="kind">${esc(title)}</div>
      <dl>
        <dt>Receipt No.</dt><dd>${esc(number)}</dd>
        <dt>Date</dt><dd>${esc(formatIst(payment.date, "dd MMM yyyy"))}</dd>
        <dt>SAC</dt><dd>${esc(sac)}</dd>
        ${gym.state ? `<dt>Place of supply</dt><dd>${esc(gym.state)}</dd>` : ""}
      </dl>
    </div>
  </header>

  <section class="parties">
    <div class="box">
      <h3>Bill to</h3>
      <p class="name">${esc(payment.member.fullName)}</p>
      <p>Member ID: <b>${esc(payment.member.memberId)}</b></p>
      <p>Phone: ${esc(memberPhone)}</p>
      ${payment.member.emailAddress && !isPublic ? `<p>${esc(payment.member.emailAddress)}</p>` : ""}
    </div>
    <div class="box">
      <h3>${pt ? "Personal training" : "Membership"}</h3>
      <p class="name">${esc(planName)}</p>
      <p>Valid: ${esc(validity)}</p>
      <p>Service: Physical fitness services (SAC ${esc(sac)})</p>
    </div>
  </section>

  <table class="items">
    <thead><tr><th>Description</th><th class="c">SAC</th><th class="r">Amount (₹)</th></tr></thead>
    <tbody>
      <tr>
        <td><b>${esc(planName)} — ${pt ? "package fee" : "membership fee"}</b><br /><span style="color:var(--muted)">${isTaxInvoice ? "Taxable value" : "Fee"} · ${esc(validity)}</span></td>
        <td class="c">${esc(sac)}</td>
        <td class="r">${esc(formatINR(taxable))}</td>
      </tr>
      ${taxRows}
      <tr class="total"><td colspan="2">Total Paid</td><td class="r">${esc(formatINR(payment.amount))}</td></tr>
    </tbody>
  </table>
  <p class="words"><b>Amount in words:</b> ${esc(amountInWords(payment.amount))}</p>

  <section class="pay">
    <div><span>Payment mode</span><strong>${esc(modeDescription(payment))}</strong></div>
    <div><span>UTR / Reference</span><strong>${esc(payment.referenceNumber || "—")}</strong></div>
    <div><span>Received by</span><strong>${esc(payment.recordedBy?.name ?? "System")}</strong></div>
  </section>
  ${payment.notes ? `<p style="margin-top:12px;color:var(--muted)"><b style="color:var(--ink)">Notes:</b> ${esc(payment.notes)}</p>` : ""}
  ${payment.isReversed
    ? `<p style="margin-top:12px;color:#b91c1c"><b>This payment was reversed.</b> ${esc(payment.reversalReason ?? "")}</p>`
    : '<span class="paid-stamp">PAID</span>'}

  <footer class="foot">
    <div>
      <p style="margin:0">${esc(footer)}</p>
      <p style="margin:4px 0 0">This is a computer-generated ${isTaxInvoice ? "invoice" : "receipt"} and does not require a physical signature.</p>
    </div>
    <div class="sign">For ${esc(gym.name)}<b>Authorised Signatory</b></div>
  </footer>
</main>
</body>
</html>`;
}
