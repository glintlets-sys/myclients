import { Product } from './models';

/**
 * Wilber's Technical Data Sheet, stored on the product as customFields.tds — a simple JSON object:
 *   { "download": "https://<cdn>/media/<tenant>/....pdf", "Product Type": "...", "Appearance": "...", ... }
 * "download" is the file link (uploaded to S3 from admin); every other key is a row label, in display order.
 */
export const TDS_DOWNLOAD_KEY = 'download';

/** Rows the old wilber.co.in TDS table used; offered in admin as a starting point. */
export const STANDARD_TDS_LABELS = [
  'Product Type', 'Appearance', 'Application', 'Water Demand', 'Open Time', 'Pot Life', 'Adjustment Time', 'Set Time'
];

export interface TdsRow { label: string; value: string; }
export interface Tds { download?: string; rows: TdsRow[]; }

export function readTds(p: Pick<Product, 'customFields'> | null | undefined): Tds {
  const raw = p?.customFields?.tds;
  const out: Tds = { rows: [] };
  if (!raw || typeof raw !== 'object') return out;
  for (const [label, value] of Object.entries(raw)) {
    const v = typeof value === 'string' ? value.trim() : value == null ? '' : String(value);
    if (!v) continue;
    if (label === TDS_DOWNLOAD_KEY) {
      if (/^https?:\/\//i.test(v)) out.download = v;
    } else if (label.trim()) {
      out.rows.push({ label: label.trim(), value: v });
    }
  }
  return out;
}

/** Builds customFields.tds from the admin editor; returns undefined when there is nothing to save. */
export function writeTds(download: string | undefined, rows: TdsRow[]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  if (download?.trim()) out[TDS_DOWNLOAD_KEY] = download.trim();
  for (const r of rows) {
    const label = r.label.trim(), value = r.value.trim();
    if (label && value && label !== TDS_DOWNLOAD_KEY) out[label] = value;
  }
  return Object.keys(out).length ? out : undefined;
}
