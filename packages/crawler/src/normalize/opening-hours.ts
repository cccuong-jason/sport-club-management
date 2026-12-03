import type { OpeningHoursValue } from '@scm/contract'
import { ALL_DAYS, parseDays, type Day } from './days'
import { findTimeRanges } from './time'

/**
 * Opening hours from free text: a time range with or without day words, or
 * several "days: range" segments ("T2-T6: 6h-22h; T7, CN: 5h-23h").
 * Segments are split on ';', '|', newlines and ', ' followed by a day. A
 * segment without days applies to every day. Null when no time range is found.
 */
export function parseOpeningHours(raw: string): OpeningHoursValue | null {
  const out: OpeningHoursValue = []
  for (const segment of raw.split(/[;|\n]+/)) {
    const ranges = findTimeRanges(segment)
    if (ranges.length === 0) continue
    const days = parseDays(segment) ?? ALL_DAYS
    for (const r of ranges) out.push({ days: [...days], open: r.from, close: r.to })
  }
  return out.length ? merge(out) : null
}

const OSM_DAYS: Record<string, Day> = { su: 0, mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6 }

function osmDays(spec: string): Day[] | null {
  const days = new Set<Day>()
  for (const part of spec.toLowerCase().split(',')) {
    const [a, b] = part.trim().split('-')
    const from = OSM_DAYS[a ?? '']
    if (from === undefined) return null
    if (!b) {
      days.add(from)
      continue
    }
    const to = OSM_DAYS[b]
    if (to === undefined) return null
    for (let d = from; ; d = ((d + 1) % 7) as Day) {
      days.add(d)
      if (d === to) break
    }
  }
  return [...days].sort((x, y) => x - y)
}

/**
 * The common subset of the OSM opening_hours syntax: "24/7",
 * "Mo-Fr 06:00-22:00; Sa,Su 05:00-23:00", "05:00-23:00", several time spans
 * separated by commas. Anything else (holidays, months, "off") gives null
 * rather than a wrong answer.
 */
export function parseOsmOpeningHours(raw: string): OpeningHoursValue | null {
  const s = raw.trim()
  if (s === '24/7') return [{ days: [...ALL_DAYS], open: '00:00', close: '24:00' }]
  const out: OpeningHoursValue = []
  for (const rule of s.split(';')) {
    const m =
      /^\s*(?:([A-Za-z]{2}(?:\s*[-,]\s*[A-Za-z]{2})*)\s+)?(\d{2}:\d{2}-\d{2}:\d{2}(?:\s*,\s*\d{2}:\d{2}-\d{2}:\d{2})*)\s*$/.exec(
        rule,
      )
    if (!m) return null
    const days = m[1] ? osmDays(m[1].replace(/\s+/g, '')) : [...ALL_DAYS]
    if (!days) return null
    for (const span of m[2]!.split(',')) {
      const [open, close] = span.trim().split('-') as [string, string]
      if (open > '23:59' || close > '24:00') return null
      out.push({ days, open, close: close === '00:00' ? '24:00' : close })
    }
  }
  return out.length ? merge(out) : null
}

/** Merges entries with the same hours into one entry with all their days. */
function merge(entries: OpeningHoursValue): OpeningHoursValue {
  const byHours = new Map<string, Set<number>>()
  for (const e of entries) {
    const k = `${e.open}-${e.close}`
    const set = byHours.get(k) ?? new Set<number>()
    e.days.forEach((d) => set.add(d))
    byHours.set(k, set)
  }
  return [...byHours].map(([k, days]) => {
    const [open, close] = k.split('-') as [string, string]
    return { days: [...days].sort((a, b) => a - b), open, close }
  })
}
