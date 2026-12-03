/**
 * Product identity, in one place. The product has a working name pending a domain and
 * trademark check (docs/adr/0012-working-product-name.md). Code only knows the ASCII id;
 * the display name and tagline are user-facing text and live in the web messages files
 * (`Brand.name`, `Brand.tagline` in apps/web/src/messages/{vi,en}.json). A rename changes
 * this id and those two messages.
 */
export const BRAND = {
  /** ASCII id for identifiers, file names, URLs and machine-facing titles. */
  id: 'san-chuan',
} as const
