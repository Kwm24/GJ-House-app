/**
 * documentPrint.js
 * The printable quotation / invoice / receipt document (A4, print-to-PDF).
 * Shared by the customer portal (Documents → Download PDF) and the Accounts
 * lobby (Payments → Receipt) so both produce the same document.
 */
import { getSettings } from "./settings.js";
import { receiptPaidToDate } from "./invoices.js";

function fmtGHS(n) {
  return "GH₵ " + Number(n || 0).toLocaleString("en-GH", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

// ── Invoice / Receipt print helper ───────────────────────────────────────────
export const TYPE_LABEL       = { quote: "Quotation", invoice: "Invoice", receipt: "Receipt" };
export const INV_STATUS_LABEL = { draft: "Draft", sent: "Sent", paid: "Paid", cancelled: "Cancelled" };

export function buildInvoicePrintHtml(inv, company = {}, payment = {}) {
  const co        = company;
  const coName    = co.name     || "Jage Press";
  const coAddress = co.address  || "";
  const coPhone   = co.phone    || "";
  const coEmail   = co.email    || "";
  const coVat     = co.vatNo    || "";
  const coLogo    = co.logoUrl  || "";
  const accent    = co.accentHex || "#C0392B";

  const typeLabel   = TYPE_LABEL[inv.type]       ?? inv.type;
  const statusLabel = INV_STATUS_LABEL[inv.status] ?? inv.status;
  const lines       = Array.isArray(inv.line_items) ? inv.line_items : [];

  const rowsHtml = lines.map((li) => `
    <tr>
      <td style="padding:7px 10px;border-bottom:1px solid #E5DFD5;font-size:12px;">
        <strong>${li.name ?? ""}</strong>
        ${li.description ? `<div style="color:#666;font-size:11px;margin-top:2px;">${li.description}</div>` : ""}
        ${li.discountPct > 0 && li.listPrice != null ? `<div style="color:#0369A1;font-size:10px;margin-top:2px;">${li.discountPct}% bulk discount (was GH₵ ${Number(li.listPrice).toFixed(2)} each)</div>` : ""}
      </td>
      <td style="padding:7px 10px;border-bottom:1px solid #E5DFD5;text-align:center;font-size:12px;font-family:monospace;">${li.qty ?? 1}</td>
      <td style="padding:7px 10px;border-bottom:1px solid #E5DFD5;text-align:right;font-size:12px;font-family:monospace;">${fmtGHS(li.unitPrice)}</td>
      <td style="padding:7px 10px;border-bottom:1px solid #E5DFD5;text-align:right;font-size:12px;font-family:monospace;">${fmtGHS(li.total ?? (li.qty * li.unitPrice))}</td>
    </tr>
  `).join("");

  const vatRow  = Number(inv.vat_amt)     > 0 ? `<tr><td colspan="3" style="padding:5px 10px;text-align:right;font-size:12px;color:#666;">VAT (20%)</td><td style="padding:5px 10px;text-align:right;font-family:monospace;font-size:12px;">${fmtGHS(inv.vat_amt)}</td></tr>` : "";
  const discRow = Number(inv.discount_amt) > 0 ? `<tr><td colspan="3" style="padding:5px 10px;text-align:right;font-size:12px;color:#666;">Discount (${inv.discount_pct}%)</td><td style="padding:5px 10px;text-align:right;font-family:monospace;font-size:12px;color:${accent};">-${fmtGHS(inv.discount_amt)}</td></tr>` : "";

  // For receipts: original invoice total = subtotal - discount + vat.
  // Balance = that minus everything paid on the order up to and including this
  // receipt (inv.paid_to_date, filled in by openInvoicePrint / Accounts), so a
  // balance payment after a deposit isn't shown as still owing the deposit.
  const round2 = (n) => Math.round(Number(n) * 100) / 100;
  const origTotal  = round2((Number(inv.subtotal) || 0) - (Number(inv.discount_amt) || 0) + (Number(inv.vat_amt) || 0));
  const amtPaid    = Number(inv.total) || 0;
  const paidToDate = round2(Math.max(Number(inv.paid_to_date) || 0, amtPaid));
  const paidBefore = round2(paidToDate - amtPaid);
  const balanceDue = round2(origTotal - paidToDate);
  const receiptBalanceHtml = inv.type === "receipt" && origTotal > 0
    ? `<div style="margin-top:20px;border:1.5px solid ${accent};border-radius:8px;overflow:hidden;">
         <div style="background:${accent};color:#fff;padding:7px 14px;font-size:10px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Payment Summary</div>
         <div style="padding:12px 14px;display:flex;flex-direction:column;gap:8px;font-size:12px;">
           <div style="display:flex;justify-content:space-between;">
             <span style="color:#666;">Invoice Total</span>
             <span style="font-family:monospace;">${fmtGHS(origTotal)}</span>
           </div>
           ${paidBefore > 0 ? `<div style="display:flex;justify-content:space-between;">
             <span style="color:#666;">Paid Previously</span>
             <span style="font-family:monospace;">${fmtGHS(paidBefore)}</span>
           </div>` : ""}
           <div style="display:flex;justify-content:space-between;">
             <span style="color:#666;">${paidBefore > 0 ? "This Payment" : "Amount Paid"}</span>
             <span style="font-family:monospace;color:${accent};font-weight:700;">${fmtGHS(amtPaid)}</span>
           </div>
           <div style="display:flex;justify-content:space-between;border-top:1px solid #E5DFD5;padding-top:8px;">
             <span style="font-weight:700;">Balance Due on Delivery</span>
             <span style="font-family:monospace;font-weight:700;font-size:14px;color:${balanceDue <= 0 ? "#10B981" : "#1C1C1E"};">
               ${balanceDue <= 0 ? "PAID IN FULL" : fmtGHS(balanceDue)}
             </span>
           </div>
         </div>
       </div>`
    : "";

  const dateStr    = inv.date     ? new Date(inv.date).toLocaleDateString("en-GH",     { day: "numeric", month: "long", year: "numeric" }) : "";
  const dueDateStr = inv.due_date ? new Date(inv.due_date).toLocaleDateString("en-GH", { day: "numeric", month: "long", year: "numeric" }) : "";

  // Same header as the CS invoice: logo (if any), then the company name
  const logoHtml = (coLogo
    ? `<img src="${coLogo}" alt="${coName}" style="max-height:64px;max-width:180px;width:auto;height:auto;object-fit:contain;object-position:left center;display:block;margin:0 0 8px 0;" />`
    : "") + `<div class="co-name">${coName}</div>`;

  const coSubLines = [coAddress, [coPhone, coEmail].filter(Boolean).join("  ·  ")].filter(Boolean);

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${typeLabel} ${inv.ref}</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family:'Segoe UI',Arial,sans-serif; padding:40px; color:#1C1C1E; background:#fff; max-width:800px; margin:0 auto; }
  @media print { body { padding:20px; } @page { margin:15mm 12mm; size:A4; } }
  .hdr { display:flex; justify-content:space-between; align-items:flex-start; padding-bottom:20px; border-bottom:3px solid ${accent}; margin-bottom:28px; }
  .co-name { font-size:20px; font-weight:800; letter-spacing:-0.5px; line-height:1.2; }
  .co-sub { font-size:11px; color:#666; margin-top:2px; line-height:1.35; }
  .doc-type { font-size:30px; font-weight:800; color:${accent}; text-align:right; text-transform:uppercase; }
  .doc-ref  { font-size:12px; color:#666; text-align:right; margin-top:4px; font-family:monospace; }
  .badge { display:inline-block; padding:3px 10px; border-radius:20px; font-size:11px; font-weight:600; margin-top:6px; background:${inv.status==="paid"?"#D1FAE5":"#E0F2FE"}; color:${inv.status==="paid"?"#065F46":"#0369A1"}; }
  .meta { display:flex; justify-content:space-between; margin-bottom:28px; }
  .meta-block label { font-size:10px; text-transform:uppercase; letter-spacing:1px; color:#888; display:block; margin-bottom:3px; }
  .meta-block p { font-size:13px; font-weight:600; }
  table { width:100%; border-collapse:collapse; margin-bottom:12px; }
  thead th { background:#1C1C1E; color:#fff; padding:8px 10px; font-size:11px; text-align:right; }
  thead th:first-child { text-align:left; }
  .totals { margin-left:auto; width:280px; }
  .grand  { font-size:15px; font-weight:700; color:${accent}; }
  .notes  { margin-top:24px; padding:14px; background:#F5F0E8; border-radius:8px; font-size:12px; color:#555; line-height:1.5; }
  .footer { margin-top:32px; padding-top:14px; border-top:1px solid #E0D9CF; font-size:10px; color:#AAA; text-align:center; }
</style></head>
<body>
<div class="hdr">
  <div>
    ${logoHtml}
    ${coSubLines.map(l => `<div class="co-sub">${l}</div>`).join("")}
  </div>
  <div>
    <div class="doc-type">${typeLabel}</div>
    <div class="doc-ref">${inv.ref}</div>
    <span class="badge">${statusLabel}</span>
  </div>
</div>

<div class="meta">
  <div class="meta-block">
    <label>Issued To</label>
    <p>${inv.client_name || "—"}</p>
  </div>
  <div class="meta-block" style="text-align:right;">
    <label>Date</label>
    <p>${dateStr}</p>
    ${dueDateStr ? `<label style="margin-top:8px;">Due Date</label><p>${dueDateStr}</p>` : ""}
  </div>
</div>

<table>
  <thead>
    <tr>
      <th style="text-align:left;width:48%;">Description</th>
      <th style="text-align:center;">Qty</th>
      <th style="text-align:right;">Unit Price</th>
      <th style="text-align:right;">Total</th>
    </tr>
  </thead>
  <tbody>${rowsHtml}</tbody>
</table>

<table class="totals">
  <tbody>
    <tr><td style="padding:5px 10px;text-align:right;font-size:12px;color:#666;">Subtotal</td><td style="padding:5px 10px;text-align:right;font-family:monospace;font-size:12px;">${fmtGHS(inv.subtotal)}</td></tr>
    ${discRow}${vatRow}
    <tr><td class="grand" style="padding:8px 10px;text-align:right;border-top:2px solid #1C1C1E;">Total</td><td class="grand" style="padding:8px 10px;text-align:right;font-family:monospace;border-top:2px solid #1C1C1E;">${fmtGHS(inv.total)}</td></tr>
  </tbody>
</table>

${receiptBalanceHtml}

${inv.notes ? `<div class="notes"><strong>Notes:</strong> ${inv.notes}</div>` : ""}

${(inv.type !== "receipt" && (payment.momoNumber || payment.bankName)) ? `
<div style="margin-top:28px;border:1.5px solid ${accent};border-radius:8px;overflow:hidden;">
  <div style="background:${accent};color:#fff;padding:8px 16px;font-size:10px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">How to Pay</div>
  <div style="padding:14px 16px;display:flex;flex-wrap:wrap;gap:16px 32px;font-size:11px;">
    ${payment.momoNumber ? `
    <div>
      <div style="font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:#888;margin-bottom:3px;">Mobile Money (MoMo)</div>
      <div style="font-weight:600;font-size:13px;color:#1C1C1E;">${payment.momoNumber}</div>
      ${payment.accountName ? `<div style="font-size:11px;color:#555;margin-top:1px;">${payment.accountName}</div>` : ""}
    </div>` : ""}
    ${payment.bankName ? `
    <div>
      <div style="font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:#888;margin-bottom:3px;">Bank Transfer</div>
      <div style="font-weight:600;font-size:13px;color:#1C1C1E;">${payment.bankName}</div>
      ${payment.accountNumber ? `<div style="font-size:11px;font-family:monospace;color:#555;margin-top:1px;">${payment.accountNumber}${payment.accountName ? " — " + payment.accountName : ""}</div>` : ""}
    </div>` : ""}
  </div>
</div>` : ""}

${coVat || coName ? `<div class="footer">${[coVat, coName ? `This is an official receipt issued by ${coName}.` : ""].filter(Boolean).join("  ·  ")}</div>` : ""}
</body></html>`;
}

// Fetches company info from settings then opens a formatted print window.
// Settings are now publicly readable (migration 020) so customers can call this.
export async function openInvoicePrint(inv) {
  let company = {};
  let payment = {};
  try {
    const s = await getSettings();
    if (s) {
      company = {
        name:      s.company_name     || "",
        address:   s.company_address  || "",
        phone:     s.company_phone    || "",
        email:     s.company_email    || "",
        vatNo:     s.company_vat_no   || "",
        logoUrl:   s.company_logo_url || "",
        accentHex: s.accent_color     || "#C0392B",
      };
      payment = {
        momoNumber:    s.momo_number    || "",
        bankName:      s.bank_name      || "",
        accountNumber: s.account_number || "",
        accountName:   s.account_name   || "",
      };
    }
  } catch { /* fall through */ }

  // Receipts: total paid on the order so far, so the balance is right
  if (inv.type === "receipt" && inv.paid_to_date == null) {
    try {
      const paid = await receiptPaidToDate(inv);
      if (paid != null) inv = { ...inv, paid_to_date: paid };
    } catch { /* falls back to this receipt's amount */ }
  }

  const html = buildInvoicePrintHtml(inv, company, payment);

  // Load the full HTML document in a hidden iframe via Blob URL so all styles
  // are applied, then trigger the browser's print-to-PDF dialog.
  const blob    = new Blob([html], { type: "text/html" });
  const blobUrl = URL.createObjectURL(blob);

  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;top:-9999px;left:-9999px;width:794px;height:1123px;border:none;visibility:hidden;";
  document.body.appendChild(iframe);

  iframe.onload = () => {
    setTimeout(() => {
      try { iframe.contentWindow.print(); } catch { window.open(blobUrl, "_blank"); }
      URL.revokeObjectURL(blobUrl);
      setTimeout(() => { try { document.body.removeChild(iframe); } catch {} }, 2000);
    }, 400);
  };

  iframe.src = blobUrl;
}
