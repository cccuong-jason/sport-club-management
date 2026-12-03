import keywords from '../config/keywords.vi.json'
import { alternation, fold } from './text'

/*
 * Small, dependency-free HTML helpers. They do not build a DOM: crawled pages
 * are only read for text, a few meta tags, dates and image links.
 */

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code =
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** Visible text of a page, one block per line, without scripts, styles and markup. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|template|svg|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article|\/table)\b[^>]*>/gi, '\n')
      .replace(/<\/t[dh]\s*>/gi, ' | ')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? '') : null
}

function metaContent(html: string, keys: string[]): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = (attr(tag, 'property') ?? attr(tag, 'name') ?? attr(tag, 'itemprop'))?.toLowerCase()
    if (key && keys.includes(key)) {
      const v = attr(tag, 'content')?.trim()
      if (v) return v
    }
  }
  return null
}

export function pageTitle(html: string): string | null {
  const og = metaContent(html, ['og:site_name', 'og:title'])
  if (og) return og
  const t = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
  return t ? decodeEntities(t).replace(/\s+/g, ' ').trim() || null : null
}

function toIso(v: string | null | undefined): string | null {
  if (!v) return null
  const d = new Date(v.trim())
  if (Number.isNaN(d.getTime())) return null
  const y = d.getUTCFullYear()
  if (y < 2000 || d.getTime() > Date.now() + 86_400_000) return null
  return d.toISOString()
}

/**
 * The date a page says it was published or last updated, when it says so:
 * article:published_time / modified meta, JSON-LD datePublished/dateModified,
 * or the first <time datetime>. Null when none is found or it is implausible.
 */
export function detectPublishedAt(html: string): string | null {
  const meta = metaContent(html, [
    'article:published_time',
    'og:published_time',
    'datepublished',
    'date',
    'pubdate',
    'publishdate',
    'article:modified_time',
    'og:updated_time',
    'datemodified',
  ])
  const fromMeta = toIso(meta)
  if (fromMeta) return fromMeta
  const ld = /"date(?:Published|Modified)"\s*:\s*"([^"]+)"/.exec(html)?.[1]
  const fromLd = toIso(ld)
  if (fromLd) return fromLd
  const time = /<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["']/i.exec(html)?.[1]
  return toIso(time)
}

const IMAGE_HINT = new RegExp(alternation(keywords.imageHints))

/**
 * Images that look like price boards: the hint words appear in the src, alt
 * or title. Absolute URLs, unique, at most `limit`.
 */
export function findPriceBoardImages(html: string, baseUrl: string, limit: number): string[] {
  const out: string[] = []
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    const src = attr(tag, 'src') ?? attr(tag, 'data-src')
    if (!src || src.startsWith('data:')) continue
    const label = fold(`${src} ${attr(tag, 'alt') ?? ''} ${attr(tag, 'title') ?? ''}`)
    if (!IMAGE_HINT.test(label)) continue
    let abs: string
    try {
      abs = new URL(src, baseUrl).toString()
    } catch {
      continue
    }
    if (!out.includes(abs)) out.push(abs)
    if (out.length >= limit) break
  }
  return out
}
