/**
 * Product name, in one place. "Sân Chuẩn" is a working name pending a domain and
 * trademark check (docs/adr/0012-working-product-name.md); a rename is a change to
 * this file only. Localized copy (tagline, page titles) lives in
 * apps/web/src/messages/{vi,en}.json and receives the name as the `{brand}` value.
 */
export const BRAND = {
  /** Display name, Vietnamese with diacritics. */
  name: 'Sân Chuẩn',
  /** ASCII slug for identifiers, file names and URLs. */
  slug: 'san-chuan',
} as const
