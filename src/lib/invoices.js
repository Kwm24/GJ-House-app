import { supabase } from "./supabase.js";

export function genInvoiceRef(type) {
  const prefix = type === "receipt" ? "RCP" : type === "invoice" ? "INV" : "QT";
  const d = new Date();
  const ymd =
    `${d.getFullYear()}` +
    `${String(d.getMonth() + 1).padStart(2, "0")}` +
    `${String(d.getDate()).padStart(2, "0")}`;
  const seq = String(Math.floor(Math.random() * 900) + 100);
  return `${prefix}-${ymd}-${seq}`;
}

export const INVOICE_TYPES = [
  { value: "quote",   label: "Quotation" },
  { value: "invoice", label: "Invoice"   },
  { value: "receipt", label: "Receipt"   },
];

export const INVOICE_STATUSES = [
  { value: "draft",     label: "Draft"     },
  { value: "sent",      label: "Sent"      },
  { value: "paid",      label: "Paid"      },
  { value: "cancelled", label: "Cancelled" },
];

export const STATUS_COLORS = {
  draft:     "bg-gray-100 text-gray-700",
  sent:      "bg-blue-100 text-blue-800",
  paid:      "bg-green-100 text-green-800",
  cancelled: "bg-red-100 text-red-700",
};

export const TYPE_COLORS = {
  quote:   "bg-purple-100 text-purple-800",
  invoice: "bg-amber-100 text-amber-800",
  receipt: "bg-green-100 text-green-800",
};

export async function listInvoices() {
  const { data, error } = await supabase
    .from("invoices")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

// Pass id to update an existing invoice, omit (or null) to create a new one.
export async function saveInvoice(payload, id = null) {
  if (id) {
    const { data, error } = await supabase
      .from("invoices")
      .update(payload)
      .eq("id", id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await supabase
    .from("invoices")
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteInvoice(id) {
  const { error } = await supabase.from("invoices").delete().eq("id", id);
  if (error) throw error;
}

// Fetch the ref + line_items for a batch of invoice refs in one query.
// Used by the Designer lobby to pull design-fee line items for each job
// without needing a FK relationship between jobs and invoices.
export async function listInvoicesByRefs(refs) {
  if (!refs || refs.length === 0) return [];
  const { data, error } = await supabase
    .from("invoices")
    .select("ref, line_items")
    .in("ref", refs);
  if (error) throw error;
  return data ?? [];
}

// Totals + line items for a batch of invoice refs (Accounts cost breakdown).
// Chunked so a long list of refs doesn't overflow the request URL.
export async function listInvoiceTotalsByRefs(refs) {
  const unique = [...new Set((refs ?? []).filter(Boolean))];
  const out = [];
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await supabase
      .from("invoices")
      .select("ref, type, total, subtotal, discount_amt, vat_amt, line_items")
      .in("ref", unique.slice(i, i + 100));
    if (error) throw error;
    out.push(...(data ?? []));
  }
  return out;
}

// Fetch a single invoice by its ref string — used by Production JobDetail to
// read line items (including print specs) for the job's matching invoice.
export async function getInvoiceByRef(ref) {
  if (!ref) return null;
  const { data, error } = await supabase
    .from("invoices")
    .select("ref, line_items")
    .eq("ref", ref)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Payment receipts linked to the currently signed-in customer.
// Only returns type='receipt' rows — the formal proof-of-payment document
// that Accounts creates when they record payment against an invoice.
// Quotes and invoices (the pre-payment documents) are intentionally excluded
// so customers see only confirmed payment records here.
export async function listCustomerInvoices() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await supabase
    .from("invoices")
    .select("id, ref, type, status, client_name, date, due_date, line_items, subtotal, discount_pct, discount_amt, vat_amt, total, notes, created_at")
    .eq("customer_id", user.id)
    .eq("type", "receipt")
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data ?? [];
}

// All documents (quotes, invoices, receipts) for the currently signed-in customer.
// Used by the customer portal "My Documents" tab.
export async function listCustomerDocuments() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await supabase
    .from("invoices")
    .select("id, ref, type, status, client_name, date, due_date, line_items, subtotal, discount_pct, discount_amt, vat_amt, total, notes, created_at")
    .eq("customer_id", user.id)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data ?? [];
}

// All invoices (quotes, invoices, receipts) for a specific customer.
// Used by CS and admin staff when viewing a customer's full document history.
export async function listInvoicesByCustomer(customerId) {
  const { data, error } = await supabase
    .from("invoices")
    .select("id, ref, type, status, client_name, date, due_date, subtotal, vat_amt, total, created_at")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}
// ── Receipt for an Accounts payment ──────────────────────────────────────────
// The receipt document for one payment record, in the same shape as the
// receipts saved for the customer portal, so both print identically.
//   1. the portal receipt saved when this payment was recorded, if any
//   2. otherwise one built from the order's invoice (its line items and totals)
//   3. otherwise a one-line receipt from the payment itself
export async function getReceiptForPayment(payment) {
  const orderRef = payment.jobs?.quote_ref || null;
  const note     = `Payment received on ${payment.date} via ${payment.method}.`;

  // The order's documents: the job's own ref, plus an invoice converted from it
  let docs = [];
  if (orderRef) {
    let res = await supabase
      .from("invoices")
      .select("*")
      .or(`ref.eq.${orderRef},source_ref.eq.${orderRef}`);
    // source_ref column not there yet (migration 041 not run): ref only
    if (res.error) res = await supabase.from("invoices").select("*").eq("ref", orderRef);
    if (res.error) throw res.error;
    docs = res.data ?? [];
  }
  const orderRefs = new Set(docs.map((d) => d.ref));
  if (orderRef) orderRefs.add(orderRef);

  // 1. Receipt already saved for the customer portal when this payment was taken
  const { data: receipts, error } = await supabase
    .from("invoices")
    .select("*")
    .eq("type", "receipt")
    .eq("date", payment.date)
    .eq("total", Number(payment.amount));
  if (error) throw error;
  const saved = (receipts ?? []).find((r) =>
    (r.notes || "").startsWith(note) &&
    [...orderRefs].some((ref) => (r.notes || "").includes(`Original invoice: ${ref}`)));
  const paidToDate = await paymentsPaidToDate(payment);
  if (saved) return { ...saved, paid_to_date: paidToDate };

  // 2. Built from the order's invoice (prefer the invoice over its quotation)
  const source = docs.find((d) => d.type === "invoice") || docs.find((d) => d.type === "quote");
  const base = {
    ref:          `RCP-${payment.date.replaceAll("-", "")}-${payment.id.slice(-4).toUpperCase()}`,
    type:         "receipt",
    status:       "paid",
    date:         payment.date,
    due_date:     null,
    total:        Number(payment.amount),   // amount received on this payment
    paid_to_date: paidToDate,
  };
  if (source) {
    return {
      ...base,
      client_name:  source.client_name,
      client_phone: source.client_phone,
      client_email: source.client_email,
      line_items:   source.line_items ?? [],
      subtotal:     source.subtotal,
      discount_pct: source.discount_pct,
      discount_amt: source.discount_amt,
      vat_amt:      source.vat_amt,
      notes:        `${note} Original invoice: ${source.ref}`,
    };
  }

  // 3. No invoice found: a receipt for the payment alone
  const label = payment.jobs?.job_title || "Payment received";
  return {
    ...base,
    client_name:  payment.jobs?.client_name || null,
    line_items:   [{ name: label, description: orderRef ? `Ref: ${orderRef}` : "", qty: 1, unitPrice: Number(payment.amount), total: Number(payment.amount) }],
    subtotal:     Number(payment.amount),
    discount_pct: 0,
    discount_amt: 0,
    vat_amt:      0,
    notes:        note,
  };
}

// ── Paid to date on a receipt's order ────────────────────────────────────────
// Every receipt names its invoice in its notes ("Original invoice: INV-…").
// The order is that document plus the quotation it was converted from (or an
// invoice converted from it). Paid to date = the receipts on that order up to
// and including this one. Customers only see their own receipts (RLS), which
// are exactly the ones on their order. Returns null if the order is unknown.
export async function receiptPaidToDate(receipt) {
  const ref = (receipt.notes || "").match(/Original invoice: (\S+?)\.?(?:\s|$)/)?.[1];
  if (!ref) return null;

  const refs = new Set([ref]);
  const { data: docs } = await supabase
    .from("invoices")
    .select("ref, source_ref")
    .or(`ref.eq.${ref},source_ref.eq.${ref}`);
  for (const d of docs ?? []) { refs.add(d.ref); if (d.source_ref) refs.add(d.source_ref); }

  let q = supabase
    .from("invoices")
    .select("id, total, notes, created_at")
    .eq("type", "receipt")
    .ilike("notes", "%Original invoice:%");
  if (receipt.customer_id) q = q.eq("customer_id", receipt.customer_id);
  const { data: receipts, error } = await q;
  if (error) throw error;

  const upTo = receipt.created_at || null;
  const sum = (receipts ?? [])
    .filter((r) => [...refs].some((x) => (r.notes || "").includes(`Original invoice: ${x}`)))
    .filter((r) => r.id === receipt.id || !upTo || (r.created_at && r.created_at <= upTo))
    .reduce((s, r) => s + Number(r.total || 0), 0);
  return Math.round(sum * 100) / 100;
}

// Payments on the same job up to and including this one (by date, then the
// order they were recorded in).
async function paymentsPaidToDate(payment) {
  const own = Number(payment.amount) || 0;
  if (!payment.job_id) return own;
  const { data, error } = await supabase
    .from("payments")
    .select("id, amount, date, created_at")
    .eq("job_id", payment.job_id);
  if (error) return own;
  const sum = (data ?? [])
    .filter((x) => x.id === payment.id || x.date < payment.date ||
      (x.date === payment.date && (x.created_at || "") <= (payment.created_at || "")))
    .reduce((s, x) => s + Number(x.amount || 0), 0);
  return Math.round(Math.max(sum, own) * 100) / 100;
}
