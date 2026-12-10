import { supabase } from "./supabase.js";

export const ITEM_UNITS = [
  "ea",    // each / piece
  "set",   // set
  "ream",  // ream (paper)
  "m²",    // square metre
  "hr",    // hour
  "pg",    // page
  "copy",  // copy
  "run",   // press run
  "job",   // fixed job fee
  "sheet", // sheet
];

export const ITEM_CATEGORIES = [
  "Print & Press",
  "Design",
  "Finishing",
  "Lamination",
  "Binding",
  "Paper & Materials",
  "Delivery",
  "Other",
];

// Returns the UUIDs of every catalogue item filed under the "Design" category.
// Used by the Designer lobby to reliably identify design-fee line items on an
// invoice regardless of what name CS gave them.
export async function listDesignItemIds() {
  const { data, error } = await supabase
    .from("items")
    .select("id")
    .eq("category", "Design");
  if (error) throw error;
  return (data ?? []).map((i) => i.id);
}

// ── Quantity discounts (migration 047) ──────────────────────────────────────
// An item can give a discount from a quantity up: [{ min_qty: 100, pct: 10 },
// { min_qty: 500, pct: 15 }] → 100–499 copies 10% off, 500 or more 15% off.

/** Clean, sorted tiers: positive quantities, 0–100 %, one per quantity */
export function normalizeTiers(tiers) {
  const byQty = new Map();
  for (const t of Array.isArray(tiers) ? tiers : []) {
    const min = Math.floor(Number(t?.min_qty));
    const pct = Math.round(Number(t?.pct) * 100) / 100;
    if (min > 0 && pct > 0 && pct <= 100) byQty.set(min, pct);
  }
  return [...byQty.entries()].sort((a, b) => a[0] - b[0]).map(([min_qty, pct]) => ({ min_qty, pct }));
}

/** The tier that applies to a quantity (highest one reached), or null */
export function tierFor(tiers, qty) {
  let hit = null;
  for (const t of normalizeTiers(tiers)) if (Number(qty) >= t.min_qty) hit = t;
  return hit;
}

/** Unit price after the quantity discount: { unitPrice, pct } */
export function discountedPrice(listPrice, tiers, qty) {
  const t = tierFor(tiers, qty);
  const pct = t?.pct || 0;
  return { unitPrice: Math.round(Number(listPrice || 0) * (1 - pct / 100) * 100) / 100, pct };
}

/** "100+ copies: 10% off · 500+: 15% off" */
export function tiersSummary(tiers, unit = "") {
  const list = normalizeTiers(tiers);
  if (!list.length) return "";
  const u = unit && unit !== "ea" ? ` ${unit}` : "";
  return list.map((t, i) => `${t.min_qty.toLocaleString()}+${i === 0 ? u : ""}: ${t.pct}% off`).join(" · ");
}

// Only send qty_discounts when there is something to save or clear, so saving
// items still works before migration 047 has been run.
function discountsField(qtyDiscounts, hadDiscounts) {
  const tiers = normalizeTiers(qtyDiscounts);
  if (tiers.length) return { qty_discounts: tiers };
  return hadDiscounts ? { qty_discounts: null } : {};
}

export async function listItems() {
  const { data, error } = await supabase
    .from("items")
    .select("*")
    .order("category")
    .order("name");
  if (error) throw error;
  return data ?? [];
}

export async function createItem({
  name, description, category, unit, unitPrice, createdBy,
  itemType, printSpecs, isPublic, thumbnailUrl, qtyDiscounts,
}) {
  const { data, error } = await supabase
    .from("items")
    .insert({
      ...discountsField(qtyDiscounts, false),
      name:          name.trim(),
      description:   description?.trim() || null,
      category:      category || null,
      unit:          unit || "ea",
      unit_price:    Number(unitPrice) || 0,
      created_by:    createdBy ?? null,
      item_type:     itemType  || "standard",
      print_specs:   itemType === "print" ? (printSpecs || null) : null,
      is_public:     isPublic  || false,
      thumbnail_url: thumbnailUrl?.trim() || null,
    })
    .select()
    .single();
  if (error) throw friendlyItemError(error);
  return data;
}

export async function updateItem(id, {
  name, description, category, unit, unitPrice,
  itemType, printSpecs, isPublic, thumbnailUrl, qtyDiscounts, hadDiscounts,
}) {
  const { data, error } = await supabase
    .from("items")
    .update({
      ...discountsField(qtyDiscounts, hadDiscounts),
      name:          name.trim(),
      description:   description?.trim() || null,
      category:      category || null,
      unit:          unit || "ea",
      unit_price:    Number(unitPrice) || 0,
      item_type:     itemType  || "standard",
      print_specs:   itemType === "print" ? (printSpecs || null) : null,
      is_public:     isPublic  || false,
      thumbnail_url: thumbnailUrl?.trim() || null,
    })
    .eq("id", id)
    .select()
    .single();
  if (error) throw friendlyItemError(error);
  return data;
}

// Items published to the customer Rates tab (is_public = true).
// Accessible to authenticated customers via RLS policy.
export async function listPublicItems() {
  const cols = "id, name, description, category, unit, unit_price, item_type, print_specs, thumbnail_url";
  const query = (select) => supabase.from("items").select(select)
    .eq("is_public", true).order("category").order("name");
  let { data, error } = await query(`${cols}, qty_discounts`);
  // Before migration 047 there is no qty_discounts column
  if (error && String(error.message || "").includes("qty_discounts")) ({ data, error } = await query(cols));
  if (error) throw error;
  return data ?? [];
}

function friendlyItemError(error) {
  if (String(error?.message || "").includes("qty_discounts")) {
    return new Error("Quantity discounts need a database update: run supabase/047_item_qty_discounts.sql in the Supabase SQL editor.");
  }
  return error;
}

export async function deleteItem(id) {
  const { error } = await supabase.from("items").delete().eq("id", id);
  if (error) throw error;
}
