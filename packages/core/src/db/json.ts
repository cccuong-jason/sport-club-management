import { customType } from 'drizzle-orm/pg-core'

/*
 * jsonb columns. drizzle-orm's own `jsonb` runs JSON.parse once more on any string the driver
 * returns, but both our drivers (postgres-js and PGlite) already decode jsonb. A stored JSON
 * string that itself reads as JSON came back as another type: the venue name "7" as the
 * number 7, "true" as a boolean, "[1]" as an array. That broke the venue-truth recompute for
 * all-digit names (the name disagreed with itself). This column decodes once, in the driver.
 * Same SQL type, so the schema and its migrations do not change.
 */

export const jsonb = customType<{ data: unknown; driverData: unknown }>({
  dataType: () => 'jsonb',
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => value,
})
