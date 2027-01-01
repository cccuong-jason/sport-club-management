import 'server-only'
import {
  DomainError,
  getVenueBySlug,
  venueStatusBySlug,
  venueStatusesById,
  type VenueStatusById,
} from '@scm/core'
import { getTranslations } from 'next-intl/server'
import { getDb } from './db'

export type ListedVenue = {
  id: string
  slug: string
  name: string
  address: string | null
  location: { lat: number; lng: number } | null
}

/** GameInput's limits: what the create form can hold. */
const NAME_MAX = 120
const ADDRESS_MAX = 200

/** A venue of the directory that may be shown, by an id somebody sent; null for anything else. */
export async function loadListedVenue(id: string | undefined): Promise<ListedVenue | null> {
  if (!id) return null
  const db = await getDb()
  // Leaves out malformed and unpublished ones, and follows a merge.
  const [listed] = await venueStatusesById(db, [id])
  return listed ? describe(listed) : null
}

/** The same by its slug, which is all a search result says of itself. */
export async function loadVenueBySlug(slug: string): Promise<ListedVenue | null> {
  const listed = slug ? await venueStatusBySlug(await getDb(), slug) : null
  return listed && describe(listed)
}

async function describe(listed: VenueStatusById): Promise<ListedVenue | null> {
  if (listed.status === 'possibly_closed') return null
  const db = await getDb()
  try {
    const v = await getVenueBySlug(db, listed.slug)
    const t = await getTranslations('VenueName.generated')
    const address = v.facts.find((f) => f.field === 'address')?.value
    return {
      id: listed.venueId,
      slug: listed.slug,
      name: (v.name || (v.nameLabel ? t(v.nameLabel.key, v.nameLabel.params) : v.slug)).slice(
        0,
        NAME_MAX,
      ),
      address: typeof address === 'string' ? address.slice(0, ADDRESS_MAX) : null,
      location: v.location,
    }
  } catch (e) {
    if (e instanceof DomainError) return null
    throw e
  }
}
