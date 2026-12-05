import keywords from '../../config/keywords.vi.json'
import type { Area, WorkUnit } from '../area'
import { fold } from '../text'

/*
 * Search queries for one locality unit: every template from config/keywords.vi.json with
 * {place} replaced. A locality of a province gets the province name after it ("<district>
 * <province>"), so names shared by two provinces stay apart; the province's own unit is just
 * its name. A district area's localities get its province's name.
 */

export const SEARCH_TEMPLATES: string[] = keywords.webSearch.templates

export function placeFor(unit: WorkUnit | null, area: Area, province: Area | null): string {
  const parent = area.kind === 'district' ? province : area
  const locality = unit?.kind === 'locality' ? unit.locality : null
  if (!locality) return parent?.name ?? area.name
  if (!parent || fold(locality) === fold(parent.name)) return locality
  return `${locality} ${parent.name}`
}

export function searchQueries(
  unit: WorkUnit | null,
  area: Area,
  province: Area | null,
  templates: string[] = SEARCH_TEMPLATES,
): string[] {
  const place = placeFor(unit, area, province)
  return [...new Set(templates.map((t) => t.replace('{place}', place).replace(/\s+/g, ' ').trim()))]
}
