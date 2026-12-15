/**
 * Price rules for the products Excel export / Bulk Update (no Angular here, so they can be tested on their own).
 *
 * Our export has "MRP (₹)", "Discount (%)" and "Selling Price (₹)". Also understood:
 *  - older exports: "Price (₹)" alone is the selling price;
 *  - the client's price list: "Price (₹)" next to "Discount(%)" / "Final_Price" and no MRP column. There "Price" is the
 *    MRP and "Final_Price" the selling price.
 */
export interface CurrentPrice { pricePaise: number; mrpPaise: number; }
export interface PriceChange { pricePaise?: number; mrpPaise?: number; error?: string; }

/** % off MRP, one decimal; null when there is no MRP above the price. */
export function discountPct(pricePaise: number, mrpPaise: number): number | null {
  return mrpPaise > pricePaise && pricePaise > 0 ? Math.round((1 - pricePaise / mrpPaise) * 1000) / 10 : null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A cell by heading, ignoring case, spaces and symbols: "Discount(%)" = "Discount (%)". Undefined = no such column. */
export function cell(row: Record<string, unknown>, ...headings: string[]): unknown {
  for (const h of headings) {
    const key = Object.keys(row).find(k => norm(k) === norm(h));
    if (key !== undefined) return row[key];
  }
  return undefined;
}

/** "₹1,335.00" / "60%" / 1335 -> number; blank -> null; anything else -> NaN. */
function num(v: unknown): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return v;
  const s = String(v).replace(/[₹,%\s]/g, '');
  return s === '' ? null : Number(s);
}

/** Excel cells formatted as a percentage hold 0.6 for 60%. */
function percent(v: unknown): number | null {
  const n = num(v);
  return typeof v === 'number' && n !== null && n > 0 && n < 1 ? n * 100 : n;
}

const paise = (rupees: number) => Math.round(rupees * 100);
/** MRP less a discount, rounded to the rupee (same as the product editor). */
const discounted = (mrpPaise: number, pct: number) => Math.round((mrpPaise / 100) * (1 - pct / 100)) * 100;

/** What a sheet row changes on a pack size. {} = nothing; error = the row must be skipped. */
export function priceChange(row: Record<string, unknown>, cur: CurrentPrice): PriceChange {
  const selling = cell(row, 'Selling Price (₹)', 'Selling Price', 'Final_Price', 'Final Price');
  const plain = cell(row, 'Price (₹)', 'Price');
  const mrpCol = cell(row, 'MRP (₹)', 'MRP');
  const discountCol = cell(row, 'Discount (%)', 'Discount');
  const plainIsMrp = mrpCol === undefined && plain !== undefined && (selling !== undefined || discountCol !== undefined);

  const mrpCell = num(plainIsMrp ? plain : mrpCol);
  const priceCell = num(selling !== undefined ? selling : plainIsMrp ? undefined : plain);
  const pctCell = percent(discountCol);
  if ([mrpCell, priceCell, pctCell].some(n => n !== null && !Number.isFinite(n))) return { error: 'price, MRP or discount is not a number' };
  if ((mrpCell ?? 0) < 0 || (priceCell ?? 1) <= 0) return { error: 'price must be above zero' };
  if (pctCell !== null && (pctCell < 0 || pctCell >= 100)) return { error: 'discount must be between 0 and 99' };

  const mrp = mrpCell === null ? cur.mrpPaise : paise(mrpCell);
  const curPct = discountPct(cur.pricePaise, cur.mrpPaise);
  const mrpChanged = mrp !== cur.mrpPaise;
  const pctChanged = pctCell !== null && Math.abs(pctCell - (curPct ?? 0)) > 0.051;
  let price = priceCell === null ? cur.pricePaise : paise(priceCell);

  // The row already adds up (within a rupee of rounding): take its selling price exactly as written.
  const agrees = priceCell !== null && pctCell !== null && mrp > 0 && Math.abs(mrp * (1 - pctCell / 100) - price) <= 100;

  if (agrees) {
    // nothing to work out
  } else if (price !== cur.pricePaise) {
    // Price and discount both edited: they must agree (₹1 or 0.1% of rounding is fine), else we would be guessing.
    if (pctChanged && mrp > 0) {
      const tolerance = Math.max(100, mrp * 0.001);
      if (Math.abs(mrp * (1 - pctCell! / 100) - price) > tolerance) return { error: 'selling price does not match the MRP and discount' };
    }
  } else if (pctChanged) {
    if (!mrp) return { error: 'a discount needs an MRP' };
    price = discounted(mrp, pctCell!);
  } else if (mrpChanged && mrp > 0 && curPct !== null) {
    price = discounted(mrp, curPct);  // MRP edited: the discount is kept, as in the product editor
  }

  if (price <= 0) return { error: 'price must be above zero' };
  if (mrp > 0 && mrp < price) return { error: 'MRP is below the selling price' };
  const out: PriceChange = {};
  if (price !== cur.pricePaise) out.pricePaise = price;
  if (mrpChanged) out.mrpPaise = mrp;
  return out;
}
