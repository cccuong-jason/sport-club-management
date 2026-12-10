import { htmlToText, pageTitle } from '../html'
import { OSM_EXTRACT_KIND } from '../osm-extract/adapter'
import { scrubText } from '../social/pii'
import { fold, foldAligned } from '../text'

/*
 * The text of a stored snapshot as an LLM may see it (ADR 0045): only what the page shows
 * (no markup, scripts or hidden data), with profile links, @handles and e-mail addresses
 * removed by the social PII filter (scrubText). Phone numbers are masked later, in core,
 * except the venue's own candidates. Long pages (a directory listing many venues) are cut to
 * a window around the first mention of the venue (its name or phone), so the model reads
 * the part about this venue.
 *
 * Dataset documents are reduced to the one object the observation came from: an OSM
 * extract's venue (its tags) or an Overpass element, never the whole area.
 */

export type SnapshotTextInput = {
  kind: string
  contentType: string
  sourceRef: string
  bytes: Uint8Array
}

export type SnapshotTextOptions = {
  /** Venue names and phone numbers (as written locally) to centre the window on. */
  focus: readonly string[]
  maxChars: number
}

const decode = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: false }).decode(b)

/** Tags as "key=value" lines, contact and identity first, OSM's own bookkeeping dropped. */
function tagLines(tags: Record<string, unknown>): string {
  return Object.entries(tags)
    .filter(([k, v]) => typeof v === 'string' && !/^(source|note|fixme|created_by)\b/i.test(k))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${String(v)}`)
    .join('\n')
}

function osmExtractText(json: unknown, ref: string): string | null {
  const venues = (json as { venues?: unknown })?.venues
  if (!Array.isArray(venues)) return null
  const v = venues.find((x) => (x as { ref?: unknown })?.ref === ref) as
    | {
        name?: string | null
        tags?: Record<string, unknown>
        pitchTypes?: string[]
        members?: string[]
      }
    | undefined
  if (!v) return null
  const head = [
    `OpenStreetMap object ${ref}`,
    v.name ? `name=${v.name}` : null,
    v.members?.length ? `football pitches mapped: ${v.members.length}` : null,
    v.pitchTypes?.length ? `pitch sizes from tags: ${v.pitchTypes.join(', ')}` : null,
  ].filter(Boolean)
  return `${head.join('\n')}\n${tagLines(v.tags ?? {})}`.trim()
}

function overpassText(json: unknown, ref: string): string | null {
  const elements = (json as { elements?: unknown })?.elements
  if (!Array.isArray(elements)) return null
  const [type, id] = ref.replace(/^osm:/, '').split('/')
  const el = elements.find(
    (e) => (e as { type?: unknown }).type === type && String((e as { id?: unknown }).id) === id,
  ) as { tags?: Record<string, unknown> } | undefined
  if (!el) return null
  return `OpenStreetMap object ${type}/${id}\n${tagLines(el.tags ?? {})}`.trim()
}

/** A window of `max` characters around the first mention of any focus term. */
export function focusWindow(text: string, focus: readonly string[], max: number): string {
  if (text.length <= max) return text
  const { chars, folded } = foldAligned(text)
  let at = -1
  for (const term of focus) {
    const f = fold(term)
    if (f.length < 3) continue
    const i = folded.indexOf(f)
    if (i >= 0 && (at < 0 || i < at)) at = i
  }
  if (at < 0) return chars.slice(0, max).join('')
  const start = Math.max(0, Math.min(at - Math.floor(max / 3), chars.length - max))
  return chars.slice(start, start + max).join('')
}

/** Plain, filtered text of a snapshot, or null when it holds no readable text (an image). */
export function snapshotText(input: SnapshotTextInput, opts: SnapshotTextOptions): string | null {
  const type = input.contentType.toLowerCase()
  if (type.startsWith('image/')) return null
  let text: string | null
  if (input.kind === OSM_EXTRACT_KIND || input.kind === 'osm-overpass') {
    let json: unknown
    try {
      json = JSON.parse(decode(input.bytes))
    } catch {
      return null
    }
    text =
      input.kind === OSM_EXTRACT_KIND
        ? osmExtractText(json, input.sourceRef)
        : overpassText(json, input.sourceRef)
  } else if (type.includes('html') || input.kind === 'html') {
    const html = decode(input.bytes)
    const title = pageTitle(html)
    text = `${title ? `${title}\n` : ''}${htmlToText(html)}`
  } else if (type.startsWith('text/')) {
    text = decode(input.bytes)
  } else {
    return null
  }
  if (!text) return null
  // scrubText caps its output; window first so the venue's part survives the cap.
  const windowed = focusWindow(text, opts.focus, Math.max(opts.maxChars * 2, opts.maxChars))
  const clean = scrubText(windowed, Math.max(opts.maxChars * 2, opts.maxChars))
  const out = focusWindow(clean, opts.focus, opts.maxChars)
  return out.trim() ? out : null
}
